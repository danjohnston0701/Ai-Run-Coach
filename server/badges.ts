/**
 * Badges (2026-12-15).
 *
 * One catalog, worked out on the server for every platform. The engine replays a runner's
 * runs in date order, so each badge is pinned to the run that earned it and dated by that
 * run (history earns badges too). Results live in `user_badges` (auto-migrated):
 * one row per runner and badge, never removed (deleting the run keeps the badge).
 *
 * Sync is lazy: every read (`GET /api/badges`, `GET /api/runs/:id/badges`) first awards
 * anything new, so watch saves, imports and phone uploads are all covered without a hook
 * on each save path. A startup sweep backfills everyone so rarity figures are real.
 *
 * Calibrated on production (472 runs, 59 runners, 2026-12-15): the median runner has 2 runs,
 * so the first tiers are reachable in a first week. No day-streak badges: the plans never
 * schedule three running days in a row, and the badges shouldn't reward it either.
 *
 * The icon names are keys the apps map to their own icons (Android `BadgeIcons`,
 * iOS SF Symbols); keep them in step when adding one.
 */

import { pool } from "./db";

export type BadgeTier = "bronze" | "silver" | "gold" | "platinum" | "legendary";
export type BadgeCategory =
  | "firsts" | "distance" | "consistency" | "speed" | "endurance"
  | "climbing" | "training" | "time" | "weather" | "explorer" | "special" | "walking" | "sessions";

export const CATEGORY_LABELS: Record<BadgeCategory, string> = {
  firsts: "Firsts",
  distance: "Distance",
  consistency: "Consistency",
  speed: "Speed",
  endurance: "Endurance",
  climbing: "Climbing",
  training: "Training",
  time: "Time of Day",
  weather: "All Weather",
  explorer: "Explorer",
  special: "Special Days",
  walking: "Walking",
  sessions: "Session Types",
};

export const TIER_POINTS: Record<BadgeTier, number> = {
  bronze: 10, silver: 25, gold: 50, platinum: 100, legendary: 250,
};

// ── Normalised run ────────────────────────────────────────────────────────────

export interface BadgeRun {
  id: string;
  at: Date;              // when it was run (completed_at, else created_at)
  date: string;          // local yyyy-mm-dd (run_date)
  hour: number | null;   // local start hour (run_time)
  km: number;
  sec: number;
  climbM: number;
  walk: boolean;
  tempC: number | null;
  windKmh: number | null;
  rain: boolean;
  plan: boolean;
  reps: boolean;
  /** Session type as a SESSION_KINDS key ("intervals", "tempo", …), or null for a free run/walk. */
  kind: string | null;
  coached: boolean;
  watch: boolean;
  group: boolean;
  targetHit: boolean;
  routeId: string | null;
  splitsSec: number[];   // whole-km split times in seconds
}

// ── Accumulated state while replaying ─────────────────────────────────────────

interface State {
  activities: number;
  walks: number;
  totalKm: number;
  walkKm: number;
  totalClimb: number;
  bestKm: number;
  bestSec: number;
  bestClimb: number;
  best5k: number | null;
  best10k: number | null;
  bestHalf: number | null;
  bestMarathon: number | null;
  weekStreak: number;
  bestWeekStreak: number;
  lastWeek: number | null;      // Monday as days since epoch
  weekRuns: Map<number, number>;
  maxWeekRuns: number;
  monthRuns: Map<string, number>;
  maxMonthRuns: number;
  early: number;
  night: number;
  rain: number;
  cold: number;
  hot: number;
  windy: number;
  plan: number;
  reps: number;
  coached: number;
  watch: number;
  group: number;
  targets: number;
  negSplits: number;
  bestCv: number | null;        // lowest km-split variation (%), 5+ whole km
  routes: Map<string, number>;
  weekendWeeks: Map<number, number>; // bit 1 = Saturday, bit 2 = Sunday
  weekendDoubles: number;
  christmas: number;
  newYear: number;
  /** Special days got out on (ids of SPECIAL_DAYS, plus "birthday"). */
  days: Set<string>;
  bestWalkKm: number;
  bestWalkSec: number;
  bestWalkClimb: number;
  /** Fastest walk pace (s/km) over 3 km+ and over 5 km+. */
  bestWalkPace3k: number | null;
  bestWalkPace5k: number | null;
  /** Sessions done of each SESSION_KINDS type. */
  kinds: Map<string, number>;
}

function emptyState(): State {
  return {
    activities: 0, walks: 0, totalKm: 0, walkKm: 0, totalClimb: 0,
    bestKm: 0, bestSec: 0, bestClimb: 0,
    best5k: null, best10k: null, bestHalf: null, bestMarathon: null,
    weekStreak: 0, bestWeekStreak: 0, lastWeek: null,
    weekRuns: new Map(), maxWeekRuns: 0, monthRuns: new Map(), maxMonthRuns: 0,
    early: 0, night: 0, rain: 0, cold: 0, hot: 0, windy: 0,
    plan: 0, reps: 0, coached: 0, watch: 0, group: 0, targets: 0,
    negSplits: 0, bestCv: null, routes: new Map(),
    weekendWeeks: new Map(), weekendDoubles: 0, christmas: 0, newYear: 0,
    days: new Set(), bestWalkKm: 0, bestWalkSec: 0, bestWalkClimb: 0, bestWalkPace3k: null, bestWalkPace5k: null,
    kinds: new Map(),
  };
}

// ── Catalog ───────────────────────────────────────────────────────────────────

export interface BadgeDef {
  id: string;
  name: string;
  description: string;
  category: BadgeCategory;
  tier: BadgeTier;
  icon: string;
  /** Current value for progress; earned when it reaches `target` (or drops to it, for `lower`). */
  value: (s: State) => number | null;
  target: number;
  lower?: boolean;
  /** How progress reads: "km", "runs", "weeks", "m", "min", "time". */
  unit: string;
  /** Hidden until earned (surprise badges). */
  secret?: boolean;
}

// ── Session types (2026-12-19, Daniel) ───────────────────────────────────────
// The setup screen's session types and plan workout types, as runs.workout_type stores them.

const SESSION_KIND_OF: Record<string, string> = {
  intervals: "intervals", interval: "intervals", speed: "intervals", track: "intervals",
  hill_repeats: "hills", hills: "hills", hill: "hills",
  fartlek: "fartlek",
  tempo: "tempo", threshold: "tempo", tempo_run: "tempo",
  long_run: "long", long: "long",
  easy: "easy", easy_run: "easy",
  recovery: "recovery", recovery_run: "recovery",
  walk_run: "walk_run",
  race: "race", walk_race: "race", park_run: "race", parkrun: "race", time_trial: "race",
};

