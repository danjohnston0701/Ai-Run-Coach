/**
 * Year in Review outside the Run Summary (2026-12-18, Daniel): My Data → "Your year" shows the
 * runner's year and opens the share editor on the four year cards with no run attached.
 *
 *   GET /api/year-in-review?year=YYYY   { year, years, review, templates }
 *     year     the year asked for, else the year the cards are for (Dec → this year, Jan → last
 *              year), else this year so far. My Data offers it all year, unlike the Run Summary's
 *              share editor, which lists the cards only in December and January.
 *     years    every year the runner has activities in, newest first (for the year switcher)
 *     review   YearInReview (server/year-in-review.ts)
 *     templates the year share templates, named for that year
 *
 * Share images without a run: POST /api/share/preview and /api/share/generate accept
 * { templateId: <year template>, year } with no runId (routes.ts), and GET /api/share/templates?year=
 * lists only the year templates and no stickers (run stickers have nothing to show without a run).
 */

import type { Express, Response } from "express";
import { authMiddleware, type AuthenticatedRequest } from "./auth";
import { pool } from "./db";
import { loadYearInReview, yearInReviewYear } from "./year-in-review";
import { yearTemplates } from "./share-image-service";

/** The runner's time zone, the same one the share endpoints use for year cards. */
export async function yearReviewTimezone(userId: string): Promise<string> {
  const { rows } = await pool.query(
    `SELECT u.timezone AS tz, np.coaching_plan_reminder_timezone AS ntz
       FROM users u LEFT JOIN notification_preferences np ON np.user_id = u.id
      WHERE u.id = $1 LIMIT 1`,
    [userId],
  ).catch(() => ({ rows: [] as any[] }));
  return rows[0]?.tz || rows[0]?.ntz || "UTC";
}

function localYear(timezone: string, now = new Date()): number {
  try { return +now.toLocaleDateString("en-CA", { timeZone: timezone }).slice(0, 4); } catch { return now.getUTCFullYear(); }
}

/** A year the runner may ask for: 2005 (Strava archive imports go back that far) up to this year. */
export function parseReviewYear(raw: unknown, timezone: string): number | null {
  const y = Number(raw);
  if (!Number.isInteger(y) || y < 2005 || y > localYear(timezone)) return null;
  return y;
}

export function registerYearInReviewRoutes(app: Express): void {
  app.get("/api/year-in-review", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.userId;
      const timezone = await yearReviewTimezone(userId);
      let year: number;
      if (req.query.year != null) {
        const y = parseReviewYear(req.query.year, timezone);
        if (y == null) return res.status(400).json({ error: "Invalid year" });
        year = y;
      } else {
        year = yearInReviewYear(new Date(), timezone) ?? localYear(timezone);
      }

      const { rows } = await pool.query(
        `SELECT DISTINCT CASE WHEN run_date ~ '^[0-9]{4}-' THEN substring(run_date, 1, 4)::int
                              ELSE EXTRACT(YEAR FROM COALESCE(completed_at, created_at))::int END AS y
           FROM runs WHERE user_id = $1`,
        [userId],
      );
      const thisYear = localYear(timezone);
      const years = rows.map((r: any) => Number(r.y)).filter((y: number) => y >= 2005 && y <= thisYear);
      if (!years.includes(year)) years.push(year);
      years.sort((a: number, b: number) => b - a);

      const review = await loadYearInReview(userId, year, timezone);
      res.json({ year, years, review, templates: yearTemplates(year) });
    } catch (error: any) {
      console.error("[YearInReview] error:", error);
      res.status(500).json({ error: "Failed to load your year" });
    }
  });
}
