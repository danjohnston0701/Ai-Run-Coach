// Preferred training days (2026-12-16, Daniel, from Ravi's feedback). The runner picks the exact
// days they run (their count is sessions per week) and optionally the long-run day; the plan uses
// those days and nothing else. Their days win over the spacing rules (never three running days in
// a row, novice rest days): instead, two hard sessions (quality or long run) never land on
// consecutive days — a quality session swaps with an easy one, or becomes easy if it can't.
// On a running plan the runner can change the days; every open session from next week on moves
// to the new days in the same order, and later blocks follow the plan's stored days.
//
// Days are Monday-first 1–7 (1 = Mon … 7 = Sun) everywhere here, the plan's own dayOfWeek
// convention (7 keeps Sunday last; plan-quality.ts). Apps: Android ui/components/TrainingDays.kt,
// iOS TrainingDays.swift — change all three together.
import { db } from "./db";
import { plannedWorkouts, trainingPlans, weeklyPlans, users } from "@shared/schema";
import { and, eq, gte } from "drizzle-orm";
import { classifySession, type SessionCategory } from "./plan-quality";
import { localDay } from "./plan-pause";
import { readRegularSessions, regularStandIns, threeInARowNote, type StoredRegularSession } from "./plan-regular-sessions";
import { isFixedSession } from "./plan-quality";
import { syncScheduleTextForPlan } from "./plan-schedule-text";

export interface TrainingDayPrefs {
  days: number[];          // 1 = Mon … 7 = Sun, sorted, unique
  longRunDay: number | null;
}

export const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const off = (d: number) => (((Number(d) || 1) - 1) % 7 + 7) % 7; // 1..7 → 0..6
const dayOfWeekOf = (wo: any) => off(((Number(wo.dayOfWeek) || 0) % 7) || 7) + 1; // 0 or 7 = Sunday → 7

/** Sunday if picked, else Saturday, else the last day of the week picked. */
export function defaultLongRunDay(days: number[]): number | null {
  if (!days.length) return null;
  if (days.includes(7)) return 7;
  if (days.includes(6)) return 6;
  return days[days.length - 1];
}

/** From a request body (trainingDays: number[] 1–7, longRunDay?: number). Null when absent/invalid. */
export function parseTrainingDays(body: any): TrainingDayPrefs | null {
  const raw = body?.trainingDays;
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const days = Array.from(new Set(raw.map(Number).filter(n => Number.isInteger(n) && n >= 1 && n <= 7))).sort((a, b) => a - b);
  if (days.length === 0) return null;
  const lr = Number(body?.longRunDay);
  const longRunDay = Number.isInteger(lr) && days.includes(lr) ? lr : defaultLongRunDay(days);
  return { days, longRunDay };
}

export const describeDays = (days: number[]) => days.map(d => SHORT[off(d)]).join(", ");

/** True when two of the days are consecutive (Sunday → Monday counts). */
export function hasBackToBack(days: number[]): boolean {
  const s = new Set(days.map(off));
  return [...s].some(o => s.has((o + 1) % 7));
}

/**
 * Week 1's days (2026-12-17, Daniel): the chosen days still ahead of the first session day, plus
 * that first day itself when the runner picked one ("today"/"tomorrow"), even if it isn't one of
 * their days. Without this, a plan made on a Thursday for Tue/Thu/Sun put week 1 on the days
 * already gone and the save dropped them all, Sunday included. `firstDay` is 1 = Mon … 7 = Sun.
 * If the long-run day has passed, week 1's long run goes on its last day.
 */
export function weekOneTrainingDays(prefs: TrainingDayPrefs, firstDay: number, includeFirstDay: boolean): TrainingDayPrefs {
  const days = prefs.days.filter(d => d >= firstDay);
  if (includeFirstDay && !days.includes(firstDay)) days.push(firstDay);
  days.sort((a, b) => a - b);
  if (!days.length) return { days, longRunDay: null };
  const longRunDay = prefs.longRunDay && days.includes(prefs.longRunDay)
    ? prefs.longRunDay
    : days.length > 1 ? days[days.length - 1] : null;
  return { days, longRunDay };
}