function sessionKind(workout: string, hasWorkPhase: boolean): string | null {
  return SESSION_KIND_OF[workout] ?? (hasWorkPhase ? "intervals" : null);
}

/** [kind, icon, names for 1 / 10 / 25 sessions, what one is called]. */
const SESSION_KINDS: Array<[string, string, [string, string, string], string]> = [
  ["intervals", "repeat", ["Interval Initiate", "Interval Engine", "Interval Assassin"], "interval session"],
  ["hills", "mountain", ["Hill Starter", "Hill Crusher", "King of the Hill"], "hill repeat session"],
  ["fartlek", "wind", ["Speed Play", "Fartlek Fiend", "Fartlek Phenom"], "fartlek"],
  ["tempo", "flame", ["Tempo Taster", "Threshold Builder", "Tempo Titan"], "tempo run"],
  ["long", "route", ["Going Long", "Long Run Regular", "Distance Devotee"], "long run"],
  ["easy", "leaf", ["Easy Does It", "Aerobic Base", "Zone 2 Zen"], "easy run"],
  ["recovery", "heart", ["Recovery Run", "Smart Recovery", "Recovery Pro"], "recovery run"],
  ["walk_run", "walk", ["Walk-Run Starter", "Walk-Run Regular", "Walk-Run Champion"], "walk-run session"],
  ["race", "flag", ["Race Day", "Racer", "Seasoned Racer"], "race"],
];

function sessionTypeBadges(): BadgeDef[] {
  const out: BadgeDef[] = [];
  const tiers: Array<[number, BadgeTier]> = [[1, "bronze"], [10, "silver"], [25, "gold"]];
  for (const [kind, icon, names, noun] of SESSION_KINDS) {
    tiers.forEach(([target, tier], i) => out.push({
      id: `session_${kind}_${target}`, name: names[i],
      description: target === 1 ? `Complete ${/^[aeiou]/.test(noun) ? "an" : "a"} ${noun}` : `Complete ${target} ${noun === "fartlek" ? "fartleks" : noun.replace(/(run|session|race)$/, "$1s")}`,
      category: "sessions", tier, icon,
      value: (s: State) => s.kinds.get(kind) ?? 0, target, unit: "sessions",
    }));
  }
  out.push(
    { id: "session_variety_4", name: "Mixing It Up", description: "Do 4 different session types", category: "sessions", tier: "silver", icon: "compass", value: s => s.kinds.size, target: 4, unit: "types" },
    { id: "session_variety_7", name: "Complete Runner", description: "Do 7 different session types", category: "sessions", tier: "platinum", icon: "spark", value: s => s.kinds.size, target: 7, unit: "types" },
  );
  return out;
}

// ── Special days ──────────────────────────────────────────────────────────────

