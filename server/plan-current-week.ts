// A plan's current week, worked out from the session dates instead of a counter (2026-12-18).
//
// `training_plans.current_week` used to move only when every session of a week was completed
// ("all done → weekNumber + 1"). A week with no sessions left (a rebuilt or emptied week) counts
// as all done, a skipped session never completes, and a runner who stops for a while stays on
// the old week. Daniel's plan said week 2 while he ran its first session, and the run was saved
// as week 2 of 20.
//
// Now the current week is the plan week the runner's local today falls in: weeks run Monday to
// Sunday from the Monday of their first session. Before the plan starts it's 1; after the last
// generated week it counts on in calendar weeks, up to totalWeeks. A paused plan keeps its week.
import { db } from "./db";
import { plannedWorkouts, trainingPlans, weeklyPlans, users } from "@shared/schema";
import { and, eq, ne } from "drizzle-orm";
import { localDay } from "./plan-pause";

const DAY = 86_400_000;
const mondayOf = (t: number) => t - ((new Date(t).getUTCDay() + 6) % 7) * DAY;
const dayOf = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());

export interface WeekDates { weekNumber: number; dates: Date[] }

/** Pure: the plan week `today` (UTC midnight of the runner's local date) falls in. */
export function currentWeekFromDates(weeks: WeekDates[], today: number, totalWeeks: number): number | null {
  const spans = weeks
    .filter(w => w.dates.length > 0)
    .map(w => {
      const days = w.dates.map(dayOf);
      return { n: w.weekNumber, start: mondayOf(Math.min(...days)), end: mondayOf(Math.max(...days)) + 6 * DAY };
    })
    .sort((a, b) => a.n - b.n);
  if (spans.length === 0) return null;
  if (today < spans[0].start) return spans[0].n;
  const containing = spans.find(s => today >= s.start && today <= s.end);
  if (containing) return containing.n;
  // Between two weeks (a gap left by a pause or a missed week): the next one.
  const next = spans.find(s => s.start > today);
  if (next) return next.n;
  const last = spans[spans.length - 1];
  const weeksOn = Math.ceil((today - last.end) / (7 * DAY));
  return Math.max(1, Math.min(Math.max(totalWeeks, last.n), last.n + weeksOn));
}

/**
 * Recompute and store a plan's current week. Returns it (or the stored value when there's nothing
 * to go on). Paused and finished plans keep theirs.
 */
export async function syncCurrentWeek(planId: string, now = new Date()): Promise<number | null> {
  try {
    const [plan] = await db.select({ id: trainingPlans.id, userId: trainingPlans.userId, status: trainingPlans.status,
      currentWeek: trainingPlans.currentWeek, totalWeeks: trainingPlans.totalWeeks })
      .from(trainingPlans).where(eq(trainingPlans.id, planId)).limit(1);
    if (!plan) return null;
    if (plan.status !== "active") return plan.currentWeek ?? null;
    const [u] = await db.select({ tz: users.timezone }).from(users).where(eq(users.id, plan.userId)).limit(1);
    const rows = await db.select({ weekNumber: weeklyPlans.weekNumber, date: plannedWorkouts.scheduledDate })
      .from(plannedWorkouts)
      .innerJoin(weeklyPlans, eq(plannedWorkouts.weeklyPlanId, weeklyPlans.id))
      .where(and(eq(plannedWorkouts.trainingPlanId, planId), ne(plannedWorkouts.workoutType, "rest")));
    const byWeek = new Map<number, Date[]>();
    for (const r of rows) {
      if (!r.date) continue;
      if (!byWeek.has(r.weekNumber)) byWeek.set(r.weekNumber, []);
      byWeek.get(r.weekNumber)!.push(new Date(r.date));
    }
    const week = currentWeekFromDates([...byWeek].map(([weekNumber, dates]) => ({ weekNumber, dates })),
      localDay(now, u?.tz), plan.totalWeeks ?? 0);
    if (week == null) return plan.currentWeek ?? null;
    if (week !== plan.currentWeek) {
      await db.update(trainingPlans).set({ currentWeek: week }).where(eq(trainingPlans.id, planId));
      console.log(`[PlanWeek] plan ${planId}: current week ${plan.currentWeek} → ${week}`);
    }
    return week;
  } catch (err) {
    console.error(`[PlanWeek] sync failed for ${planId}:`, err);
    return null;
  }
}
