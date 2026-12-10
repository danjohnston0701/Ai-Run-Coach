// One-off run history import from Apple Health (iOS), Health Connect (Android) and the runner's
// Strava archive (web page /import/strava, client/src/lib/strava-archive.ts).
// Replaces the Strava API import (retired 2026-12-10). The runner taps "Import runs from Health" and
// the app reads their running/walking workouts from the last IMPORT_DAYS days and posts them here in
// batches; tapping it again imports anything new. No standing connection, no background sync.
//
// The apps leave out workouts Ai Run Coach wrote itself (by source app). The server also skips
// a workout that overlaps a run already on file (a watch-app run, or the same workout written to
// Health by another app), and one already imported (external_id).
//
// This is the runner's own data (read with their consent through the OS, or their own Strava
// export file), not Strava API data, so it may feed the AI coaching. Coaches still never see it (teams.ts allow-list).
import { Router, type Response } from "express";
import { pool } from "./db";
import { authMiddleware, type AuthenticatedRequest } from "./auth";
import { storage } from "./storage";
import { canImportFromStrava as canImportRunHistory } from "./usage-service";
import { onRunSaved } from "./user-stats-cache";
import { syncImportedRunWithPlan } from "./plan-run-sync";

const router = Router();

export const IMPORT_SOURCES = ["apple_health", "health_connect", "strava_archive"] as const;
type ImportSource = (typeof IMPORT_SOURCES)[number];
/** A Strava archive holds the runner's whole history; Health reads only the last IMPORT_DAYS. */
const ARCHIVE_OLDEST = Date.UTC(2005, 0, 1);
/** How far back the apps read (they send it; the server only enforces a ceiling). */
export const IMPORT_DAYS = 90;
const MAX_BATCH = 25;
const MAX_TRACK_POINTS = 20000;

type IncomingWorkout = {
  externalId: string;           // HKWorkout UUID / Health Connect record id
  activityType: "run" | "walk";
  startTime: string;            // ISO 8601
  endTime: string;
  durationSeconds?: number;     // active time; defaults to end − start
  distanceMeters?: number;
  avgHeartRate?: number;
  maxHeartRate?: number;
  calories?: number;
  elevationGainMeters?: number;
  cadence?: number;             // steps per minute
  sourceApp?: string;           // bundle id / package name that recorded it
  sourceName?: string;          // e.g. "Strava", "Nike Run Club", "Apple Watch Workout"
  name?: string;                // the runner's own activity name (Strava archive only)
  gpsTrack?: Array<{ latitude: number; longitude: number; altitude?: number | null; timestamp: number }>;
};

const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

function paceString(durationSec: number, km: number): string | null {
  if (km <= 0 || durationSec <= 0) return null;
  const secPerKm = Math.round(durationSec / km);
  return `${Math.floor(secPerKm / 60)}:${String(secPerKm % 60).padStart(2, "0")}`;
}

/** A run of this user already covering this time window (any source). */
async function overlapsExisting(userId: string, start: Date, end: Date): Promise<boolean> {
  // completed_at is the end for app runs but the start for some imports, so accept either near
  // the window; started_at, where present, must also fall inside it.
  const { rows } = await pool.query(
    `SELECT 1 FROM runs
     WHERE user_id = $1
       AND completed_at BETWEEN ($2::timestamptz AT TIME ZONE 'UTC') - INTERVAL '10 minutes'
                            AND ($3::timestamptz AT TIME ZONE 'UTC') + INTERVAL '10 minutes'
     LIMIT 1`,
    [userId, start.toISOString(), end.toISOString()],
  );
  return rows.length > 0;
}

