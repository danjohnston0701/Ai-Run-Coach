// Strava API Policy §7.4 (effective 2026-06-01): when a runner revokes our authorisation we must
// delete their Strava Data and anything derived from it within 30 days. Daniel, 2026-12-10:
// delete the imported runs of every runner without an active Strava authorisation.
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

/** Every runner with Strava runs but no active authorisation (startup sweep + one-off clean-up). */
export async function deleteStravaRunsWithoutAuthorisation(): Promise<{ users: number; runs: number }> {
  const { rows } = await pool.query(
    `SELECT DISTINCT r.user_id FROM runs r
     WHERE r.external_source = 'strava'
       AND NOT EXISTS (SELECT 1 FROM connected_devices d WHERE d.user_id = r.user_id AND d.device_type = 'strava'
                       AND d.is_active = true AND d.refresh_token IS NOT NULL)`,
  );
  let runs = 0;
  for (const r of rows) runs += await deleteStravaRunsForUser(r.user_id);
  return { users: rows.length, runs };
}
