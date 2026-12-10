// One-off (2026-12-10, Daniel): Strava is retired. Revoke every Strava authorisation we hold and
// delete the imported runs of the runners still connected today. Runners who had already
// disconnected keep their imported runs (Daniel's call). Dry run by default; --apply to act.
//   TZ=UTC npx tsx --env-file=.env tools/strava/retire-strava.ts [--apply]
import { pool } from "../../server/db";

const apply = process.argv.includes("--apply");
// Decide who loses their runs BEFORE revoking: afterwards nobody looks connected.
const connected = await pool.query(
  `SELECT d.user_id, u.name, (SELECT COUNT(*)::int FROM runs r WHERE r.user_id = d.user_id AND r.external_source = 'strava') AS runs
   FROM (SELECT DISTINCT user_id FROM connected_devices WHERE device_type = 'strava' AND is_active = true AND refresh_token IS NOT NULL) d
   JOIN users u ON u.id = d.user_id ORDER BY 3 DESC`);
const tokensOnly = await pool.query(
  `SELECT DISTINCT user_id FROM connected_devices WHERE device_type = 'strava'
     AND (access_token IS NOT NULL OR refresh_token IS NOT NULL)
     AND user_id <> ALL($1::varchar[])`, [connected.rows.map((r: any) => r.user_id)]);
console.log("Connected (revoke + delete runs):", connected.rows,
  "total runs:", connected.rows.reduce((n: number, r: any) => n + r.runs, 0));
console.log("Disconnected but holding tokens (revoke only, runs kept):", tokensOnly.rows.length);

if (apply) {
  const { revokeStravaForUser } = await import("../../server/strava-slot-swap");
  const { deleteStravaRunsForUser } = await import("../../server/strava-data-deletion");
  let deleted = 0;
  for (const r of connected.rows) {
    await revokeStravaForUser(r.user_id);
    deleted += await deleteStravaRunsForUser(r.user_id);
  }
  for (const r of tokensOnly.rows) await revokeStravaForUser(r.user_id);
  const left = await pool.query(`SELECT COUNT(*)::int n FROM connected_devices WHERE device_type='strava' AND (access_token IS NOT NULL OR refresh_token IS NOT NULL)`);
  console.log(`Deleted ${deleted} runs. Strava rows still holding tokens: ${left.rows[0].n}`);
}
await pool.end();
process.exit(0);