/** Easter Sunday (Gregorian), as "MM-DD". */
function easterSunday(year: number): string {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Global Running Day: the first Wednesday of June. */
function globalRunningDay(year: number): string {
  const dow = new Date(Date.UTC(year, 5, 1)).getUTCDay(); // 0 = Sunday
  return `06-${String(1 + ((3 - dow + 7) % 7)).padStart(2, "0")}`;
}

interface SpecialDay { id: string; name: string; description: string; tier: BadgeTier; icon: string; on: (md: string, year: number) => boolean }

/** Days on the runner's local calendar. Ids "christmas" and "new_year" predate the list and keep their ids. */
const SPECIAL_DAYS: SpecialDay[] = [
  { id: "new_year", name: "Fresh Start", description: "Get out on New Year's Day", tier: "gold", icon: "party", on: md => md === "01-01" },
  { id: "valentines", name: "Run for Love", description: "Get out on Valentine's Day (14 Feb)", tier: "bronze", icon: "heart", on: md => md === "02-14" },
  { id: "leap_day", name: "Leap Day Legend", description: "Get out on 29 February", tier: "legendary", icon: "leap", on: md => md === "02-29" },
  { id: "st_patricks", name: "Lucky Legs", description: "Get out on St Patrick's Day (17 Mar)", tier: "bronze", icon: "clover", on: md => md === "03-17" },
  { id: "easter", name: "Easter Sunday Hop", description: "Get out on Easter Sunday", tier: "gold", icon: "rabbit", on: (md, y) => md === easterSunday(y) },
  { id: "world_health", name: "World Health Day", description: "Get out on World Health Day (7 Apr)", tier: "bronze", icon: "heart", on: md => md === "04-07" },
  { id: "earth_day", name: "Earth Day Miles", description: "Get out on Earth Day (22 Apr)", tier: "bronze", icon: "leaf", on: md => md === "04-22" },
  { id: "global_running_day", name: "Global Running Day", description: "Get out on Global Running Day (first Wednesday of June)", tier: "silver", icon: "globe", on: (md, y) => md === globalRunningDay(y) },
  { id: "mental_health", name: "Mind Over Miles", description: "Get out on World Mental Health Day (10 Oct)", tier: "silver", icon: "brain", on: md => md === "10-10" },
  { id: "halloween", name: "Halloween Spook", description: "Get out on Halloween (31 Oct)", tier: "silver", icon: "mask", on: md => md === "10-31" },
  { id: "bonfire", name: "Bonfire Night Blaze", description: "Get out on Bonfire Night (5 Nov)", tier: "silver", icon: "flame", on: md => md === "11-05" },
  { id: "christmas_eve", name: "Christmas Eve Prep", description: "Get out on Christmas Eve", tier: "silver", icon: "tree", on: md => md === "12-24" },
  { id: "christmas", name: "Festive Miles", description: "Get out on Christmas Day", tier: "gold", icon: "gift", on: md => md === "12-25" },
  { id: "boxing_day", name: "Boxing Day Burn", description: "Get out on Boxing Day (26 Dec)", tier: "silver", icon: "gift", on: md => md === "12-26" },
  { id: "nye", name: "Last of the Year", description: "Get out on New Year's Eve", tier: "silver", icon: "party", on: md => md === "12-31" },
];

function specialDayBadges(): BadgeDef[] {
  const days: BadgeDef[] = SPECIAL_DAYS.map(d => ({
    id: d.id, name: d.name, description: d.description, category: "special" as const, tier: d.tier, icon: d.icon,
    value: (s: State) => s.days.has(d.id) ? 1 : 0, target: 1, unit: "runs",
  }));
  days.push({ id: "birthday", name: "Birthday Runner", description: "Get out on your birthday", category: "special", tier: "gold", icon: "cake", value: s => s.days.has("birthday") ? 1 : 0, target: 1, unit: "runs" });
  return days;
}

const BADGES: BadgeDef[] = [
  // Firsts
  { id: "first_run", name: "First Steps", description: "Record your first activity", category: "firsts", tier: "bronze", icon: "footprints", value: s => s.activities, target: 1, unit: "runs" },
  { id: "first_5k", name: "5K Finisher", description: "Cover 5 km in one go", category: "firsts", tier: "bronze", icon: "flag", value: s => s.bestKm, target: 5, unit: "km" },
  { id: "first_10k", name: "10K Finisher", description: "Cover 10 km in one go", category: "firsts", tier: "silver", icon: "flag", value: s => s.bestKm, target: 10, unit: "km" },
  { id: "first_half", name: "Half Marathoner", description: "Cover a half marathon (21.1 km) in one go", category: "firsts", tier: "gold", icon: "medal", value: s => s.bestKm, target: 21.0975, unit: "km" },
  { id: "first_marathon", name: "Marathoner", description: "Cover a full marathon (42.2 km) in one go", category: "firsts", tier: "legendary", icon: "crown", value: s => s.bestKm, target: 42.195, unit: "km" },
  { id: "first_coached", name: "Coached", description: "Finish a run with your AI coach on", category: "firsts", tier: "bronze", icon: "headset", value: s => s.coached, target: 1, unit: "runs" },
  { id: "first_plan", name: "On the Plan", description: "Complete your first training plan session", category: "firsts", tier: "bronze", icon: "calendar_check", value: s => s.plan, target: 1, unit: "sessions" },
  { id: "first_reps", name: "Rep Rookie", description: "Complete an interval, hill or fartlek session", category: "firsts", tier: "bronze", icon: "repeat", value: s => s.reps, target: 1, unit: "sessions" },
  { id: "first_watch", name: "Wrist Ready", description: "Record a run with your watch", category: "firsts", tier: "bronze", icon: "watch", value: s => s.watch, target: 1, unit: "runs" },
  { id: "first_group", name: "Better Together", description: "Join a group run", category: "firsts", tier: "silver", icon: "group", value: s => s.group, target: 1, unit: "runs" },
  { id: "first_walk", name: "Walk It Out", description: "Record your first walk", category: "firsts", tier: "bronze", icon: "walk", value: s => s.walks, target: 1, unit: "walks" },

  // Distance (lifetime)
  { id: "dist_10", name: "10 km Club", description: "Cover 10 km in total", category: "distance", tier: "bronze", icon: "road", value: s => s.totalKm, target: 10, unit: "km" },
  { id: "dist_50", name: "50 km Club", description: "Cover 50 km in total", category: "distance", tier: "bronze", icon: "road", value: s => s.totalKm, target: 50, unit: "km" },
  { id: "dist_100", name: "100 km Club", description: "Cover 100 km in total", category: "distance", tier: "silver", icon: "road", value: s => s.totalKm, target: 100, unit: "km" },
  { id: "dist_250", name: "250 km Club", description: "Cover 250 km in total", category: "distance", tier: "gold", icon: "road", value: s => s.totalKm, target: 250, unit: "km" },
  { id: "dist_500", name: "500 km Club", description: "Cover 500 km in total", category: "distance", tier: "platinum", icon: "road", value: s => s.totalKm, target: 500, unit: "km" },
  { id: "dist_1000", name: "Thousand Club", description: "Cover 1,000 km in total", category: "distance", tier: "legendary", icon: "globe", value: s => s.totalKm, target: 1000, unit: "km" },

  // Consistency
  { id: "runs_3", name: "Getting Going", description: "Record 3 activities", category: "consistency", tier: "bronze", icon: "spark", value: s => s.activities, target: 3, unit: "runs" },
  { id: "runs_10", name: "Ten Strong", description: "Record 10 activities", category: "consistency", tier: "bronze", icon: "spark", value: s => s.activities, target: 10, unit: "runs" },
  { id: "runs_25", name: "Quarter Century", description: "Record 25 activities", category: "consistency", tier: "silver", icon: "spark", value: s => s.activities, target: 25, unit: "runs" },
  { id: "runs_50", name: "Half Century", description: "Record 50 activities", category: "consistency", tier: "gold", icon: "spark", value: s => s.activities, target: 50, unit: "runs" },
  { id: "runs_100", name: "Centurion", description: "Record 100 activities", category: "consistency", tier: "platinum", icon: "shield", value: s => s.activities, target: 100, unit: "runs" },
  { id: "runs_250", name: "Relentless", description: "Record 250 activities", category: "consistency", tier: "legendary", icon: "shield", value: s => s.activities, target: 250, unit: "runs" },
  { id: "week_3", name: "Three in a Week", description: "Get out 3 times in one week (Mon–Sun)", category: "consistency", tier: "bronze", icon: "calendar", value: s => s.maxWeekRuns, target: 3, unit: "runs" },
  { id: "week_5", name: "Five-Day Week", description: "Get out 5 times in one week", category: "consistency", tier: "silver", icon: "calendar", value: s => s.maxWeekRuns, target: 5, unit: "runs" },
  { id: "month_12", name: "Monthly Dozen", description: "Get out 12 times in one calendar month", category: "consistency", tier: "gold", icon: "calendar", value: s => s.maxMonthRuns, target: 12, unit: "runs" },
  { id: "streak_2", name: "Back-to-Back Weeks", description: "Get out at least once a week for 2 weeks in a row", category: "consistency", tier: "bronze", icon: "flame", value: s => s.bestWeekStreak, target: 2, unit: "weeks" },
  { id: "streak_4", name: "Month of Momentum", description: "Get out every week for 4 weeks in a row", category: "consistency", tier: "silver", icon: "flame", value: s => s.bestWeekStreak, target: 4, unit: "weeks" },
  { id: "streak_8", name: "Habit Formed", description: "Get out every week for 8 weeks in a row", category: "consistency", tier: "gold", icon: "flame", value: s => s.bestWeekStreak, target: 8, unit: "weeks" },
  { id: "streak_12", name: "Quarter Year Strong", description: "Get out every week for 12 weeks in a row", category: "consistency", tier: "platinum", icon: "flame", value: s => s.bestWeekStreak, target: 12, unit: "weeks" },
  { id: "streak_26", name: "Unstoppable", description: "Get out every week for 26 weeks in a row", category: "consistency", tier: "legendary", icon: "flame", value: s => s.bestWeekStreak, target: 26, unit: "weeks" },

  // Speed (runs only, time at the distance)
  { id: "sub30_5k", name: "Sub-30 5K", description: "Run 5 km in under 30 minutes", category: "speed", tier: "bronze", icon: "bolt", value: s => s.best5k, target: 1800, lower: true, unit: "time" },
  { id: "sub25_5k", name: "Sub-25 5K", description: "Run 5 km in under 25 minutes", category: "speed", tier: "silver", icon: "bolt", value: s => s.best5k, target: 1500, lower: true, unit: "time" },
  { id: "sub20_5k", name: "Sub-20 5K", description: "Run 5 km in under 20 minutes", category: "speed", tier: "platinum", icon: "bolt", value: s => s.best5k, target: 1200, lower: true, unit: "time" },
  { id: "sub60_10k", name: "Sub-60 10K", description: "Run 10 km in under an hour", category: "speed", tier: "silver", icon: "stopwatch", value: s => s.best10k, target: 3600, lower: true, unit: "time" },
  { id: "sub50_10k", name: "Sub-50 10K", description: "Run 10 km in under 50 minutes", category: "speed", tier: "gold", icon: "stopwatch", value: s => s.best10k, target: 3000, lower: true, unit: "time" },
  { id: "sub45_10k", name: "Sub-45 10K", description: "Run 10 km in under 45 minutes", category: "speed", tier: "platinum", icon: "stopwatch", value: s => s.best10k, target: 2700, lower: true, unit: "time" },
  { id: "sub2_half", name: "Sub-2 Half", description: "Run a half marathon in under 2 hours", category: "speed", tier: "gold", icon: "medal", value: s => s.bestHalf, target: 7200, lower: true, unit: "time" },
  { id: "sub145_half", name: "Sub-1:45 Half", description: "Run a half marathon in under 1 hour 45", category: "speed", tier: "platinum", icon: "medal", value: s => s.bestHalf, target: 6300, lower: true, unit: "time" },
  { id: "sub4_marathon", name: "Sub-4 Marathon", description: "Run a marathon in under 4 hours", category: "speed", tier: "legendary", icon: "crown", value: s => s.bestMarathon, target: 14400, lower: true, unit: "time" },

  // Endurance (single activity)
  { id: "long_15", name: "Long Hauler", description: "Cover 15 km in one go", category: "endurance", tier: "silver", icon: "route", value: s => s.bestKm, target: 15, unit: "km" },
  { id: "long_20", name: "20K Finisher", description: "Cover 20 km in one go", category: "endurance", tier: "silver", icon: "route", value: s => s.bestKm, target: 20, unit: "km" },
  { id: "ultra", name: "Ultra Runner", description: "Go beyond the marathon: 43 km in one go", category: "endurance", tier: "legendary", icon: "infinity", value: s => s.bestKm, target: 43, unit: "km" },
  { id: "ultra_50", name: "50K Ultra", description: "Cover 50 km in one go", category: "endurance", tier: "legendary", icon: "infinity", value: s => s.bestKm, target: 50, unit: "km" },
  { id: "ultra_100", name: "100 km Legend", description: "Cover 100 km in one go", category: "endurance", tier: "legendary", icon: "gem", value: s => s.bestKm, target: 100, unit: "km" },
  { id: "time_60", name: "Hour of Power", description: "Keep going for 60 minutes", category: "endurance", tier: "bronze", icon: "timer", value: s => s.bestSec / 60, target: 60, unit: "min" },
  { id: "time_90", name: "Ninety Minutes", description: "Keep going for 90 minutes", category: "endurance", tier: "silver", icon: "timer", value: s => s.bestSec / 60, target: 90, unit: "min" },
  { id: "time_120", name: "Two-Hour Club", description: "Keep going for 2 hours", category: "endurance", tier: "gold", icon: "timer", value: s => s.bestSec / 60, target: 120, unit: "min" },

  // Climbing
  { id: "climb_100", name: "Hill Seeker", description: "Climb 100 m in one activity", category: "climbing", tier: "bronze", icon: "mountain", value: s => s.bestClimb, target: 100, unit: "m" },
  { id: "climb_250", name: "Mountain Goat", description: "Climb 250 m in one activity", category: "climbing", tier: "silver", icon: "mountain", value: s => s.bestClimb, target: 250, unit: "m" },
  { id: "climb_500", name: "Summit Hunter", description: "Climb 500 m in one activity", category: "climbing", tier: "gold", icon: "mountain", value: s => s.bestClimb, target: 500, unit: "m" },
  { id: "climb_1000", name: "Mountaineer", description: "Climb 1,000 m in one activity", category: "climbing", tier: "platinum", icon: "mountain_snow", value: s => s.bestClimb, target: 1000, unit: "m" },
  { id: "climb_1500", name: "Alpinist", description: "Climb 1,500 m in one activity", category: "climbing", tier: "legendary", icon: "mountain_snow", value: s => s.bestClimb, target: 1500, unit: "m" },
  { id: "climb_2000", name: "Sky Runner", description: "Climb 2,000 m in one activity", category: "climbing", tier: "legendary", icon: "summit", value: s => s.bestClimb, target: 2000, unit: "m" },
  { id: "climb_total_1000", name: "Kilometre Up", description: "Climb 1,000 m in total", category: "climbing", tier: "silver", icon: "trending_up", value: s => s.totalClimb, target: 1000, unit: "m" },
  { id: "climb_everest", name: "Everesting", description: "Climb the height of Everest (8,849 m) in total", category: "climbing", tier: "legendary", icon: "summit", value: s => s.totalClimb, target: 8849, unit: "m" },

  // Training
  { id: "plan_5", name: "Plan Committed", description: "Complete 5 training plan sessions", category: "training", tier: "bronze", icon: "calendar_check", value: s => s.plan, target: 5, unit: "sessions" },
  { id: "plan_10", name: "Plan Devotee", description: "Complete 10 training plan sessions", category: "training", tier: "silver", icon: "calendar_check", value: s => s.plan, target: 10, unit: "sessions" },
  { id: "plan_25", name: "Plan Disciple", description: "Complete 25 training plan sessions", category: "training", tier: "gold", icon: "calendar_check", value: s => s.plan, target: 25, unit: "sessions" },
  { id: "plan_50", name: "Plan Master", description: "Complete 50 training plan sessions", category: "training", tier: "platinum", icon: "calendar_check", value: s => s.plan, target: 50, unit: "sessions" },
  { id: "reps_5", name: "Rep Machine", description: "Complete 5 interval, hill or fartlek sessions", category: "training", tier: "silver", icon: "repeat", value: s => s.reps, target: 5, unit: "sessions" },
  { id: "coached_10", name: "Coach's Favourite", description: "Finish 10 runs with your AI coach on", category: "training", tier: "silver", icon: "headset", value: s => s.coached, target: 10, unit: "runs" },
  { id: "target_1", name: "Bullseye", description: "Hit the target you set for a run", category: "training", tier: "bronze", icon: "target", value: s => s.targets, target: 1, unit: "runs" },
  { id: "target_10", name: "Sharpshooter", description: "Hit your target on 10 runs", category: "training", tier: "silver", icon: "target", value: s => s.targets, target: 10, unit: "runs" },
  { id: "target_25", name: "Dead Eye", description: "Hit your target on 25 runs", category: "training", tier: "gold", icon: "target", value: s => s.targets, target: 25, unit: "runs" },
  { id: "neg_split", name: "Negative Splitter", description: "Run the second half faster than the first (4 km+)", category: "training", tier: "silver", icon: "trending_down", value: s => s.negSplits, target: 1, unit: "runs" },
  { id: "neg_split_5", name: "Strong Finisher", description: "Negative split 5 runs", category: "training", tier: "gold", icon: "trending_down", value: s => s.negSplits, target: 5, unit: "runs" },
  { id: "metronome", name: "Metronome", description: "Hold every km within ~2% of each other (5 km+)", category: "training", tier: "gold", icon: "metronome", value: s => s.bestCv, target: 2.0, lower: true, unit: "%" },

  // Time of day
  { id: "early_1", name: "Early Bird", description: "Start before 6 am", category: "time", tier: "bronze", icon: "sunrise", value: s => s.early, target: 1, unit: "runs" },
  { id: "early_10", name: "Dawn Patrol", description: "Start before 6 am 10 times", category: "time", tier: "silver", icon: "sunrise", value: s => s.early, target: 10, unit: "runs" },
  { id: "early_25", name: "Sunrise Society", description: "Start before 6 am 25 times", category: "time", tier: "gold", icon: "sunrise", value: s => s.early, target: 25, unit: "runs" },
  { id: "night_1", name: "Night Owl", description: "Start at 9 pm or later", category: "time", tier: "bronze", icon: "moon", value: s => s.night, target: 1, unit: "runs" },
  { id: "night_10", name: "After Dark", description: "Start at 9 pm or later 10 times", category: "time", tier: "silver", icon: "moon", value: s => s.night, target: 10, unit: "runs" },

  // Weather
  { id: "rain_1", name: "Rain Runner", description: "Head out in the rain", category: "weather", tier: "bronze", icon: "rain", value: s => s.rain, target: 1, unit: "runs" },
  { id: "rain_10", name: "Storm Chaser", description: "Head out in the rain 10 times", category: "weather", tier: "gold", icon: "storm", value: s => s.rain, target: 10, unit: "runs" },
  { id: "cold_1", name: "Frostbite", description: "Head out at 3 °C or colder", category: "weather", tier: "silver", icon: "snow", value: s => s.cold, target: 1, unit: "runs" },
  { id: "hot_1", name: "Heatwave", description: "Head out at 25 °C or hotter", category: "weather", tier: "silver", icon: "sun", value: s => s.hot, target: 1, unit: "runs" },
  { id: "wind_1", name: "Into the Wind", description: "Head out in winds of 30 km/h or more", category: "weather", tier: "silver", icon: "wind", value: s => s.windy, target: 1, unit: "runs" },

  // Explorer
  { id: "routes_3", name: "Explorer", description: "Run 3 different regular routes", category: "explorer", tier: "bronze", icon: "map", value: s => s.routes.size, target: 3, unit: "routes" },
  { id: "routes_10", name: "Pathfinder", description: "Run 10 different regular routes", category: "explorer", tier: "gold", icon: "compass", value: s => s.routes.size, target: 10, unit: "routes" },
  { id: "route_loyal", name: "Local Legend", description: "Run the same route 10 times", category: "explorer", tier: "silver", icon: "pin", value: s => maxOf(s.routes), target: 10, unit: "runs" },
  { id: "group_5", name: "Pack Runner", description: "Join 5 group runs", category: "explorer", tier: "gold", icon: "group", value: s => s.group, target: 5, unit: "runs" },

  // Special days (shown, so runners can plan for them; 2026-12-19, Daniel)
  ...specialDayBadges(),
  { id: "weekend_4", name: "Weekend Warrior", description: "Get out on both Saturday and Sunday, 4 weekends", category: "special", tier: "silver", icon: "weekend", value: s => s.weekendDoubles, target: 4, unit: "weekends" },

  ...sessionTypeBadges(),

  // Walking (2026-12-19, Daniel: walkers need their own collection). Walks only.
  { id: "walk_5k", name: "5K Walker", description: "Walk 5 km in one go", category: "walking", tier: "bronze", icon: "walk", value: s => s.bestWalkKm, target: 5, unit: "km" },
  { id: "walk_10k", name: "10K Walker", description: "Walk 10 km in one go", category: "walking", tier: "silver", icon: "walk", value: s => s.bestWalkKm, target: 10, unit: "km" },
  { id: "walk_half", name: "Half Marathon Walker", description: "Walk a half marathon (21.1 km) in one go", category: "walking", tier: "gold", icon: "medal", value: s => s.bestWalkKm, target: 21.0975, unit: "km" },
  { id: "walk_marathon", name: "Marathon Walker", description: "Walk a full marathon (42.2 km) in one go", category: "walking", tier: "legendary", icon: "crown", value: s => s.bestWalkKm, target: 42.195, unit: "km" },
  { id: "walk_hour", name: "Hour on Foot", description: "Walk for 60 minutes", category: "walking", tier: "bronze", icon: "timer", value: s => s.bestWalkSec / 60, target: 60, unit: "min" },
  { id: "walk_2h", name: "Day Hiker", description: "Walk for 2 hours", category: "walking", tier: "silver", icon: "timer", value: s => s.bestWalkSec / 60, target: 120, unit: "min" },
  { id: "walks_10", name: "Regular Walker", description: "Record 10 walks", category: "walking", tier: "bronze", icon: "footprints", value: s => s.walks, target: 10, unit: "walks" },
  { id: "walks_25", name: "Walking Habit", description: "Record 25 walks", category: "walking", tier: "silver", icon: "footprints", value: s => s.walks, target: 25, unit: "walks" },
  { id: "walks_50", name: "Fifty Walks", description: "Record 50 walks", category: "walking", tier: "gold", icon: "footprints", value: s => s.walks, target: 50, unit: "walks" },
  { id: "walks_100", name: "Hundred Walks", description: "Record 100 walks", category: "walking", tier: "platinum", icon: "shield", value: s => s.walks, target: 100, unit: "walks" },
  { id: "walk_50", name: "Wanderer", description: "Walk 50 km in total", category: "walking", tier: "silver", icon: "route", value: s => s.walkKm, target: 50, unit: "km" },
  { id: "walk_100km", name: "Rambler", description: "Walk 100 km in total", category: "walking", tier: "gold", icon: "route", value: s => s.walkKm, target: 100, unit: "km" },
  { id: "walk_250km", name: "Trailblazer", description: "Walk 250 km in total", category: "walking", tier: "platinum", icon: "map", value: s => s.walkKm, target: 250, unit: "km" },
  { id: "walk_500km", name: "Pilgrim", description: "Walk 500 km in total", category: "walking", tier: "legendary", icon: "globe", value: s => s.walkKm, target: 500, unit: "km" },
  { id: "power_walk", name: "Power Walker", description: "Walk 3 km+ at 10:00 /km or quicker", category: "walking", tier: "silver", icon: "bolt", value: s => s.bestWalkPace3k, target: 600, lower: true, unit: "pace" },
  { id: "race_walk", name: "Race Walker", description: "Walk 5 km+ at 8:30 /km or quicker", category: "walking", tier: "gold", icon: "stopwatch", value: s => s.bestWalkPace5k, target: 510, lower: true, unit: "pace" },
  { id: "hill_walk", name: "Hill Walker", description: "Climb 150 m on one walk", category: "walking", tier: "silver", icon: "mountain", value: s => s.bestWalkClimb, target: 150, unit: "m" },
];

export function badgeCatalog(): BadgeDef[] {
  return BADGES;
}

function maxOf(m: Map<string, number>): number {
  let best = 0;
  for (const v of m.values()) if (v > best) best = v;
  return best;
}

function earnedBy(def: BadgeDef, s: State): boolean {
  const v = def.value(s);
  if (v == null) return false;
  return def.lower ? v <= def.target : v >= def.target - 1e-9;
}

// ── Normalising raw rows ──────────────────────────────────────────────────────

const REP_TYPES = new Set(["intervals", "interval", "hill_repeats", "fartlek"]);
const RAIN_WORDS = /(rain|drizzle|shower|storm|thunder)/i;

function num(v: any): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : null;
}

