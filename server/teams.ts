// Teams: a coach sees the runs of players who joined their team and agreed to share
// (first team: Otago University Blues Under 20s rugby, sponsored by Ai Run Coach, 2026-11-29).
//
// - A team has two invite codes: players join with `invite_code` (consent screen, and the team's
//   sponsored subscription), coaches with `coach_invite_code` (no data shared, no subscription).
//   Joining is on the web (`/join/:code`), so it needs no app release.
// - Sponsorship: a player who joins gets `sponsor_tier` until `sponsor_until`
//   (entitlement_type `team_sponsor`). Their previous subscription columns are kept in
//   `team_members.prior_entitlement` and put back when they leave or the sponsorship ends
//   (daily sweep). A player who already pays through a store, or holds a comp that lasts
//   longer, is left alone (`sponsored = false`).
// - A coach sees a player only while that player is an active member who consented
//   (`left_at IS NULL AND consented_at IS NOT NULL`). Enforced here (`coachCanSeePlayer`) and
//   in run-access.ts for single-run reads.
// Raw SQL (not in the Drizzle schema); tables created by auto-migrate.ts.

import crypto from "crypto";
import { pool } from "./db";

/**
 * Coaches see only runs recorded with Ai Run Coach (phone, or our Garmin / Galaxy Watch /
 * Apple Watch apps), never imports (Strava, Garmin Connect, anything added later): Daniel,
 * 2026-12-10, and Strava's API Policy §2.3 lets a runner's Strava data be shown only to them.
 * An allow-list, so a new import source stays hidden by default. Mirrored in run-access.ts.
 */
export const COACH_VISIBLE_SOURCES = ["garmin_companion", "wearos_companion"];
export const coachVisibleRun = (alias: string) =>
  `(${alias}.external_source IS NULL OR ${alias}.external_source IN ('garmin_companion','wearos_companion'))`;

export const TEAM_SPONSOR_ENTITLEMENT = "team_sponsor";

/** Shown on the join page and stored by version with each consent. Change = bump the version. */
export const CONSENT_VERSION = 1;
export const CONSENT_ITEMS = [
  "Your runs and walks: date, distance, time, pace, route map and splits",
  "Heart rate and cadence recorded on those runs",
  "Fitness test results and any training load you log",
  "When you were last active",
];

export type TeamRole = "player" | "coach";

export interface TeamRow {
  id: string;
  name: string;
  invite_code: string;
  coach_invite_code: string;
  sponsor_tier: string | null;
  sponsor_until: Date | null;
  timezone: string;
  groups: string[];
}

/** 8 characters, no 0/O/1/I/L so it can be read out at training. */
export function newInviteCode(): string {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const bytes = crypto.randomBytes(8);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

export async function findTeamByCode(code: string): Promise<{ team: TeamRow; role: TeamRole } | null> {
  const c = String(code || "").trim().toUpperCase();
  if (!c) return null;
  const { rows } = await pool.query(
    `SELECT * FROM teams WHERE upper(invite_code) = $1 OR upper(coach_invite_code) = $1 LIMIT 1`, [c]);
  const team = rows[0] as TeamRow | undefined;
  if (!team) return null;
  return { team, role: team.coach_invite_code.toUpperCase() === c ? "coach" : "player" };
}

export async function getMembership(teamId: string, userId: string) {
  const { rows } = await pool.query(
    `SELECT * FROM team_members WHERE team_id = $1 AND user_id = $2`, [teamId, userId]);
  return rows[0] ?? null;
}

export async function isTeamCoach(teamId: string, userId: string): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT 1 FROM team_members WHERE team_id = $1 AND user_id = $2 AND role = 'coach' AND left_at IS NULL`,
    [teamId, userId]);
  return rows.length > 0;
}

/** True when `coachId` coaches a team on which `playerId` is an active, consented player. */
export async function coachCanSeePlayer(coachId: string, playerId: string, teamId?: string): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT 1 FROM team_members c JOIN team_members p ON p.team_id = c.team_id
      WHERE c.user_id = $1 AND c.role = 'coach' AND c.left_at IS NULL
        AND p.user_id = $2 AND p.role = 'player' AND p.left_at IS NULL AND p.consented_at IS NOT NULL
        AND ($3::varchar IS NULL OR c.team_id = $3)
      LIMIT 1`,
    [coachId, playerId, teamId ?? null]);
  return rows.length > 0;
}

/**
 * Should the sponsorship replace this user's current subscription? Not when they pay through a
 * store, or already hold something at least as good that lasts at least as long.
 */