export function trainingDaysPrompt(p: TrainingDayPrefs, weekOne?: TrainingDayPrefs): string {
  const list = (days: number[]) => days.map(d => `${DAY_NAMES[off(d)]} (dayOfWeek ${d})`).join(", ");
  return `
━━━ TRAINING DAYS (the athlete's choice — mandatory) ━━━
Schedule sessions ONLY on: ${list(p.days)} — exactly one session on each of these days per week${weekOne ? "" : " (fewer only where week 1 has already started)"}.${weekOne ? `
Week 1 has already started: its sessions are on ${weekOne.days.length ? list(weekOne.days) : "no days (leave week 1 empty)"} — exactly one session on each, the first of them is the runner's first session.${weekOne.longRunDay ? ` Week 1's long run is on ${DAY_NAMES[off(weekOne.longRunDay)]}.` : ""}` : ""}${p.longRunDay ? `
The long run is on ${DAY_NAMES[off(p.longRunDay)]} (dayOfWeek ${p.longRunDay}) every week.` : ""}${hasBackToBack(p.days) ? `
Some of these days are consecutive. That is the athlete's choice — keep it, but never put two hard sessions (quality or long run) on consecutive days: the session next to a hard one is easy.` : ""}
`;
}

const isHard = (c: SessionCategory) => c === "tempo" || c === "interval" || c === "long";
const isQualityCat = (c: SessionCategory) => c === "tempo" || c === "interval";
const cat = (wo: any) => classifySession(wo.workoutType, wo.effortLabel);
const km = (wo: any) => Number(wo.distance) || 0;

/** Turn a quality session into an easy run of about the same time (it couldn't be spaced from another hard day). */
export function easyVersionOf(wo: any): Record<string, any> {
  return {
    workoutType: "easy", effortLabel: "easy_aerobic", intensity: "z2",
    intervalCount: null, intervalDurationSeconds: null, intervalDistanceMeters: null,
    restDurationSeconds: null, restDistanceMeters: null, intervalTargetPace: null, restTargetPace: null,
    description: "Easy Aerobic Run",
    instructions: "Easy, continuous running at a relaxed, conversational pace. It sits next to a harder session in your week, so keep it genuinely easy.",
  };
}

/**
 * Put one week's sessions on the chosen days. `sessions` are the week's running sessions (rest
 * entries excluded); `pinned` ones (regular club sessions) keep their day; `takenDays` are days
 * already used by sessions that can't move (completed ones). Mutates dayOfWeek; returns the
 * sessions that didn't fit (more sessions than days).
 */
export function placeWeek(sessions: any[], prefs: TrainingDayPrefs, pinned: (wo: any) => boolean = () => false, takenDays: number[] = []): any[] {
  const taken = new Set<number>(takenDays);
  const fixed = sessions.filter(pinned);
  fixed.forEach(wo => taken.add(dayOfWeekOf(wo)));
  const movable = sessions.filter(wo => !pinned(wo)).sort((a, b) => dayOfWeekOf(a) - dayOfWeekOf(b));
  let free = prefs.days.filter(d => !taken.has(d));

  // Long run (the longest "long" session) on the long-run day.
  const longs = movable.filter(wo => cat(wo) === "long").sort((a, b) => km(b) - km(a));
  const rest = [...movable];
  if (longs.length && prefs.longRunDay && free.includes(prefs.longRunDay)) {
    longs[0].dayOfWeek = prefs.longRunDay;
    free = free.filter(d => d !== prefs.longRunDay);
    rest.splice(rest.indexOf(longs[0]), 1);
  }
  // Too many sessions for the days: drop the shortest easy ones first.
  const overflow: any[] = [];
  while (rest.length > free.length) {
    const candidates = rest.filter(wo => !isHard(cat(wo)));
    const drop = (candidates.length ? candidates : rest).reduce((a, b) => (km(a) <= km(b) ? a : b));
    rest.splice(rest.indexOf(drop), 1);
    overflow.push(drop);
  }
  // The rest keep their order, on the remaining days in order.
  rest.forEach((wo, i) => { wo.dayOfWeek = free[i]; });
  return overflow;
}

/**
 * No two hard sessions on consecutive days, Sunday → next Monday included. A quality session
 * swaps days with an easy session where that fixes it, else becomes easy. Mutates; returns changes.
 */
export function spaceHardSessions(weeks: Array<{ weekNumber?: number; workouts: any[] }>, pinned: (wo: any) => boolean = () => false, locked: (wo: any) => boolean = () => false): string[] {
  const changes: string[] = [];
  const timeline = () => weeks.flatMap((w, wi) => (w.workouts ?? [])
    .filter(wo => cat(wo) !== "rest")
    .map(wo => ({ wo, wi, abs: wi * 7 + off(dayOfWeekOf(wo)) })))
    .sort((a, b) => a.abs - b.abs);
  // Pairs nothing can fix (two long runs, a long run next to a regular session, both fixed or
  // completed) are left as they are and skipped, so later pairs still get fixed.
  const unfixable = new Set<any>();
  const conflicts = () => {
    const t = timeline().filter(e => isHard(cat(e.wo)));
    const out: Array<[typeof t[number], typeof t[number]]> = [];
    for (let i = 1; i < t.length; i++) if (t[i].abs - t[i - 1].abs === 1 && !(unfixable.has(t[i - 1].wo) && unfixable.has(t[i].wo))) out.push([t[i - 1], t[i]]);
    return out;
  };
  for (let guard = 0; guard < 40; guard++) {
    const pair = conflicts()[0];
    if (!pair) break;
    // Move the quality one (never the long run, which has its own day); prefer the later.
    const q = [pair[1], pair[0]].find(e => isQualityCat(cat(e.wo)) && !pinned(e.wo) && !locked(e.wo));
    if (!q) { unfixable.add(pair[0].wo); unfixable.add(pair[1].wo); continue; }
    const week = weeks[q.wi];
    const before = conflicts().length;
    let fixed = false;
    for (const other of (week.workouts ?? []).filter(o => o !== q.wo && !isHard(cat(o)) && cat(o) !== "rest" && !pinned(o) && !locked(o))) {
      const a = q.wo.dayOfWeek, b = other.dayOfWeek;
      q.wo.dayOfWeek = b; other.dayOfWeek = a;
      if (conflicts().length < before) {
        changes.push(`Week ${week.weekNumber ?? q.wi + 1}: swapped "${q.wo.description ?? q.wo.workoutType}" with "${other.description ?? other.workoutType}" so hard days aren't back to back`);
        fixed = true;
        break;
      }
      q.wo.dayOfWeek = a; other.dayOfWeek = b;
    }
    if (!fixed) {
      const was = q.wo.description ?? q.wo.workoutType;
      Object.assign(q.wo, easyVersionOf(q.wo));
      q.wo.__downgraded = true;
      changes.push(`Week ${week.weekNumber ?? q.wi + 1}: "${was}" made easy — it was next to another hard day on the runner's days`);
    }
  }
  return changes;
}