function parseJson(v: any): any {
  if (v == null) return null;
  if (typeof v === "string") {
    try { return JSON.parse(v); } catch { return null; }
  }
  return v;
}

function splitSeconds(raw: any): number[] {
  const arr = parseJson(raw);
  if (!Array.isArray(arr)) return [];
  const out: number[] = [];
  for (const s of arr) {
    if (!s || typeof s !== "object") continue;
    // Only whole kilometres: the last part-km would skew both checks.
    const d = num(s.distance);
    if (d != null && Math.abs(d - 1) > 0.05) continue;
    let sec = num(s.duration);
    if (sec == null) {
      const ms = num(s.time);
      if (ms != null) sec = ms > 10000 ? ms / 1000 : ms;
    }
    if (sec == null && typeof s.pace === "string") {
      const m = s.pace.match(/^(\d+):(\d{2})/);
      if (m) sec = parseInt(m[1]) * 60 + parseInt(m[2]);
    }
    if (sec != null && sec >= 120 && sec <= 1800) out.push(sec);
  }
  return out;
}

export function normaliseRun(r: any): BadgeRun | null {
  let distance = num(r.distance) ?? 0;
  if (distance > 200) distance = distance / 1000; // legacy rows in metres
  const sec = num(r.duration) ?? 0;
  if (distance < 0.2 || sec < 60) return null;
  const paceSec = sec / distance;
  if (paceSec < 150 || paceSec > 1800) return null; // 2:30–30:00 /km, else bad data

  const at = r.completed_at ? new Date(r.completed_at) : new Date(r.created_at);
  const date = typeof r.run_date === "string" && /^\d{4}-\d{2}-\d{2}/.test(r.run_date)
    ? r.run_date.slice(0, 10)
    : at.toISOString().slice(0, 10);
  let hour: number | null = null;
  if (typeof r.run_time === "string") {
    const m = r.run_time.match(/^(\d{1,2}):/);
    if (m) hour = parseInt(m[1]);
  }
  const weather = parseJson(r.weather_data) || {};
  const condition = String(weather.condition ?? weather.description ?? "");
  const activity = String(r.activity_type || r.session_type || "").toLowerCase();
  const workout = String(r.workout_type ?? "").toLowerCase();
  const source = String(r.recording_source ?? "");
  const phases = parseJson(r.session_phases);
  const hasWorkPhase = Array.isArray(phases) && phases.some((p: any) => p?.kind === "work");

  return {
    id: r.id,
    at,
    date,
    hour,
    km: distance,
    sec,
    climbM: Math.max(0, num(r.elevation_gain) ?? 0),
    walk: activity === "walk" || (workout.includes("walk") && !workout.includes("walk_run")),
    tempC: num(weather.temperature),
    windKmh: num(weather.windSpeed),
    rain: RAIN_WORDS.test(condition),
    plan: !!r.linked_workout_id,
    reps: REP_TYPES.has(workout) || hasWorkPhase,
    kind: sessionKind(workout, hasWorkPhase),
    coached: r.ai_coach_enabled === true,
    watch: /watch/.test(source),
    group: !!r.group_run_id,
    targetHit: r.was_target_achieved === true,
    routeId: r.known_route_id ?? null,
    splitsSec: splitSeconds(r.km_splits),
  };
}