function shouldSponsor(u: any, until: Date | null): boolean {
  const type = String(u.entitlement_type || "");
  const status = String(u.subscription_status || "").toLowerCase();
  const tier = String(u.subscription_tier || "").toLowerCase();
  if (type === TEAM_SPONSOR_ENTITLEMENT) return true; // another team's sponsorship: refresh it
  if ((type.startsWith("apple") || type.startsWith("google_play")) && status === "active") return false;
  const paidTier = tier === "standard" || tier === "premium";
  if (paidTier && status === "active") {
    const exp = u.entitlement_expires_at ? new Date(u.entitlement_expires_at) : null;
    if (!exp) return false;                                   // lifetime comp
    if (until && exp.getTime() >= until.getTime()) return false; // lasts longer than the sponsorship
  }
  return true;
}

/**
 * Give `userId` the team's sponsored subscription if it's running and better than what they have.
 * Returns the subscription to restore later (`prior`). Caller holds a transaction.
 */
async function applySponsorship(client: any, team: TeamRow, userId: string, existingPrior: any) {
  if (!team.sponsor_tier || !team.sponsor_until || new Date(team.sponsor_until) <= new Date()) {
    return { sponsored: false, prior: null };
  }
  const u = (await client.query(
    `SELECT subscription_tier, subscription_status, entitlement_type, ${ISO("entitlement_expires_at")} AS entitlement_expires_at,
            ai_plans_enabled
       FROM users WHERE id = $1 FOR UPDATE`, [userId])).rows[0];
  if (!u || !shouldSponsor(u, new Date(team.sponsor_until))) return { sponsored: false, prior: null };
  // Keep the subscription they had before any sponsorship, not a previous team's.
  const prior = u.entitlement_type === TEAM_SPONSOR_ENTITLEMENT ? existingPrior : u;
  // users.entitlement_expires_at is UTC without a time zone: convert in SQL, not in JS.
  await client.query(
    `UPDATE users SET subscription_tier = $2, subscription_status = 'active', entitlement_type = $3,
            entitlement_expires_at = (SELECT sponsor_until AT TIME ZONE 'UTC' FROM teams WHERE id = $4),
            ai_plans_enabled = true WHERE id = $1`,
    [userId, team.sponsor_tier, TEAM_SPONSOR_ENTITLEMENT, team.id]);
  return { sponsored: true, prior };
}

