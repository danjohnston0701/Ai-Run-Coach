/**
 * Badges API (server/badges.ts holds the catalog and engine).
 *
 *   GET  /api/badges               trophy cabinet: every badge with progress and rarity
 *   GET  /api/runs/:runId/badges   Run Summary: badges this run earned, PBs, what's next
 *   POST /api/badges/seen          { badgeIds?: string[] } clears the "new" flag (all if omitted)
 */

import type { Express, Response } from "express";
import { authMiddleware, type AuthenticatedRequest } from "./auth";
import { pool } from "./db";
import achievementsService from "./achievements-service";
import {
  syncBadges, badgeRarity, buildBadgeViews, nextUp, markBadgesSeen,
  CATEGORY_LABELS, TIER_POINTS, type BadgeView,
} from "./badges";

function summaryOf(views: BadgeView[]) {
  const earned = views.filter(v => v.earned);
  return {
    earned: earned.length,
    total: views.length,
    points: earned.reduce((a, v) => a + v.points, 0),
    maxPoints: views.reduce((a, v) => a + v.points, 0),
    newCount: earned.filter(v => v.isNew).length,
  };
}

export function registerBadgeRoutes(app: Express): void {
  app.get("/api/badges", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ error: "Unauthorized" });
    try {
      const [{ earned, state }, rarity] = await Promise.all([syncBadges(userId), badgeRarity()]);
      const views = buildBadgeViews(earned, state, rarity);
      const recent = views.filter(v => v.earned)
        .sort((a, b) => (b.earnedAt ?? "").localeCompare(a.earnedAt ?? ""))
        .slice(0, 6);
      res.json({
        summary: summaryOf(views),
        categories: Object.entries(CATEGORY_LABELS).map(([id, label]) => ({ id, label })),
        tierPoints: TIER_POINTS,
        badges: views,
        recent,
        nextUp: nextUp(views, 3),
      });
    } catch (e: any) {
      console.error("[Badges] cabinet failed:", e?.message ?? e);
      res.status(500).json({ error: "Couldn't load badges" });
    }
  });

  app.get("/api/runs/:runId/badges", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ error: "Unauthorized" });
    const runId = req.params.runId;
    try {
      const own = await pool.query(
        `SELECT id, distance, avg_pace, km_splits FROM runs WHERE id = $1 AND user_id = $2`,
        [runId, userId],
      );
      if (own.rows.length === 0) return res.status(404).json({ error: "Run not found" });
      const run = own.rows[0];

      const [{ earned, state }, rarity] = await Promise.all([syncBadges(userId), badgeRarity()]);
      const views = buildBadgeViews(earned, state, rarity);
      const onRun = views.filter(v => v.earned && v.runId === runId)
        .sort((a, b) => b.points - a.points);

      let personalBests: any[] = [];
      try {
        personalBests = await achievementsService.calculateRunAchievements(
          userId, runId, Number(run.distance) || 0, run.avg_pace, run.km_splits,
        );
      } catch (e: any) {
        console.warn("[Badges] PB check failed:", e?.message ?? e);
      }

      res.json({
        runId,
        earnedOnRun: onRun,
        personalBests,
        nextUp: nextUp(views, 3),
        summary: summaryOf(views),
      });
    } catch (e: any) {
      console.error("[Badges] run badges failed:", e?.message ?? e);
      res.status(500).json({ error: "Couldn't load badges" });
    }
  });

  app.post("/api/badges/seen", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ error: "Unauthorized" });
    try {
      const ids = Array.isArray(req.body?.badgeIds)
        ? req.body.badgeIds.filter((x: any) => typeof x === "string").slice(0, 200)
        : null;
      const updated = await markBadgesSeen(userId, ids);
      res.json({ success: true, updated });
    } catch (e: any) {
      console.error("[Badges] seen failed:", e?.message ?? e);
      res.status(500).json({ error: "Couldn't update badges" });
    }
  });
}