// ── Replay ────────────────────────────────────────────────────────────────────

function mondayIndex(date: string): number {
  const d = new Date(date + "T00:00:00Z");
  const day = Math.floor(d.getTime() / 86400000);
  const dow = (d.getUTCDay() + 6) % 7; // 0 = Monday
  return day - dow;
}

/** Time at a standard distance if this run is that race (within tolerance), else null. */
function timeAt(run: BadgeRun, distKm: number, overMax: number): number | null {
  if (run.walk) return null;
  if (run.km < distKm * 0.99 || run.km > distKm * overMax) return null;
  return run.sec * (distKm / run.km);
}

function minNullable(a: number | null, b: number | null): number | null {
  if (a == null) return b;
  if (b == null) return a;
  return Math.min(a, b);
}

function applyRun(s: State, r: BadgeRun, birthdayMd: string | null = null): void {
  s.activities += 1;
  if (r.walk) { s.walks += 1; s.walkKm += r.km; }
  s.totalKm += r.km;
  s.totalClimb += r.climbM;
  s.bestKm = Math.max(s.bestKm, r.km);
  s.bestSec = Math.max(s.bestSec, r.sec);
  // A single climb over 3 km isn't a real recording on our runs (barometer spikes).
  if (r.climbM < 3000) s.bestClimb = Math.max(s.bestClimb, r.climbM);

  s.best5k = minNullable(s.best5k, timeAt(r, 5, 1.12));
  s.best10k = minNullable(s.best10k, timeAt(r, 10, 1.1));
  s.bestHalf = minNullable(s.bestHalf, timeAt(r, 21.0975, 1.07));
  s.bestMarathon = minNullable(s.bestMarathon, timeAt(r, 42.195, 1.05));

  // Weeks (Mon–Sun, the runner's local date)
  const week = mondayIndex(r.date);
  const wr = (s.weekRuns.get(week) ?? 0) + 1;
  s.weekRuns.set(week, wr);
  s.maxWeekRuns = Math.max(s.maxWeekRuns, wr);
  if (s.lastWeek == null || week - s.lastWeek > 7) s.weekStreak = 1;
  else if (week - s.lastWeek === 7) s.weekStreak += 1;
  s.lastWeek = s.lastWeek == null ? week : Math.max(s.lastWeek, week);
  s.bestWeekStreak = Math.max(s.bestWeekStreak, s.weekStreak);
  const month = r.date.slice(0, 7);
  const mr = (s.monthRuns.get(month) ?? 0) + 1;
  s.monthRuns.set(month, mr);
  s.maxMonthRuns = Math.max(s.maxMonthRuns, mr);

  // Weekend doubles
  const dow = (new Date(r.date + "T00:00:00Z").getUTCDay());
  if (dow === 6 || dow === 0) {
    const bit = dow === 6 ? 1 : 2;
    const prev = s.weekendWeeks.get(week) ?? 0;
    const next = prev | bit;
    if (prev !== 3 && next === 3) s.weekendDoubles += 1;
    s.weekendWeeks.set(week, next);
  }

  if (r.hour != null && r.hour < 6) s.early += 1;
  if (r.hour != null && r.hour >= 21) s.night += 1;
  if (r.rain) s.rain += 1;
  if (r.tempC != null && r.tempC <= 3) s.cold += 1;
  if (r.tempC != null && r.tempC >= 25) s.hot += 1;
  if (r.windKmh != null && r.windKmh >= 30) s.windy += 1;
  if (r.plan) s.plan += 1;
  if (r.reps) s.reps += 1;
  if (r.kind) s.kinds.set(r.kind, (s.kinds.get(r.kind) ?? 0) + 1);
  if (r.coached) s.coached += 1;
  if (r.watch) s.watch += 1;
  if (r.group) s.group += 1;
  if (r.targetHit) s.targets += 1;
  if (r.routeId) s.routes.set(r.routeId, (s.routes.get(r.routeId) ?? 0) + 1);

  // Splits: negative split (4+ whole km), metronome (5+ whole km, not a rep session)
  const sp = r.splitsSec;
  if (!r.walk && sp.length >= 4) {
    const half = Math.floor(sp.length / 2);
    const first = sp.slice(0, half).reduce((a, b) => a + b, 0) / half;
    const second = sp.slice(sp.length - half).reduce((a, b) => a + b, 0) / half;
    if (second < first * 0.99) s.negSplits += 1;
  }
  if (!r.walk && !r.reps && sp.length >= 5) {
    const mean = sp.reduce((a, b) => a + b, 0) / sp.length;
    const sd = Math.sqrt(sp.reduce((a, b) => a + (b - mean) ** 2, 0) / sp.length);
    const cv = (sd / mean) * 100;
    s.bestCv = s.bestCv == null ? cv : Math.min(s.bestCv, cv);
  }

  const md = r.date.slice(5, 10);
  if (md === "12-25") s.christmas += 1;
  if (md === "01-01") s.newYear += 1;
  const year = +r.date.slice(0, 4);
  for (const d of SPECIAL_DAYS) if (d.on(md, year)) s.days.add(d.id);
  if (birthdayMd && md === birthdayMd) s.days.add("birthday");

  if (r.walk) {
    s.bestWalkKm = Math.max(s.bestWalkKm, r.km);
    s.bestWalkSec = Math.max(s.bestWalkSec, r.sec);
    if (r.climbM < 3000) s.bestWalkClimb = Math.max(s.bestWalkClimb, r.climbM);
    const pace = r.sec / r.km;
    if (r.km >= 3) s.bestWalkPace3k = minNullable(s.bestWalkPace3k, pace);
    if (r.km >= 5) s.bestWalkPace5k = minNullable(s.bestWalkPace5k, pace);
  }
}

