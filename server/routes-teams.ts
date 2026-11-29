// Teams and the coach console — see server/teams.ts for the rules.
//
//   GET  /api/teams/invite/:code           team name, role the code gives, consent items (+ your membership if signed in)
//   POST /api/teams/join                   { code, consent } → join as player (sponsored) or coach
//   GET  /api/teams/mine                   teams you belong to
//   POST /api/teams/:teamId/leave          leave; ends a sponsorship and the coaches' access
//   GET  /api/coach/teams                  teams you coach (with both invite codes)
//   GET  /api/coach/teams/:teamId/squad    every consented player with this week's and 28-day totals
//   GET  /api/coach/teams/:teamId/players/:userId          12 weekly totals + recent runs
//   PATCH /api/coach/teams/:teamId/players/:userId         { group }
//   PUT  /api/coach/teams/:teamId/groups                   { groups: string[] }
//   POST /api/admin/teams                  admin: { name, sponsorTier?, sponsorUntil?, timezone?, coachEmails? }
// Single runs are read through GET /api/runs/:id and /analysis (run-access.ts lets a coach in).

import type { Express, Response } from "express";
import { pool, db } from "./db";
import { users } from "@shared/schema";
import { eq } from "drizzle-orm";
import { authMiddleware, optionalAuthMiddleware, type AuthenticatedRequest } from "./auth";
import {
  CONSENT_ITEMS, CONSENT_VERSION, coachCanSeePlayer, findTeamByCode, getMembership, getPlayer, getSquad,
  isTeamCoach, joinTeam, leaveTeam, newInviteCode, type TeamRow,
} from "./teams";

async function loadCoachedTeam(req: AuthenticatedRequest, res: Response): Promise<TeamRow | null> {
  const teamId = req.params.teamId;
  if (!(await isTeamCoach(teamId, req.user!.userId))) {
    res.status(404).json({ error: "Team not found" });
    return null;
  }
  const { rows } = await pool.query(`SELECT * FROM teams WHERE id = $1`, [teamId]);
  if (!rows[0]) { res.status(404).json({ error: "Team not found" }); return null; }
  return rows[0];
}

const publicTeam = (t: TeamRow) => ({
  id: t.id, name: t.name, sponsorTier: t.sponsor_tier, sponsorUntil: t.sponsor_until, timezone: t.timezone,
});

