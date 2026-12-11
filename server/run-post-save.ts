// Follow-up work for runs saved outside POST /api/runs' normal create path: a watch run saved by
// the companion endpoints (session/end, upload-batch) or a phone upload merged into one. Those
// runs never reached updateKnownRoutes() or the derived-column fill, so Daniel's Garmin run on
// 2026-12-12 was saved with no workout_type ("free") and no route-memory link, and his route
// history stopped learning from watch runs. Non-blocking; never throws.
import { db } from "./db";
import { runs } from "@shared/schema";
import { eq } from "drizzle-orm";
import { updateKnownRoutes } from "./route-recognition-service";
import { ensureRunDerivedFields } from "./run-derived-fields";

export function afterWatchRunSaved(runId: string | null | undefined): void {
  if (!runId) return;
  setImmediate(async () => {
    try {
      await ensureRunDerivedFields(runId);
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