export async function joinTeam(code: string, userId: string, consent: boolean) {
  const found = await findTeamByCode(code);
  if (!found) return { ok: false as const, status: 404, error: "That invite code isn't valid." };
  const { team, role } = found;
  if (role === "player" && !consent) {
    return { ok: false as const, status: 400, error: "Please agree to share your training with your coaches to join." };
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const existing = (await client.query(
      `SELECT * FROM team_members WHERE team_id = $1 AND user_id = $2 FOR UPDATE`, [team.id, userId])).rows[0];
    if (existing && !existing.left_at && existing.role === role) {
      await client.query("COMMIT");
      return { ok: true as const, team, role, alreadyMember: true, sponsored: !!existing.sponsored };
    }
    // A coach joining as a player too (or the reverse) keeps one row: the newer role wins,
    // except a coach never loses coach access by using the player code.
    const newRole: TeamRole = existing && !existing.left_at && existing.role === "coach" ? "coach" : role;

    const { sponsored, prior } = newRole === "player"
      ? await applySponsorship(client, team, userId, existing?.prior_entitlement ?? null)
      : { sponsored: false, prior: null };

    const consentAt = newRole === "player" ? new Date() : null;
    await client.query(
      `INSERT INTO team_members (team_id, user_id, role, consented_at, consent_version, sponsored, prior_entitlement)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (team_id, user_id) DO UPDATE SET
         role = EXCLUDED.role, left_at = NULL, joined_at = NOW(),
         consented_at = COALESCE(EXCLUDED.consented_at, team_members.consented_at),
         consent_version = COALESCE(EXCLUDED.consent_version, team_members.consent_version),
         sponsored = EXCLUDED.sponsored OR team_members.sponsored AND team_members.left_at IS NULL,
         prior_entitlement = COALESCE(EXCLUDED.prior_entitlement, team_members.prior_entitlement)`,
      [team.id, userId, newRole, consentAt, consentAt ? CONSENT_VERSION : null, sponsored,
       prior ? JSON.stringify(prior) : null]);
    await client.query("COMMIT");
    return { ok: true as const, team, role: newRole, alreadyMember: false, sponsored };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** Put back the subscription a sponsored player had before joining, if the sponsorship is still theirs. */
async function endSponsorship(client: any, userId: string, prior: any) {
  const p = prior || {};
  await client.query(
    `UPDATE users SET subscription_tier = $2, subscription_status = $3, entitlement_type = $4,
            entitlement_expires_at = $5::timestamp, ai_plans_enabled = COALESCE($6, true)
      WHERE id = $1 AND entitlement_type = $7`,
    [userId, p.subscription_tier ?? null, p.subscription_status ?? null, p.entitlement_type ?? null,
     p.entitlement_expires_at ?? null, p.ai_plans_enabled ?? null, TEAM_SPONSOR_ENTITLEMENT]);
}

export async function leaveTeam(teamId: string, userId: string): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const m = (await client.query(
      `UPDATE team_members SET left_at = NOW() WHERE team_id = $1 AND user_id = $2 AND left_at IS NULL RETURNING *`,
      [teamId, userId])).rows[0];
    if (!m) { await client.query("COMMIT"); return false; }
    if (m.sponsored) {
      // Another active sponsored membership keeps the subscription going.
      const other = (await client.query(
        `SELECT 1 FROM team_members tm JOIN teams t ON t.id = tm.team_id
          WHERE tm.user_id = $1 AND tm.left_at IS NULL AND tm.sponsored AND t.sponsor_until > NOW()`, [userId])).rows[0];
      if (!other) await endSponsorship(client, userId, m.prior_entitlement);
    }
    await client.query("COMMIT");
    return true;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/**
 * Daily: sponsorships past their end date go back to what the player had before; and a player who
 * wasn't sponsored when they joined (a store subscription, a comp) is sponsored once that lapses.
 */
export async function expireTeamSponsorships(): Promise<{ ended: number; started: number }> {
  const { rows } = await pool.query(
    `SELECT u.id, (SELECT tm.prior_entitlement FROM team_members tm WHERE tm.user_id = u.id AND tm.sponsored
                    ORDER BY tm.joined_at ASC LIMIT 1) AS prior
       FROM users u
      WHERE u.entitlement_type = $1 AND u.entitlement_expires_at < NOW() AT TIME ZONE 'UTC'`, [TEAM_SPONSOR_ENTITLEMENT]);
  let ended = 0;
  for (const r of rows) {
    const client = await pool.connect();
    try {
      await endSponsorship(client, r.id, r.prior);
      await client.query(`UPDATE team_members SET sponsored = false WHERE user_id = $1 AND sponsored`, [r.id]);
      ended++;
    } finally { client.release(); }
  }

  const candidates = (await pool.query(
    `SELECT tm.team_id, tm.user_id FROM team_members tm JOIN teams t ON t.id = tm.team_id
      WHERE tm.role = 'player' AND tm.left_at IS NULL AND tm.consented_at IS NOT NULL AND NOT tm.sponsored
        AND t.sponsor_tier IS NOT NULL AND t.sponsor_until > NOW()`)).rows;
  let started = 0;
  for (const c of candidates) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const team = (await client.query(`SELECT * FROM teams WHERE id = $1`, [c.team_id])).rows[0];
      const res = await applySponsorship(client, team, c.user_id, null);
      if (res.sponsored) {
        await client.query(
          `UPDATE team_members SET sponsored = true, prior_entitlement = $3 WHERE team_id = $1 AND user_id = $2`,
          [c.team_id, c.user_id, res.prior ? JSON.stringify(res.prior) : null]);
        started++;
      }
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      console.error(`[Teams] Couldn't sponsor ${c.user_id}:`, e);
    } finally { client.release(); }
  }
  if (ended || started) console.log(`[Teams] Sponsorships: ${ended} ended, ${started} started`);
  return { ended, started };
}

// ── Coach console data ──────────────────────────────────────────────────────────────────────

// runs.distance is km; legacy rows may be metres (> 200).
const KM = `(CASE WHEN r.distance > 200 THEN r.distance / 1000.0 ELSE r.distance END)`;
// Timestamp-without-time-zone columns hold UTC; hand them to clients as ISO strings with a Z.
const ISO = (col: string) => `to_char(${col}, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
const AT = (tz: string) => `((r.completed_at AT TIME ZONE 'UTC') AT TIME ZONE '${tz.replace(/'/g, "")}')`;

