// Strava's API app is capped at 10 connected athletes, and every slot is taken. A capacity
// increase is under review, and Strava refuses one for an app that isn't at its limit
// (Daniel, 2026-12-01), so slots are never freed in advance. Instead, when a new runner taps
// Connect, one athlete from SWAP_POOL (trial ended, not using the app; only syncing old
// Strava runs) is deauthorised at that moment, and the runner takes their place. The count
// stays at 10, apart from the minutes between the tap and the runner finishing Strava's
// consent screen.
//
// Table strava_slot_swaps (auto-migrated): one row per pool athlete removed.
//   status 'freed'  → deauthorised; the slot is held for reserved_for_user_id until
//                     filled_at, or handed to the next runner once the hold goes stale.
//   status 'failed' → Strava didn't confirm the deauthorisation; never counted as a slot.
// A runner who abandons Strava's consent screen leaves the slot free (9 of 10) until the
// next runner taps Connect; it is never used to remove another pool athlete.
import { pool } from "./db";
import { refreshStravaToken } from "./strava-oauth-service";
import axios from "axios";

/** Removed in this order, one per new connection. Ben Johnston kept on purpose (Daniel). */
const SWAP_POOL: Array<{ userId: string; name: string }> = [
  { userId: "9fec814f-8eef-45bf-a17c-d314a28a59ef", name: "原田航輔" },
  { userId: "6c223ad9-4440-4a1a-83a8-fcf7d6b1b92d", name: "kawa" },
  { userId: "eee4cce8-c90c-45d6-94cb-8e75e6c89612", name: "Leobrain" },
  { userId: "da3cd617-faa7-4dd0-9c27-3ec0f84ac762", name: "Phu" },
  { userId: "1a65fd6a-5905-49cc-83c1-0aa7f5c43985", name: "Grainne" },
];

/** A runner who doesn't finish Strava's consent within this keeps no claim on the slot. */
const HOLD_MINUTES = 15;

/**
 * Deauthorise a Strava athlete properly: access tokens expire after 6 hours, so refresh first
 * (the old disconnect sent the stored, usually expired token, and Strava never freed the slot).
 * Returns "ok", or "revoked" when the refresh token is no longer valid, i.e. the athlete
 * already revoked access on Strava (so they don't hold a slot).
 */
export async function deauthorizeStravaAthlete(refreshToken: string | null, accessToken: string | null): Promise<"ok" | "revoked"> {
  let token = accessToken;
  if (refreshToken) {
    try {
      token = (await refreshStravaToken(refreshToken)).accessToken;
    } catch (err: any) {
      // 400/401 from the token endpoint = refresh token invalid (athlete revoked access)
      if (/status code 40[01]/.test(String(err?.message))) return "revoked";
      throw err;
    }
  }
  if (!token) return "revoked";
  try {
    await axios.post("https://www.strava.com/oauth/deauthorize", {}, { headers: { Authorization: `Bearer ${token}` } });
    return "ok";
  } catch (err: any) {
    if (err?.response?.status === 401) return "revoked";
    throw err;
  }
}