/** "MM-DD" of a date of birth (yyyy-mm-dd or dd/mm/yyyy, as users.dob is stored), or null. */
export function birthdayMonthDay(dob: unknown): string | null {
  if (dob == null || dob === "") return null;
  const s = dob instanceof Date ? dob.toISOString() : String(dob).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/), mo: number, d: number;
  if (m) { mo = +m[2]; d = +m[3]; }
  else if ((m = s.match(/^(\d{1,2})[\/.](\d{1,2})[\/.](\d{4})$/))) { d = +m[1]; mo = +m[2]; }
  else return null;
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export interface EarnedAward { badgeId: string; runId: string; at: Date }

/** Replays runs (any order) and returns the run that first earned each badge, plus the final state. */
export function replay(rows: any[], dob: unknown = null): { awards: EarnedAward[]; state: State } {
  const birthdayMd = birthdayMonthDay(dob);
  const runs = rows.map(normaliseRun).filter((r): r is BadgeRun => r != null)
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  const s = emptyState();
  const got = new Set<string>();
  const awards: EarnedAward[] = [];
  for (const r of runs) {
    applyRun(s, r, birthdayMd);
    for (const def of BADGES) {
      if (got.has(def.id)) continue;
      if (earnedBy(def, s)) {
        got.add(def.id);
        awards.push({ badgeId: def.id, runId: r.id, at: r.at });
      }
    }
  }
  return { awards, state: s };
}

