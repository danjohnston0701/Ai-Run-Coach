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

/** What the share images show of badges and awards (Badges & Awards template, Badges sticker). */
export interface ShareBadge { name: string; description: string; tier: string; icon: string; points: number; rarityPercent: number }
export interface ShareBadgesData {
  earnedOnRun: ShareBadge[];
  personalBests: Array<{ title: string; improvementPercent?: number }>;
  cabinet: { earned: number; total: number; points: number; top: ShareBadge[] };
}

const TIER_RANK: Record<string, number> = { legendary: 5, platinum: 4, gold: 3, silver: 2, bronze: 1 };
const toShare = (v: BadgeView): ShareBadge => ({
  name: v.name, description: v.description, tier: v.tier, icon: v.icon, points: v.points, rarityPercent: v.rarityPercent,
});

/**
 * Same data as GET /api/runs/:runId/badges, shaped for the share image. Null when the
 * run isn't the user's or loading fails (the image then shows the run without badges).
 */
export async function loadShareBadges(userId: string, runId: string): Promise<ShareBadgesData | null> {
  try {
    const own = await pool.query(
      `SELECT id, distance, avg_pace, km_splits FROM runs WHERE id = $1 AND user_id = $2`, [runId, userId],
    );
    if (own.rows.length === 0) return null;
    const run = own.rows[0];
    const [{ earned, state }, rarity] = await Promise.all([syncBadges(userId), badgeRarity()]);
    const views = buildBadgeViews(earned, state, rarity);
    const earnedViews = views.filter(v => v.earned);
    const onRun = earnedViews.filter(v => v.runId === runId).sort((a, b) => b.points - a.points || a.rarityPercent - b.rarityPercent);
    let personalBests: any[] = [];
    try {
      personalBests = await achievementsService.calculateRunAchievements(
        userId, runId, Number(run.distance) || 0, run.avg_pace, run.km_splits,
      );
    } catch { /* PBs are optional on the image */ }
    const top = [...earnedViews].sort((a, b) =>
      (TIER_RANK[b.tier] ?? 0) - (TIER_RANK[a.tier] ?? 0) || a.rarityPercent - b.rarityPercent);
    return {
      earnedOnRun: onRun.map(toShare),
      personalBests: personalBests.map((p: any) => ({ title: String(p.title), improvementPercent: typeof p.improvementPercent === "number" ? p.improvementPercent : undefined })),
      cabinet: {
        earned: earnedViews.length,
        total: views.length,
        points: earnedViews.reduce((a, v) => a + v.points, 0),
        top: top.slice(0, 9).map(toShare),
      },
    };
  } catch (e: any) {
    console.warn("[Badges] share badges failed:", e?.message ?? e);
    return null;
  }
}

/** The trophy cabinet for the badge showcase share cards (share-badge-showcase.ts). */
export async function loadBadgeShowcase(userId: string, timezone?: string) {
  const [{ earned, state }, rarity] = await Promise.all([syncBadges(userId), badgeRarity()]);
  const views = buildBadgeViews(earned, state, rarity);
  return {
    total: views.length,
    timezone,
    earned: views.filter(v => v.earned).map(v => ({
      name: v.name, tier: v.tier, icon: v.icon, points: v.points, rarityPercent: v.rarityPercent, earnedAt: v.earnedAt,
    })),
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
        // Mostly walks: their Walking collection comes first.
        categories: Object.entries(CATEGORY_LABELS).map(([id, label]) => ({ id, label }))
          .sort((a, b) => state.walks * 2 > state.activities ? Number(b.id === "walking") - Number(a.id === "walking") : 0),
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