router.post("/api/runs/import-health", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  const userId = req.user!.userId;
  try {
    const source = String(req.body?.source ?? "") as ImportSource;
    if (!IMPORT_SOURCES.includes(source)) {
      return res.status(400).json({ success: false, error: `source must be one of ${IMPORT_SOURCES.join(", ")}` });
    }
    const isArchive = source === "strava_archive";
    const workouts: IncomingWorkout[] = Array.isArray(req.body?.workouts) ? req.body.workouts : [];
    if (workouts.length > MAX_BATCH) {
      return res.status(400).json({ success: false, error: `At most ${MAX_BATCH} workouts per request` });
    }
    const user = await storage.getUser(userId);
    if (!user || !canImportRunHistory(user as any)) {
      return res.status(402).json({
        success: false, code: "subscription_required",
        error: "Importing runs needs an active free trial or plan.",
      });
    }

    const oldest = isArchive ? ARCHIVE_OLDEST : Date.now() - (IMPORT_DAYS + 2) * 86_400_000;
    // A Strava activity ID may already be here from the old Strava API import (external_source 'strava').
    const { rows: existingRows } = await pool.query(
      `SELECT external_id FROM runs WHERE user_id = $1 AND external_source = ANY($2::text[]) AND external_id = ANY($3::text[])`,
      [userId, isArchive ? [source, "strava"] : [source], workouts.map((w) => String(w?.externalId ?? ""))],
    );
    const already = new Set(existingRows.map((r: any) => r.external_id));

    let imported = 0, duplicates = 0, invalid = 0;
    const importedIds: string[] = [];
    let lastRun: any = null;
    for (const w of workouts) {
      const externalId = String(w?.externalId ?? "").slice(0, 200);
      const start = new Date(w?.startTime);
      const end = new Date(w?.endTime);
      const distanceKm = (num(w?.distanceMeters) ?? 0) / 1000;
      const duration = Math.round(num(w?.durationSeconds) ?? (end.getTime() - start.getTime()) / 1000);
      if (!externalId || isNaN(start.getTime()) || isNaN(end.getTime()) || end <= start ||
          start.getTime() < oldest || end.getTime() > Date.now() + 3_600_000 ||
          duration < 60 || distanceKm < 0.2 || distanceKm > 300) {
        invalid++;
        continue;
      }
      if (already.has(externalId) || await overlapsExisting(userId, start, end)) {
        duplicates++;
        continue;
      }
      const track = Array.isArray(w.gpsTrack)
        ? w.gpsTrack.slice(0, MAX_TRACK_POINTS)
            .filter((p) => num(p?.latitude) != null && num(p?.longitude) != null && num(p?.timestamp) != null)
            .map((p) => ({ latitude: +p.latitude, longitude: +p.longitude, altitude: num(p.altitude), timestamp: +p.timestamp }))
        : [];
      const isWalk = w.activityType === "walk";

      const run = await storage.createRun({
        userId,
        externalId,
        externalSource: source,
        recordingSource: isArchive ? "strava_import" : "health_import",
        ...(isArchive && typeof w.name === "string" && w.name.trim() ? { name: w.name.trim().slice(0, 120) } : {}),
        activityType: isWalk ? "walk" : "run",
        sessionType: isWalk ? "walk" : "run", // names it "Morning Walk" / "Morning Run"
        distance: Math.round(distanceKm * 100) / 100,
        duration,
        avgPace: paceString(duration, distanceKm),
        avgHeartRate: num(w.avgHeartRate) ? Math.round(num(w.avgHeartRate)!) : null,
        maxHeartRate: num(w.maxHeartRate) ? Math.round(num(w.maxHeartRate)!) : null,
        calories: num(w.calories) ? Math.round(num(w.calories)!) : null,
        elevationGain: num(w.elevationGainMeters),
        elevation: num(w.elevationGainMeters),
        cadence: num(w.cadence) ? Math.round(num(w.cadence)!) : null,
        gpsTrack: track.length ? track : null,
        startLat: track[0]?.latitude ?? null,
        startLng: track[0]?.longitude ?? null,
        startedAt: start,
        completedAt: end,
      } as any);
      importedIds.push(run.id);
      imported++;
      lastRun = run;
    }
    // One stats recompute per batch (it's a full recompute; an archive can hold thousands of runs).
    if (lastRun) onRunSaved(userId, lastRun).catch((e) => console.error("[HealthImport] stats cache:", e?.message));

    // Imported runs complete the plan sessions they match, oldest first (as phone runs do).
    if (importedIds.length) {
      setImmediate(async () => {
        for (const id of importedIds) await syncImportedRunWithPlan(id, userId);
      });
    }
    console.log(`[HealthImport] ${userId} ${source}: imported=${imported} duplicates=${duplicates} invalid=${invalid}`);
    res.json({ success: true, imported, duplicates, invalid });
  } catch (err: any) {
    console.error("[HealthImport] failed:", err?.message);
    res.status(500).json({ success: false, error: "Import failed. Please try again." });
  }
});

export default router;
