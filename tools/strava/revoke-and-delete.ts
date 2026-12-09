// One-off (2026-12-10): revoke disconnected Strava athletes that still hold tokens and delete
// the Strava runs of every runner without an active authorisation. The server's startup sweep
// does the same after a redeploy. Dry run by default; --apply to act.
//   TZ=UTC npx tsx --env-file=.env tools/strava/revoke-and-delete.ts [--apply]
import { pool } from "../../server/db";

const apply = process.argv.includes("--apply");
const tokens = await pool.query(
  `SELECT user_id, is_active FROM connected_devices WHERE device_type = 'strava'
     AND (access_token IS NOT NULL OR refresh_token IS NOT NULL)
     AND NOT EXISTS (SELECT 1 FROM connected_devices a WHERE a.user_id = connected_devices.user_id
                     AND a.device_type = 'strava' AND a.is_active = true)`);
console.log("Disconnected rows still holding tokens:", tokens.rows);
const runs = await pool.query(
  `SELECT r.user_id, u.name, COUNT(*)::int AS runs FROM runs r JOIN users u ON u.id = r.user_id
   WHERE r.external_source = 'strava' AND NOT EXISTS (SELECT 1 FROM connected_devices d
     WHERE d.user_id = r.user_id AND d.device_type = 'strava' AND d.is_active = true AND d.refresh_token IS NOT NULL)
   GROUP BY 1, 2`);
console.log("Strava runs to delete:", runs.rows);
if (apply) {
  const { revokeDisconnectedStravaAuthorisations } = await import("../../server/strava-slot-swap");
  await revokeDisconnectedStravaAuthorisations();
  const left = await pool.query(`SELECT COUNT(*)::int n FROM runs r WHERE r.external_source='strava' AND NOT EXISTS (SELECT 1 FROM connected_devices d WHERE d.user_id=r.user_id AND d.device_type='strava' AND d.is_active AND d.refresh_token IS NOT NULL)`);
  console.log("Remaining unauthorised Strava runs:", left.rows[0].n);
}
await pool.end();
process.exit(0);