// ── Storage ───────────────────────────────────────────────────────────────────

const RUN_COLUMNS = `id, distance, duration, completed_at, created_at, run_date, run_time,
  elevation_gain, activity_type, session_type, workout_type, recording_source, session_phases,
  weather_data, linked_workout_id, ai_coach_enabled, group_run_id, was_target_achieved,
  known_route_id, km_splits`;

export interface StoredBadge { badgeId: string; runId: string | null; earnedAt: string; seenAt: string | null }

/** Awards anything new for this runner and returns everything they've earned, plus the final state. */
export async function syncBadges(userId: string): Promise<{ earned: StoredBadge[]; state: State }> {
  const [{ rows }, user] = await Promise.all([
    pool.query(`SELECT ${RUN_COLUMNS} FROM runs WHERE user_id = $1`, [userId]),
    pool.query(`SELECT dob FROM users WHERE id = $1`, [userId]).catch(() => ({ rows: [] as any[] })),
  ]);
  const { awards, state } = replay(rows, user.rows[0]?.dob ?? null);
  if (awards.length > 0) {
    const ids = awards.map(a => a.badgeId);
    const runIds = awards.map(a => a.runId);
    const ats = awards.map(a => a.at.toISOString());
    await pool.query(
      `INSERT INTO user_badges (user_id, badge_id, run_id, earned_at)
       SELECT $1, b, r, a::timestamptz FROM unnest($2::text[], $3::text[], $4::text[]) AS t(b, r, a)
       ON CONFLICT (user_id, badge_id) DO NOTHING`,
      [userId, ids, runIds, ats],
    );
  }
  const stored = await pool.query(
    `SELECT badge_id, run_id,
            to_char(earned_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS earned_at,
            to_char(seen_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS seen_at
       FROM user_badges WHERE user_id = $1`,
    [userId],
  );
  return {
    earned: stored.rows.map((r: any) => ({ badgeId: r.badge_id, runId: r.run_id, earnedAt: r.earned_at, seenAt: r.seen_at })),
    state,
  };
}