/** Is this pool athlete still not using the app? Checked again at the moment of removal. */
async function stillInactive(userId: string): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT
       (u.subscription_tier IS NULL OR (u.entitlement_expires_at IS NOT NULL AND u.entitlement_expires_at < NOW() AT TIME ZONE 'UTC'))
         AND (u.trial_expires_at IS NULL OR u.trial_expires_at < NOW() AT TIME ZONE 'UTC') AS lapsed,
       EXISTS (SELECT 1 FROM user_activity a WHERE a.user_id = u.id AND a.created_at > NOW() - INTERVAL '30 days') AS active_app,
       EXISTS (SELECT 1 FROM runs r WHERE r.user_id = u.id AND COALESCE(r.recording_source, '') <> 'strava_import'
               AND r.completed_at > NOW() AT TIME ZONE 'UTC' - INTERVAL '30 days') AS ran_in_app
     FROM users u WHERE u.id = $1`,
    [userId],
  );
  const r = rows[0];
  return !!r && r.lapsed && !r.active_app && !r.ran_in_app;
}

/**
 * Called when a runner with no Strava connection taps Connect while new connections are
 * closed. Returns true when a slot is (now) free for them, false when none can be made.
 */
export async function claimStravaSlot(userId: string): Promise<boolean> {
  // 1. A slot already held for this runner (they tapped Connect again), or a free slot whose
  //    hold has gone stale, or one never held.
  const held = await pool.query(
    `UPDATE strava_slot_swaps SET reserved_for_user_id = $1, reserved_at = NOW()
     WHERE id = (
       SELECT id FROM strava_slot_swaps
       WHERE status = 'freed' AND filled_at IS NULL
         AND (reserved_for_user_id = $1 OR reserved_at IS NULL OR reserved_at < NOW() - INTERVAL '${HOLD_MINUTES} minutes')
       ORDER BY (reserved_for_user_id = $1) DESC NULLS LAST, evicted_at
       LIMIT 1 FOR UPDATE SKIP LOCKED)
     RETURNING id`,
    [userId],
  );
  if (held.rowCount) return true;

  // 2. Remove the next pool athlete. The INSERT claims them (unique on evicted_user_id), so two
  //    server instances can't both remove the same athlete or remove two for one runner.
  for (const candidate of SWAP_POOL) {
    const { rows: [device] } = await pool.query(
      `SELECT id, access_token, refresh_token FROM connected_devices
       WHERE user_id = $1 AND device_type = 'strava' AND is_active = true LIMIT 1`,
      [candidate.userId],
    );
    if (!device) continue;
    if (!(await stillInactive(candidate.userId))) {
      console.log(`[StravaSlot] Skipping ${candidate.name}: using the app again`);
      continue;
    }
    const claim = await pool.query(
      `INSERT INTO strava_slot_swaps (evicted_user_id, status, reserved_for_user_id, reserved_at)
       VALUES ($1, 'removing', $2, NOW()) ON CONFLICT (evicted_user_id) DO NOTHING RETURNING id`,
      [candidate.userId, userId],
    );
    if (!claim.rowCount) continue;
    const swapId = claim.rows[0].id;
    try {
      const result = await deauthorizeStravaAthlete(device.refresh_token, device.access_token);
      await pool.query(
        `UPDATE connected_devices SET is_active = false, updated_at = NOW() WHERE user_id = $1 AND device_type = 'strava'`,
        [candidate.userId],
      );
      await pool.query(
        `UPDATE strava_slot_swaps SET status = 'freed', deauth_result = $2, evicted_at = NOW() WHERE id = $1`,
        [swapId, result],
      );
      console.log(`[StravaSlot] Removed ${candidate.name} (${result}) to make room for ${userId}`);
      return true;
    } catch (err: any) {
      await pool.query(
        `UPDATE strava_slot_swaps SET status = 'failed', deauth_result = $2 WHERE id = $1`,
        [swapId, String(err?.response?.status ?? err?.message ?? err).slice(0, 200)],
      );
      console.error(`[StravaSlot] Couldn't remove ${candidate.name}:`, err?.response?.data ?? err?.message);
      // Strava may still count them, so no slot. Don't cascade through the pool on an outage.
      return false;
    }
  }
  console.log(`[StravaSlot] No slot for ${userId}: swap pool used up`);
  return false;
}

/** The runner finished connecting: the slot held for them is filled. */
export async function markStravaSlotFilled(userId: string): Promise<void> {
  await pool.query(
    `UPDATE strava_slot_swaps SET filled_by_user_id = $1, filled_at = NOW()
     WHERE id = (SELECT id FROM strava_slot_swaps WHERE status = 'freed' AND filled_at IS NULL
                 AND reserved_for_user_id = $1 ORDER BY evicted_at LIMIT 1)`,
    [userId],
  );
}
