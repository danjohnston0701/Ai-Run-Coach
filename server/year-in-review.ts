// Year in Review (2026-12-17, Daniel): a runner's calendar year as share cards. The cards are
// share templates (share-image-service.ts, category "year"), so they appear in both apps' share
// editor without a release; they're listed from 1 December to 31 January (`yearInReviewYear`).
// Runs are cleaned the same way as for badges (`normaliseRun`: under 200 m / 60 s or paced
// outside 2:30–30:00/km don't count), and dates are the run's own local date (run_date).
import { pool } from "./db";
import { badgeCatalog, normaliseRun, TIER_POINTS, type BadgeRun } from "./badges";

export interface YearBest { label: string; seconds: number; date: string }
export interface YearBadge { name: string; tier: string; icon: string; points: number; date: string }

export interface YearInReview {
  year: number;
  /** True while the year isn't over (cards say "so far"). */
  inProgress: boolean;
  activities: number;
  runs: number;
  walks: number;
  km: number;
  seconds: number;
  climbM: number;
  /** km per calendar month, Jan..Dec. */
  monthKm: number[];
  /** Activities per weekday, Mon..Sun. */
  weekdayCount: number[];
  /** Morning / midday / afternoon / evening / night counts (by start hour, when known). */
  timeOfDay: { label: string; count: number }[];
  /** Mon–Sun weeks with at least one activity, and how many weeks the year has had so far. */
  activeWeeks: number;
  weeksSoFar: number;
  /** Which weeks (index 0 = the week holding 1 January) had an activity. */
  weekActive: boolean[];
  bestWeekStreak: number;
  bestWeekKm: number;
  longest: { km: number; date: string; name: string | null } | null;
  biggestClimb: { m: number; date: string; name: string | null } | null;
  /** Fastest time at 5K / 10K / half / marathon this year (time at the distance). */
  bests: YearBest[];
  planSessions: number;
  favouriteRoute: { name: string; count: number } | null;
  badges: YearBadge[];
  badgePoints: number;
  firstDate: string | null;
}

const MONTHS = 12;
const BEST_DISTANCES: Array<[string, number]> = [["5K", 5], ["10K", 10], ["Half marathon", 21.0975], ["Marathon", 42.195]];

/** The year the cards are for: December → this year, January → last year, else null (not listed). */
export function yearInReviewYear(now = new Date(), timezone?: string | null): number | null {
  const local = localParts(now, timezone);
  if (local.month === 12) return local.year;
  if (local.month === 1) return local.year - 1;
  return null;
}

function localParts(d: Date, timezone?: string | null): { year: number; month: number; ymd: string } {
  let ymd: string;
  try { ymd = d.toLocaleDateString("en-CA", { timeZone: timezone || "UTC" }); } catch { ymd = d.toISOString().slice(0, 10); }
  return { year: +ymd.slice(0, 4), month: +ymd.slice(5, 7), ymd };
}

const dayNumber = (ymd: string) => Math.floor(Date.parse(ymd + "T00:00:00Z") / 86400000);
/** Days since Monday 1970-01-05 → Monday-based week number. */
const weekNumber = (ymd: string) => Math.floor((dayNumber(ymd) - 4) / 7);

// The share editor re-renders on every change; a year takes a few seconds to gather.
const cache = new Map<string, { at: number; data: YearInReview }>();
const CACHE_MS = 10 * 60 * 1000;