export async function markBadgesSeen(userId: string, badgeIds: string[] | null): Promise<number> {
  const res = badgeIds && badgeIds.length > 0
    ? await pool.query(`UPDATE user_badges SET seen_at = NOW() WHERE user_id = $1 AND seen_at IS NULL AND badge_id = ANY($2::text[])`, [userId, badgeIds])
    : await pool.query(`UPDATE user_badges SET seen_at = NOW() WHERE user_id = $1 AND seen_at IS NULL`, [userId]);
  return res.rowCount ?? 0;
}

// ── Rarity ────────────────────────────────────────────────────────────────────

let rarityCache: { at: number; pct: Map<string, number> } | null = null;

/** Share of runners (anyone with a run) who hold each badge, 0–100. Cached 10 min. */
export async function badgeRarity(): Promise<Map<string, number>> {
  if (rarityCache && Date.now() - rarityCache.at < 10 * 60 * 1000) return rarityCache.pct;
  const total = await pool.query(`SELECT COUNT(DISTINCT user_id)::int AS n FROM runs`);
  const n = Math.max(1, total.rows[0]?.n ?? 1);
  const counts = await pool.query(`SELECT badge_id, COUNT(*)::int AS c FROM user_badges GROUP BY badge_id`);
  const pct = new Map<string, number>();
  for (const r of counts.rows) pct.set(r.badge_id, Math.min(100, (r.c / n) * 100));
  rarityCache = { at: Date.now(), pct };
  return pct;
}

// ── View models for the apps ──────────────────────────────────────────────────

export interface BadgeView {
  id: string;
  name: string;
  description: string;
  category: BadgeCategory;
  categoryLabel: string;
  tier: BadgeTier;
  points: number;
  icon: string;
  earned: boolean;
  earnedAt: string | null;
  runId: string | null;
  isNew: boolean;               // earned, not yet seen in the apps
  secret: boolean;
  progress: number;             // 0–1
  progressText: string | null;  // "32.4 / 50 km", "Best 27:41 · need 25:00"
  rarityPercent: number;        // share of runners holding it
}

function fmtTime(sec: number): string {
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(ss).padStart(2, "0")}` : `${m}:${String(ss).padStart(2, "0")}`;
}

function fmtNum(v: number, unit: string): string {
  if (unit === "km") return v >= 100 ? Math.floor(v).toLocaleString("en-GB") : (Math.floor(v * 10) / 10).toFixed(1);
  if (unit === "%") return v.toFixed(1);
  return Math.floor(v).toLocaleString("en-GB");
}

function progressOf(def: BadgeDef, s: State): { progress: number; text: string | null } {
  const v = def.value(s);
  if (def.lower) {
    if (v == null) return { progress: 0, text: null };
    if (v <= def.target) return { progress: 1, text: null };
    const p = Math.max(0, Math.min(0.99, def.target / v));
    if (def.unit === "time") return { progress: p, text: `Best ${fmtTime(v)} · need ${fmtTime(def.target)}` };
    if (def.unit === "pace") return { progress: p, text: `Best ${fmtTime(v)} /km · need ${fmtTime(def.target)} /km` };
    return { progress: p, text: `Best ${fmtNum(v, def.unit)}${def.unit} · need ${fmtNum(def.target, def.unit)}${def.unit}` };
  }
  const cur = v ?? 0;
  const p = Math.max(0, Math.min(1, cur / def.target));
  const target = def.target === 21.0975 ? "21.1" : def.target === 42.195 ? "42.2" : fmtNum(def.target, def.unit);
  const unit = def.unit === "km" || def.unit === "m" || def.unit === "min" ? ` ${def.unit}` : ` ${def.unit}`;
  return { progress: p >= 1 ? 1 : Math.min(p, 0.99), text: `${fmtNum(Math.min(cur, def.target), def.unit)} / ${target}${unit}` };
}

export function buildBadgeViews(earned: StoredBadge[], state: State, rarity: Map<string, number>): BadgeView[] {
  const byId = new Map(earned.map(e => [e.badgeId, e]));
  return BADGES.map(def => {
    const e = byId.get(def.id);
    const pr = e ? { progress: 1, text: null } : progressOf(def, state);
    const hide = !e && def.secret;
    return {
      id: def.id,
      name: hide ? "Secret badge" : def.name,
      description: hide ? "Keep running to discover this one." : def.description,
      category: def.category,
      categoryLabel: CATEGORY_LABELS[def.category],
      tier: def.tier,
      points: TIER_POINTS[def.tier],
      icon: hide ? "lock" : def.icon,
      earned: !!e,
      earnedAt: e?.earnedAt ?? null,
      runId: e?.runId ?? null,
      isNew: !!e && !e.seenAt,
      secret: !!def.secret,
      progress: hide ? 0 : pr.progress,
      progressText: hide ? null : pr.text,
      rarityPercent: Math.round((rarity.get(def.id) ?? 0) * 10) / 10,
    };
  });
}

/** Locked badges closest to being earned (visible ones, some progress), best first. */
export function nextUp(views: BadgeView[], limit: number): BadgeView[] {
  return views
    .filter(v => !v.earned && !v.secret && v.progress > 0)
    .sort((a, b) => b.progress - a.progress || TIER_POINTS[a.tier] - TIER_POINTS[b.tier])
    .slice(0, limit);
}

/** Startup backfill so rarity is real and the apps open on a full cabinet. */
export async function backfillAllBadges(): Promise<void> {
  try {
    const { rows } = await pool.query(`SELECT DISTINCT user_id FROM runs WHERE user_id IS NOT NULL`);
    let awarded = 0;
    for (const r of rows) {
      const before = await pool.query(`SELECT COUNT(*)::int AS n FROM user_badges WHERE user_id = $1`, [r.user_id]);
      const { earned } = await syncBadges(r.user_id);
      awarded += earned.length - (before.rows[0]?.n ?? 0);
    }
    rarityCache = null;
    console.log(`[Badges] backfill: ${rows.length} runners, ${awarded} new badges`);
  } catch (e: any) {
    console.error("[Badges] backfill failed:", e?.message ?? e);
  }
}
