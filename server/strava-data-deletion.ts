// Deletes a runner's Strava-imported runs. Used by the one-off retirement of Strava
// (tools/strava/retire-strava.ts, 2026-12-10): the runners still connected that day were revoked
// and their imported runs deleted. Runs of runners who had already disconnected were kept
// (Daniel), so nothing calls this automatically.
//
// Each run goes through storage.deleteRun (the same dependent-row cleanup as the in-app delete),
// then it's taken out of any known route built from it (a route left with no runs is removed),
// and the stats cache and fitness history are recomputed, as DELETE /api/runs/:id does.
import { pool } from "./db";
import { storage } from "./storage";
import { onRunDeleted } from "./user-stats-cache";
import { recalculateHistoricalFitness } from "./fitness-service";

export async function deleteStravaRunsForUser(userId: string): Promise<number> {
  const { rows } = await pool.query(
    `SELECT id FROM runs WHERE user_id = $1 AND external_source = 'strava'`,
    [userId],
  );
  if (!rows.length) return 0;
  const ids: string[] = rows.map((r: any) => r.id);

  for (const id of ids) await storage.deleteRun(id);

  // Known routes: drop the deleted runs; a route with none left goes too.
  await pool.query(
    `UPDATE known_routes k SET
       constituent_run_ids = COALESCE((SELECT jsonb_agg(e) FROM jsonb_array_elements(k.constituent_run_ids) e
                                       WHERE NOT (e #>> '{}' = ANY($2::text[]))), '[]'::jsonb),
       updated_at = NOW()
     WHERE k.user_id = $1 AND EXISTS (SELECT 1 FROM jsonb_array_elements(k.constituent_run_ids) e
                                      WHERE e #>> '{}' = ANY($2::text[]))`,
    [userId, ids],
  );
  await pool.query(
    `UPDATE known_routes k SET run_count = jsonb_array_length(k.constituent_run_ids) WHERE k.user_id = $1`,
    [userId],
  );
  const empty = await pool.query(
    `SELECT id FROM known_routes WHERE user_id = $1 AND jsonb_array_length(constituent_run_ids) = 0`,
    [userId],
  );
  for (const r of empty.rows) {
    await pool.query(`UPDATE runs SET known_route_id = NULL WHERE known_route_id = $1`, [r.id]);
    await pool.query(`DELETE FROM known_routes WHERE id = $1`, [r.id]);
  }

  await onRunDeleted(userId).catch((e) => console.error("[StravaDelete] stats recompute:", e?.message));
  await recalculateHistoricalFitness(userId).catch((e) => console.error("[StravaDelete] fitness:", e?.message));
  console.log(`[StravaDelete] Deleted ${ids.length} Strava run(s) and ${empty.rowCount} empty known route(s) for ${userId}`);
  return ids.length;
}