/** Whole generated block onto the chosen days (plan generation and next blocks). Mutates; returns changes. */
export function fitToTrainingDays(weeks: any[], prefs: TrainingDayPrefs, pinned: (wo: any) => boolean = () => false, weekOne?: TrainingDayPrefs, regular: StoredRegularSession[] = []): string[] {
  const changes: string[] = [];
  for (const [wi, week] of weeks.entries()) {
    const isWeekOne = weekOne && Number(week.weekNumber ?? wi + 1) === 1;
    const weekPrefs = isWeekOne ? weekOne : prefs;
    const all: any[] = Array.isArray(week.workouts) ? week.workouts : [];
    const sessions = all.filter(wo => cat(wo) !== "rest");
    const before = sessions.map(wo => dayOfWeekOf(wo)).join(",");
    const dropped = placeWeek(sessions, weekPrefs, pinned);
    week.workouts = sessions.filter(wo => !dropped.includes(wo)); // rest entries aren't sessions
    // Week 1 keeps every day it has left: an empty one gets an easy run shaped like the plan's
    // shortest easy session (the model often gives a part week fewer sessions than days).
    if (isWeekOne) {
      const used = new Set(week.workouts.map((wo: any) => dayOfWeekOf(wo)));
      const easy = weeks.flatMap((w: any) => w.workouts ?? []).filter((wo: any) => cat(wo) === "easy" || cat(wo) === "recovery")
        .sort((a: any, b: any) => km(a) - km(b))[0];
      if (easy) for (const d of weekPrefs.days.filter(d => !used.has(d))) {
        week.workouts.push({ ...easy, dayOfWeek: d });
        changes.push(`Week 1: added an easy run on ${DAY_NAMES[off(d)]} (a training day with no session)`);
      }
      week.workouts.sort((a: any, b: any) => dayOfWeekOf(a) - dayOfWeekOf(b));
    }
    const after = week.workouts.map((wo: any) => dayOfWeekOf(wo)).join(",");
    if (before !== after) changes.push(`Week ${week.weekNumber ?? wi + 1}: sessions on ${describeDays(week.workouts.map((wo: any) => dayOfWeekOf(wo)).sort())}`);
    for (const d of dropped) changes.push(`Week ${week.weekNumber ?? wi + 1}: dropped "${d.description ?? d.workoutType}" — more sessions than training days`);
  }
  changes.push(...spaceWithRegularSessions(weeks, regular, pinned));
  for (const w of weeks) for (const wo of w.workouts ?? []) delete wo.__downgraded;
  return changes;
}

