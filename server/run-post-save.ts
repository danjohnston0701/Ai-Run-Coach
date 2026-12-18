// Follow-up work for runs saved outside POST /api/runs' normal create path: a watch run saved by
// the companion endpoints (session/end, upload-batch) or a phone upload merged into one. Those
// runs never reached updateKnownRoutes() or the derived-column fill, so Daniel's Garmin run on
// 2026-12-12 was saved with no workout_type ("free") and no route-memory link, and his route
// history stopped learning from watch runs. Non-blocking; never throws.
import { db } from "./db";
import { runs, users } from "@shared/schema";
import { and, desc, eq, gte } from "drizzle-orm";
import { ageFromDob, estimateMaxHR, zoneForHR } from "./heart-rate-zones";
import { updateKnownRoutes } from "./route-recognition-service";
import { ensureRunDerivedFields } from "./run-derived-fields";

export function afterWatchRunSaved(runId: string | null | undefined): void {
  if (!runId) return;
  setImmediate(async () => {
    try {
      await ensureRunDerivedFields(runId);
      await fillTimeInZones(runId);
      const [run] = await db.select().from(runs).where(eq(runs.id, runId)).limit(1);
      if (!run || !run.userId || run.knownRouteId) return;
      if (run.startLat && run.startLng) {
        await updateKnownRoutes(run.userId, {
          id: run.id,
          startLat: run.startLat,
          startLng: run.startLng,
          distance: run.distance,
          duration: run.duration,
          completedAt: run.completedAt ?? new Date(),
          kmSplits: run.kmSplits,
          gpsTrack: run.gpsTrack,
          terrainType: run.terrainType ?? null,
          sessionType: run.sessionType ?? null,
        } as any);
      }
    } catch (err: any) {
      console.error(`[afterWatchRunSaved] ${runId}:`, err?.message ?? err);
    }
  });
}

/** Heart-rate samples as numbers: flat number[] or [{time, value}] (the watch's two formats). */
function hrSamples(raw: unknown): number[] {
  let v: any = raw;
  if (typeof v === "string") { try { v = JSON.parse(v); } catch { return []; } }
  if (!Array.isArray(v)) return [];
  return v.map((x: any) => (typeof x === "number" ? x : Number(x?.value ?? x?.hr ?? x?.heartRate))).filter(n => n > 30 && n < 250);
}

/**
 * Seconds in each heart-rate zone for a run that has none (watch runs never got them: the phone
 * computes them on its own saves only). Same zones as everywhere (heart-rate-zones.ts), max HR
 * from age raised by the runner's recent peaks. Samples are spread evenly over the run's time.
 */
export async function fillTimeInZones(runId: string): Promise<void> {
  const [run] = await db.select({ id: runs.id, userId: runs.userId, duration: runs.duration, heartRateData: runs.heartRateData, gpsTrack: runs.gpsTrack,
    z1: runs.timeInZone1, z2: runs.timeInZone2, z3: runs.timeInZone3, z4: runs.timeInZone4, z5: runs.timeInZone5 })
    .from(runs).where(eq(runs.id, runId)).limit(1);
  if (!run || !run.userId || [run.z1, run.z2, run.z3, run.z4, run.z5].some(z => z != null)) return;
  // Phone runs with a strap keep heart rate on each GPS point, not in heartRateData.
  let hr = hrSamples(run.heartRateData);
  if (hr.length < 30) hr = hrSamples(run.gpsTrack);
  const duration = Number(run.duration) || 0;
  if (hr.length < 30 || duration <= 0) return;
  const [u] = await db.select({ dob: users.dob }).from(users).where(eq(users.id, run.userId)).limit(1);
  const recent = await db.select({ maxHeartRate: runs.maxHeartRate, avgHeartRate: runs.avgHeartRate }).from(runs)
    .where(and(eq(runs.userId, run.userId), gte(runs.completedAt, new Date(Date.now() - 180 * 86_400_000))))
    .orderBy(desc(runs.completedAt)).limit(60);
  const { maxHR } = estimateMaxHR(recent, ageFromDob(u?.dob));
  const per = duration / hr.length;
  const secs = [0, 0, 0, 0, 0];
  for (const h of hr) secs[zoneForHR(h, maxHR) - 1] += per;
  const [a, b, c, d, e] = secs.map(Math.round);
  await db.update(runs).set({ timeInZone1: a, timeInZone2: b, timeInZone3: c, timeInZone4: d, timeInZone5: e } as any).where(eq(runs.id, runId));
  console.log(`[fillTimeInZones] ${runId}: time in zones ${secs.map(Math.round).join("/")} s (max HR ${maxHR})`);
}