export async function loadYearInReview(userId: string, year: number, timezone?: string | null, now = new Date()): Promise<YearInReview> {
  const key = `${userId}:${year}:${timezone ?? ""}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;
  const data = await computeYearInReview(userId, year, timezone, now);
  if (cache.size > 500) cache.clear();
  cache.set(key, { at: Date.now(), data });
  return data;
}

async function computeYearInReview(userId: string, year: number, timezone?: string | null, now = new Date()): Promise<YearInReview> {
  // Pad the query a day each side; the run's own local date decides.
  const { rows } = await pool.query(
    `SELECT id, name, distance, duration, completed_at, created_at, run_date, run_time,
            elevation_gain, activity_type, session_type, workout_type, recording_source, session_phases,
            weather_data, linked_workout_id, ai_coach_enabled, group_run_id, was_target_achieved,
            known_route_id, km_splits
       FROM runs
      WHERE user_id = $1
        AND COALESCE(completed_at, created_at) >= $2::timestamp - interval '1 day'
        AND COALESCE(completed_at, created_at) <  $3::timestamp + interval '1 day'`,
    [userId, `${year}-01-01`, `${year + 1}-01-01`],
  );

  const named = new Map<string, string | null>(rows.map((r: any) => [r.id, r.name ?? null]));
  const runs: BadgeRun[] = [];
  for (const r of rows) {
    const n = normaliseRun(r);
    if (n && n.date.startsWith(String(year))) runs.push(n);
  }
  runs.sort((a, b) => a.date.localeCompare(b.date) || a.at.getTime() - b.at.getTime());

  const today = localParts(now, timezone).ymd;
  const inProgress = today < `${year + 1}-01-01`;
  const yearEnd = inProgress ? today : `${year}-12-31`;
  const firstWeek = weekNumber(`${year}-01-01`);
  const weeksSoFar = weekNumber(yearEnd) - firstWeek + 1;

  const monthKm = new Array(MONTHS).fill(0);
  const weekdayCount = new Array(7).fill(0);
  const tod = [
    { label: "Morning", from: 5, to: 11, count: 0 },
    { label: "Midday", from: 11, to: 14, count: 0 },
    { label: "Afternoon", from: 14, to: 18, count: 0 },
    { label: "Evening", from: 18, to: 22, count: 0 },
    { label: "Night", from: 22, to: 29, count: 0 },
  ];
  const weekKm = new Map<number, number>();
  const routeCount = new Map<string, number>();
  let km = 0, seconds = 0, climbM = 0, walks = 0, planSessions = 0;
  let longest: YearInReview["longest"] = null, biggestClimb: YearInReview["biggestClimb"] = null;
  const best = new Map<string, YearBest>();

  for (const r of runs) {
    km += r.km; seconds += r.sec;
    // A single run's climb over half its distance is bad altimeter data (server/utils/watch-elevation.ts).
    const climb = r.climbM <= r.km * 500 ? r.climbM : 0;
    climbM += climb;
    if (r.walk) walks++;
    if (r.plan) planSessions++;
    monthKm[+r.date.slice(5, 7) - 1] += r.km;
    weekdayCount[(new Date(r.date + "T00:00:00Z").getUTCDay() + 6) % 7]++;
    if (r.hour != null) { const h = r.hour < 5 ? r.hour + 24 : r.hour; const slot = tod.find(t => h >= t.from && h < t.to); if (slot) slot.count++; }
    const wk = weekNumber(r.date) - firstWeek;
    weekKm.set(wk, (weekKm.get(wk) ?? 0) + r.km);
    if (r.routeId) routeCount.set(r.routeId, (routeCount.get(r.routeId) ?? 0) + 1);
    if (!longest || r.km > longest.km) longest = { km: r.km, date: r.date, name: named.get(r.id) ?? null };
    if (climb > 0 && (!biggestClimb || climb > biggestClimb.m)) biggestClimb = { m: climb, date: r.date, name: named.get(r.id) ?? null };
    // Time at the distance, from a run 1% short to 8% over it (as speed badges do); never walks.
    if (!r.walk) for (const [label, d] of BEST_DISTANCES) {
      if (r.km < d * 0.99 || r.km > d * 1.08) continue;
      const t = r.sec * (d / r.km);
      const cur = best.get(label);
      if (!cur || t < cur.seconds) best.set(label, { label, seconds: t, date: r.date });
    }
  }

  const weekActive = Array.from({ length: Math.max(weeksSoFar, 0) }, (_, i) => weekKm.has(i));
  let bestWeekStreak = 0, streak = 0;
  for (const a of weekActive) { streak = a ? streak + 1 : 0; bestWeekStreak = Math.max(bestWeekStreak, streak); }

  let favouriteRoute: YearInReview["favouriteRoute"] = null;
  const topRoute = [...routeCount.entries()].sort((a, b) => b[1] - a[1])[0];
  if (topRoute && topRoute[1] >= 3) {
    const { rows: rr } = await pool.query(`SELECT name FROM known_routes WHERE id = $1`, [topRoute[0]]);
    if (rr[0]?.name) favouriteRoute = { name: rr[0].name, count: topRoute[1] };
  }

  // Badges earned this year (dated by the run that earned them).
  const catalog = new Map(badgeCatalog().map(b => [b.id, b]));
  const { rows: br } = await pool.query(
    `SELECT badge_id, earned_at FROM user_badges WHERE user_id = $1 AND earned_at >= $2::timestamp - interval '1 day' AND earned_at < $3::timestamp + interval '1 day' ORDER BY earned_at`,
    [userId, `${year}-01-01`, `${year + 1}-01-01`],
  );
  const badges: YearBadge[] = [];
  for (const b of br) {
    const def = catalog.get(b.badge_id);
    const date = localParts(new Date(b.earned_at), timezone).ymd;
    if (!def || !date.startsWith(String(year))) continue;
    badges.push({ name: def.name, tier: def.tier, icon: def.icon, points: TIER_POINTS[def.tier], date });
  }

  return {
    year, inProgress,
    activities: runs.length, runs: runs.length - walks, walks,
    km, seconds, climbM, monthKm, weekdayCount,
    timeOfDay: tod.map(({ label, count }) => ({ label, count })),
    activeWeeks: weekActive.filter(Boolean).length, weeksSoFar: Math.max(weeksSoFar, 0), weekActive,
    bestWeekStreak, bestWeekKm: Math.max(0, ...weekKm.values()),
    longest, biggestClimb,
    bests: BEST_DISTANCES.map(([l]) => best.get(l)).filter((b): b is YearBest => !!b),
    planSessions, favouriteRoute,
    badges, badgePoints: badges.reduce((s, b) => s + b.points, 0),
    firstDate: runs[0]?.date ?? null,
  };
}