/**
 * spaceHardSessions with the runner's extra regular sessions (parkrun on top of the plan) in
 * each week as fixed hard days, so no quality session sits right before or after one
 * (plan-regular-sessions.ts). The stand-ins are removed again.
 */
export function spaceWithRegularSessions(weeks: Array<{ weekNumber?: number; workouts: any[] }>, regular: StoredRegularSession[], pinned: (wo: any) => boolean = () => false, locked: (wo: any) => boolean = () => false): string[] {
  if (regular.length) for (const w of weeks) w.workouts = [...(w.workouts ?? []), ...regularStandIns(regular)];
  try {
    return spaceHardSessions(weeks, wo => !!wo.__regular || pinned(wo), wo => !!wo.__regular || locked(wo));
  } finally {
    if (regular.length) for (const w of weeks) w.workouts = (w.workouts ?? []).filter((wo: any) => !wo.__regular);
  }
}

export class TrainingDaysError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const mondayOf = (d: Date) => { const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); m.setUTCDate(m.getUTCDate() - ((m.getUTCDay() + 6) % 7)); return m; };

/**
 * Change a running plan's training days: every open session from next week on moves to the new
 * days (same order, long run on the long-run day, hard days spaced). This week stays as it is.
 * The days are stored on the plan for later blocks.
 */