export function registerTeamRoutes(app: Express) {
  app.get("/api/teams/invite/:code", optionalAuthMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const found = await findTeamByCode(req.params.code);
      if (!found) return res.status(404).json({ error: "That invite code isn't valid." });
      const membership = req.user?.userId ? await getMembership(found.team.id, req.user.userId) : null;
      const sponsorActive = !!(found.team.sponsor_until && new Date(found.team.sponsor_until) > new Date());
      res.json({
        team: publicTeam(found.team),
        role: found.role,
        sponsorActive,
        consentItems: found.role === "player" ? CONSENT_ITEMS : [],
        consentVersion: CONSENT_VERSION,
        membership: membership && !membership.left_at ? { role: membership.role, joinedAt: membership.joined_at } : null,
      });
    } catch (e: any) {
      console.error("[Teams] invite lookup error:", e);
      res.status(500).json({ error: "Couldn't load that invite" });
    }
  });

  app.post("/api/teams/join", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const result = await joinTeam(String(req.body?.code || ""), req.user!.userId, req.body?.consent === true);
      if (!result.ok) return res.status(result.status).json({ success: false, error: result.error });
      console.log(`[Teams] ${req.user!.userId} joined ${result.team.name} as ${result.role}` +
        `${result.sponsored ? " (sponsored)" : ""}${result.alreadyMember ? " (already a member)" : ""}`);
      res.json({ success: true, team: publicTeam(result.team), role: result.role, sponsored: result.sponsored,
        alreadyMember: result.alreadyMember });
    } catch (e: any) {
      console.error("[Teams] join error:", e);
      res.status(500).json({ success: false, error: "Couldn't join the team. Please try again." });
    }
  });

  app.get("/api/teams/mine", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { rows } = await pool.query(
        `SELECT t.*, tm.role, tm.joined_at, tm.sponsored FROM team_members tm JOIN teams t ON t.id = tm.team_id
          WHERE tm.user_id = $1 AND tm.left_at IS NULL ORDER BY tm.joined_at`, [req.user!.userId]);
      res.json(rows.map((r: any) => ({ team: publicTeam(r), role: r.role, joinedAt: r.joined_at, sponsored: r.sponsored })));
    } catch (e: any) {
      console.error("[Teams] mine error:", e);
      res.status(500).json({ error: "Couldn't load your teams" });
    }
  });

  app.post("/api/teams/:teamId/leave", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const left = await leaveTeam(req.params.teamId, req.user!.userId);
      if (!left) return res.status(404).json({ success: false, error: "You're not on that team" });
      res.json({ success: true });
    } catch (e: any) {
      console.error("[Teams] leave error:", e);
      res.status(500).json({ success: false, error: "Couldn't leave the team. Please try again." });
    }
  });

  // ── Coach console ──
  app.get("/api/coach/teams", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { rows } = await pool.query(
        `SELECT t.*,
                (SELECT COUNT(*)::int FROM team_members p WHERE p.team_id = t.id AND p.role = 'player'
                    AND p.left_at IS NULL AND p.consented_at IS NOT NULL) AS players
           FROM team_members tm JOIN teams t ON t.id = tm.team_id
          WHERE tm.user_id = $1 AND tm.role = 'coach' AND tm.left_at IS NULL ORDER BY t.name`, [req.user!.userId]);
      res.json(rows.map((t: any) => ({
        ...publicTeam(t), groups: t.groups ?? [], players: t.players,
        inviteCode: t.invite_code, coachInviteCode: t.coach_invite_code,
      })));
    } catch (e: any) {
      console.error("[Coach] teams error:", e);
      res.status(500).json({ error: "Couldn't load your teams" });
    }
  });

  app.get("/api/coach/teams/:teamId/squad", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const team = await loadCoachedTeam(req, res);
      if (!team) return;
      res.json({ team: { ...publicTeam(team), groups: team.groups ?? [] }, players: await getSquad(team) });
    } catch (e: any) {
      console.error("[Coach] squad error:", e);
      res.status(500).json({ error: "Couldn't load the squad" });
    }
  });

  app.get("/api/coach/teams/:teamId/players/:userId", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const team = await loadCoachedTeam(req, res);
      if (!team) return;
      if (!(await coachCanSeePlayer(req.user!.userId, req.params.userId, team.id))) {
        return res.status(404).json({ error: "Player not found" });
      }
      res.json({ team: { ...publicTeam(team), groups: team.groups ?? [] }, player: await getPlayer(team, req.params.userId) });
    } catch (e: any) {
      console.error("[Coach] player error:", e);
      res.status(500).json({ error: "Couldn't load that player" });
    }
  });

  app.patch("/api/coach/teams/:teamId/players/:userId", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const team = await loadCoachedTeam(req, res);
      if (!team) return;
      const group = typeof req.body?.group === "string" && req.body.group.trim() ? req.body.group.trim().slice(0, 40) : null;
      const { rowCount } = await pool.query(
        `UPDATE team_members SET group_name = $3 WHERE team_id = $1 AND user_id = $2 AND role = 'player' AND left_at IS NULL`,
        [team.id, req.params.userId, group]);
      if (!rowCount) return res.status(404).json({ error: "Player not found" });
      res.json({ success: true, group });
    } catch (e: any) {
      console.error("[Coach] set group error:", e);
      res.status(500).json({ error: "Couldn't save the group" });
    }
  });

  app.put("/api/coach/teams/:teamId/groups", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const team = await loadCoachedTeam(req, res);
      if (!team) return;
      const raw: unknown[] = Array.isArray(req.body?.groups) ? req.body.groups : [];
      const groups = Array.from(new Set(raw.filter((g): g is string => typeof g === "string")
        .map((g) => g.trim().slice(0, 40)).filter(Boolean))).slice(0, 20);
      await pool.query(`UPDATE teams SET groups = $2 WHERE id = $1`, [team.id, groups]);
      // A player in a group that no longer exists goes back to "no group".
      await pool.query(
        `UPDATE team_members SET group_name = NULL WHERE team_id = $1 AND group_name IS NOT NULL AND NOT (group_name = ANY($2))`,
        [team.id, groups]);
      res.json({ success: true, groups });
    } catch (e: any) {
      console.error("[Coach] set groups error:", e);
      res.status(500).json({ error: "Couldn't save the groups" });
    }
  });

  // ── Admin: create a team ──
  app.post("/api/admin/teams", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const [me] = await db.select({ isAdmin: users.isAdmin }).from(users).where(eq(users.id, req.user!.userId)).limit(1);
      if (!me?.isAdmin) return res.status(403).json({ error: "Admin access required" });
      const name = typeof req.body?.name === "string" ? req.body.name.trim().slice(0, 80) : "";
      if (!name) return res.status(400).json({ error: "name is required" });
      const sponsorTier = req.body?.sponsorTier === undefined ? "standard" : req.body.sponsorTier || null;
      const sponsorUntil = req.body?.sponsorUntil ? new Date(req.body.sponsorUntil) : null;
      if (sponsorUntil && isNaN(sponsorUntil.getTime())) return res.status(400).json({ error: "sponsorUntil is not a date" });
      const timezone = typeof req.body?.timezone === "string" ? req.body.timezone : "Pacific/Auckland";
      const groups = Array.isArray(req.body?.groups) ? req.body.groups.filter((g: any) => typeof g === "string") : [];
      const { rows } = await pool.query(
        `INSERT INTO teams (name, invite_code, coach_invite_code, sponsor_tier, sponsor_until, timezone, groups, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
        [name, newInviteCode(), newInviteCode(), sponsorTier, sponsorUntil, timezone, groups, req.user!.userId]);
      const team = rows[0];
      const added: string[] = [];
      for (const email of Array.isArray(req.body?.coachEmails) ? req.body.coachEmails : []) {
        const u = (await pool.query(`SELECT id FROM users WHERE lower(email) = lower($1)`, [String(email).trim()])).rows[0];
        if (!u) continue;
        await pool.query(
          `INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, 'coach')
           ON CONFLICT (team_id, user_id) DO UPDATE SET role = 'coach', left_at = NULL`, [team.id, u.id]);
        added.push(String(email));
      }
      res.status(201).json({ team: { ...publicTeam(team), inviteCode: team.invite_code, coachInviteCode: team.coach_invite_code },
        coachesAdded: added });
    } catch (e: any) {
      console.error("[Admin] create team error:", e);
      res.status(500).json({ error: "Couldn't create the team" });
    }
  });
}