export async function getSquad(team: TeamRow) {
  const tz = team.timezone || "Pacific/Auckland";
  const { rows } = await pool.query(
    `WITH p AS (
       SELECT tm.user_id, tm.group_name, tm.joined_at, u.name, u.email, u.profile_pic,
              u.subscription_tier, u.entitlement_type, u.entitlement_expires_at
         FROM team_members tm JOIN users u ON u.id = tm.user_id
        WHERE tm.team_id = $1 AND tm.role = 'player' AND tm.left_at IS NULL AND tm.consented_at IS NOT NULL
     ), wk AS (SELECT date_trunc('week', NOW() AT TIME ZONE $2) AS start)
     SELECT p.*,
       COALESCE(SUM(${KM}) FILTER (WHERE ${AT(tz)} >= wk.start), 0)::float AS week_km,
       COALESCE(SUM(r.duration) FILTER (WHERE ${AT(tz)} >= wk.start), 0)::int AS week_seconds,
       COUNT(r.id) FILTER (WHERE ${AT(tz)} >= wk.start)::int AS week_runs,
       COALESCE(SUM(${KM}) FILTER (WHERE r.completed_at > NOW() - INTERVAL '28 days'), 0)::float AS km_28d,
       COALESCE(SUM(r.duration) FILTER (WHERE r.completed_at > NOW() - INTERVAL '28 days'), 0)::int AS seconds_28d,
       COUNT(r.id) FILTER (WHERE r.completed_at > NOW() - INTERVAL '28 days')::int AS runs_28d,
       ROUND(AVG(r.avg_heart_rate) FILTER (WHERE r.completed_at > NOW() - INTERVAL '28 days' AND r.avg_heart_rate > 0))::int AS avg_hr_28d,
       (SELECT ${ISO("MAX(r2.completed_at)")} FROM runs r2 WHERE r2.user_id = p.user_id AND ${coachVisibleRun("r2")}) AS last_run_at
     FROM p CROSS JOIN wk
     LEFT JOIN runs r ON r.user_id = p.user_id AND r.completed_at > NOW() - INTERVAL '35 days' AND ${coachVisibleRun("r")}
     GROUP BY p.user_id, p.group_name, p.joined_at, p.name, p.email, p.profile_pic,
              p.subscription_tier, p.entitlement_type, p.entitlement_expires_at, wk.start
     ORDER BY lower(p.name)`,
    [team.id, tz]);
  return rows.map((r: any) => ({
    userId: r.user_id,
    name: r.name,
    email: r.email,
    profilePic: r.profile_pic,
    group: r.group_name,
    joinedAt: r.joined_at,
    week: { km: round1(r.week_km), minutes: Math.round(r.week_seconds / 60), runs: r.week_runs },
    last28: { km: round1(r.km_28d), minutes: Math.round(r.seconds_28d / 60), runs: r.runs_28d, avgHeartRate: r.avg_hr_28d },
    lastRunAt: r.last_run_at,
  }));
}

export async function getPlayer(team: TeamRow, userId: string) {
  const tz = team.timezone || "Pacific/Auckland";
  const u = (await pool.query(
    `SELECT u.id, u.name, u.email, u.profile_pic, tm.group_name, tm.joined_at
       FROM users u JOIN team_members tm ON tm.user_id = u.id AND tm.team_id = $2 WHERE u.id = $1`,
    [userId, team.id])).rows[0];
  if (!u) return null;
  const weeks = (await pool.query(
    `WITH w AS (
       SELECT generate_series(date_trunc('week', NOW() AT TIME ZONE $2) - INTERVAL '11 weeks',
                              date_trunc('week', NOW() AT TIME ZONE $2), INTERVAL '1 week') AS start)
     SELECT to_char(w.start, 'YYYY-MM-DD') AS week_start, COALESCE(SUM(${KM}), 0)::float AS km, COALESCE(SUM(r.duration), 0)::int AS seconds,
            COUNT(r.id)::int AS runs,
            ROUND(AVG(r.avg_heart_rate) FILTER (WHERE r.avg_heart_rate > 0))::int AS avg_hr
       FROM w LEFT JOIN runs r ON r.user_id = $1 AND ${coachVisibleRun("r")} AND ${AT(tz)} >= w.start AND ${AT(tz)} < w.start + INTERVAL '1 week'
      GROUP BY w.start ORDER BY w.start`,
    [userId, tz])).rows;
  const runs = (await pool.query(
    `SELECT r.id, r.name, ${KM}::float AS km, r.duration, r.avg_pace, r.avg_heart_rate, r.max_heart_rate,
            r.cadence, r.elevation_gain, ${ISO("r.completed_at")} AS completed_at, r.workout_type, r.recording_source, r.activity_type
       FROM runs r WHERE r.user_id = $1 AND ${coachVisibleRun("r")} ORDER BY r.completed_at DESC LIMIT 60`, [userId])).rows;
  return {
    userId: u.id, name: u.name, email: u.email, profilePic: u.profile_pic, group: u.group_name, joinedAt: u.joined_at,
    weeks: weeks.map((w: any) => ({
      weekStart: w.week_start, km: round1(w.km), minutes: Math.round(w.seconds / 60), runs: w.runs, avgHeartRate: w.avg_hr,
    })),
    runs: runs.map((r: any) => ({
      id: r.id, name: r.name, km: round2(r.km), durationSeconds: r.duration, avgPace: r.avg_pace,
      avgHeartRate: r.avg_heart_rate, maxHeartRate: r.max_heart_rate, cadence: r.cadence,
      elevationGain: r.elevation_gain, completedAt: r.completed_at,
      workoutType: r.workout_type, recordingSource: r.recording_source, activityType: r.activity_type,
    })),
  };
}

const round1 = (n: number) => Math.round((Number(n) || 0) * 10) / 10;
const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