export async function changeTrainingDays(planId: string, userId: string, body: any, now = new Date()) {
  const prefs = parseTrainingDays(body);
  if (!prefs) throw new TrainingDaysError("Pick your training days");
  const [plan] = await db.select().from(trainingPlans).where(and(eq(trainingPlans.id, planId), eq(trainingPlans.userId, userId))).limit(1);
  if (!plan) throw new TrainingDaysError("Plan not found", 404);
  const regular = readRegularSessions((plan as any).regularSessions);
  // A regular session that's one of the plan's sessions (named after it) keeps its day.
  const fixedOpts = { fixedSessions: regular.filter(r => r.countsTowardWeeklyTotal).map(r => ({ name: r.name, dayOfWeek: r.dayOfWeek })) } as any;
  const isRegular = (wo: any) => isFixedSession(wo, fixedOpts);
  if (!["active", "paused"].includes(plan.status ?? "")) throw new TrainingDaysError("This plan isn't active", 409);
  const perWeek = plan.daysPerWeek ?? prefs.days.length;
  if (prefs.days.length !== perWeek) throw new TrainingDaysError(`Pick ${perWeek} days — your plan has ${perWeek} sessions a week`);

  const [u] = await db.select({ tz: users.timezone }).from(users).where(eq(users.id, userId)).limit(1);
  const today = new Date(localDay(now, u?.tz));
  const nextMonday = mondayOf(today); nextMonday.setUTCDate(nextMonday.getUTCDate() + 7);

  const rows = await db.select({ w: plannedWorkouts, weekNumber: weeklyPlans.weekNumber })
    .from(plannedWorkouts).innerJoin(weeklyPlans, eq(plannedWorkouts.weeklyPlanId, weeklyPlans.id))
    .where(and(eq(plannedWorkouts.trainingPlanId, planId), gte(plannedWorkouts.scheduledDate, nextMonday)));

  // Group by calendar week (Monday of the session's date).
  const byWeek = new Map<string, { monday: Date; weekNumber: number; items: any[] }>();
  for (const r of rows) {
    if (!r.w.scheduledDate || r.w.workoutType === "rest") continue;
    const sd = new Date(r.w.scheduledDate);
    const mon = mondayOf(sd);
    const key = ymd(mon);
    if (!byWeek.has(key)) byWeek.set(key, { monday: mon, weekNumber: r.weekNumber, items: [] });
    byWeek.get(key)!.items.push({ ...r.w, dayOfWeek: ((sd.getUTCDay() + 6) % 7) + 1, __orig: r.w });
  }
  const weeks = [...byWeek.values()].sort((a, b) => a.monday.getTime() - b.monday.getTime());
  const locked = (wo: any) => !!wo.isCompleted;
  for (const w of weeks) {
    const open = w.items.filter(wo => !locked(wo));
    const taken = w.items.filter(locked).map(wo => wo.dayOfWeek);
    const overflow = placeWeek(open, prefs, isRegular, taken);
    // More open sessions than free days only happens if a week already had extras: they keep their day.
    overflow.forEach(wo => { wo.dayOfWeek = ((new Date(wo.__orig.scheduledDate).getUTCDay() + 6) % 7) + 1; });
  }
  const spaceWeeks = weeks.map(w => ({ weekNumber: w.weekNumber, workouts: w.items }));
  const spaced = spaceWithRegularSessions(spaceWeeks, regular, isRegular, locked);
  spaceWeeks.forEach((sw, i) => { weeks[i].items = sw.workouts; });

  let moved = 0, eased = 0;
  await db.transaction(async (tx) => {
    for (const w of weeks) {
      for (const wo of w.items) {
        if (locked(wo)) continue;
        const date = new Date(w.monday); date.setUTCDate(date.getUTCDate() + off(wo.dayOfWeek));
        const origDate = ymd(new Date(wo.__orig.scheduledDate));
        const set: Record<string, any> = {};
        if (ymd(date) !== origDate) {
          // Sessions are stored at UTC midnight of their local date.
          set.scheduledDate = date;
          set.dayOfWeek = wo.dayOfWeek;
          moved++;
        }
        if (wo.__downgraded) {
          Object.assign(set, easyVersionOf(wo), { sessionInstructionsId: null, targetPace: null, intervalHeartRateMin: null, intervalHeartRateMax: null, restHeartRateMax: null });
          eased++;
        }
        if (Object.keys(set).length) await tx.update(plannedWorkouts).set(set as any).where(eq(plannedWorkouts.id, wo.id));
      }
    }
    await tx.update(trainingPlans).set({ trainingDays: prefs.days, longRunDay: prefs.longRunDay } as any).where(eq(trainingPlans.id, planId));
  });

  const from = weeks[0]?.monday ?? nextMonday;
  const fromText = from.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const crowded = threeInARowNote(prefs.days, regular);
  const message = `From ${fromText}, your sessions are on ${describeDays(prefs.days)}${prefs.longRunDay ? `, with your long run on ${DAY_NAMES[off(prefs.longRunDay)]}` : ""}.${
    eased ? ` ${eased === 1 ? "One quality session sat" : `${eased} quality sessions sat`} next to another hard day, so ${eased === 1 ? "it's" : "they're"} now an easy run.` : ""}${crowded ? ` ${crowded}` : ""}`;
  // Session and week text that names a day ("the day after parkrun", "the Tuesday / Thursday /
  // Sunday rhythm") is rewritten for the new days, in the background (plan-schedule-text.ts).
  if (moved > 0) void syncScheduleTextForPlan(planId, now).catch(err => console.error(`[TrainingDays] text sync failed for ${planId}:`, err));
  console.log(`[TrainingDays] plan ${planId}: ${describeDays(prefs.days)} long ${prefs.longRunDay}; moved ${moved}, eased ${eased}${spaced.length ? `\n  ${spaced.join("\n  ")}` : ""}`);
  return { trainingDays: prefs.days, longRunDay: prefs.longRunDay, moved, eased, message };
}
