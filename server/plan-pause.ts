// Pause / resume a training plan (2026-12-16, Ravi: "pause or temporarily suspend a training
// plan due to illness, injury, travel… then resume it without disrupting overall progress").
//
// Pause: status 'paused' + paused_at. Every plan job filters on status = 'active', so nothing
// moves while paused: no missed-week shift, enrichment, next block, reminders, and runs don't
// complete plan sessions. The apps still list it under Active (GET /api/training-plans/:userId
// returns paused plans with active ones) with a "Paused" badge, and /today offers no session.
//
// Resume (Daniel's decisions, 2026-12-16):
//  - Whole weeks, same weekdays. Every unfinished session from the week the runner paused in
//    (week N) onward moves forward by whole weeks, so the first one lands within the coming 7
//    days on its usual weekday; rest days, regular sessions (Saturday parkrun) and the weekly
//    pattern stay intact. Completed sessions never move.
//  - Ease back after 14+ days off: a lighter "return week" (a copy of week N−1) goes in first,
//    weeks N… are renumbered +1 and follow it. Not in week 1 (nothing lighter), not on a
//    free-trial plan (its lock counts sessions).
//  - Race-dated plans keep their race: the extra weeks come out of the room before race week,
//    then out of weeks not generated yet (total_weeks shrinks); if that's still not enough the
//    return week is dropped, then the plan moves less and the missed sessions that end up in the
//    past are skipped (completed with no run, the apps' "skipped").
// schedule_shift_days accumulates every move (and plan-stall's) so planWeekOneAnchor can find
// week 1's Monday from shifted weeks — both apps count the current week from it.
import { db } from "./db";
import { trainingPlans, weeklyPlans, plannedWorkouts, users } from "@shared/schema";
import { and, eq, gte, inArray, sql } from "drizzle-orm";

const DAY = 24 * 60 * 60 * 1000;
export const EASE_BACK_AFTER_DAYS = 14;
export const PAUSE_REASONS = ["illness", "injury", "travel", "other"] as const;

export interface ResumeSession {
  id: string;
  weekNumber: number;
  scheduledDate: Date | null;
  dayOfWeek: number; // 0 = Sunday
  isCompleted: boolean;
  workoutType: string;
}

export interface ResumeInput {
  sessions: ResumeSession[];
  pausedDay: number;  // UTC ms of the runner's local date when they paused
  today: number;      // UTC ms of the runner's local date today
  raceDay: number | null;
  totalWeeks: number;
  generatedThroughWeek: number | null; // null = every week exists
  trialCapped: boolean;
}

export interface ResumeOutcome {
  resumeWeek: number | null;      // week N, the one they paused in
  shiftDays: number;              // whole weeks, ≥ 0
  moveIds: string[];
  skipIds: string[];              // race plans: missed sessions that stay in the past
  easeBack: { copyWeek: number; returnMonday: number } | null;
  totalWeeksDelta: number;
  firstSessionDay: number | null; // UTC ms
  pausedDays: number;
}

const isRest = (s: ResumeSession) => (s.workoutType ?? "").toLowerCase() === "rest";
const dayOf = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
const monIdx = (t: number) => (new Date(t).getUTCDay() + 6) % 7; // Monday = 0
const mondayOf = (t: number) => t - monIdx(t) * DAY;

/** The runner's local calendar date as UTC midnight (stored plan dates use the same convention). */
export function localDay(at: Date, timeZone?: string | null): number {
  try {
    const s = at.toLocaleDateString("en-CA", { timeZone: timeZone || "UTC" }); // YYYY-MM-DD
    const [y, m, d] = s.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  } catch {
    return dayOf(at);
  }
}

export function planResume(input: ResumeInput): ResumeOutcome {
  const { sessions, pausedDay, today } = input;
  const pausedDays = Math.max(0, Math.round((today - pausedDay) / DAY));
  const none: ResumeOutcome = { resumeWeek: null, shiftDays: 0, moveIds: [], skipIds: [], easeBack: null, totalWeeksDelta: 0, firstSessionDay: null, pausedDays };

  const open = sessions.filter(s => !s.isCompleted && s.scheduledDate);
  const due = open.filter(s => !isRest(s) && dayOf(s.scheduledDate!) >= pausedDay);
  if (due.length === 0) return none;

  const N = Math.min(...due.map(s => s.weekNumber));
  const toMove = open.filter(s => s.weekNumber >= N);
  const movedRuns = toMove.filter(s => !isRest(s));
  const firstDay = Math.min(...(movedRuns.length ? movedRuns : toMove).map(s => dayOf(s.scheduledDate!)));
  const origMon = mondayOf(firstDay);
  const lastDay = Math.max(...toMove.map(s => dayOf(s.scheduledDate!)));
  const maxWeekMoved = Math.max(...toMove.map(s => s.weekNumber));
  const todayMon = mondayOf(today);
  const todayIdx = monIdx(today);

  const prevWeek = sessions.filter(s => s.weekNumber === N - 1 && !isRest(s));
  const prevIdx = prevWeek.map(s => s.scheduledDate ? monIdx(dayOf(s.scheduledDate)) : (s.dayOfWeek + 6) % 7);
  const easeCandidate = pausedDays >= EASE_BACK_AFTER_DAYS && N > 1 && !input.trialCapped && prevWeek.length > 0;

  const shiftFor = (ease: boolean): { shift: number; returnMon: number | null } => {
    if (ease) {
      const returnMon = todayMon + (Math.min(...prevIdx) >= todayIdx ? 0 : 7 * DAY);
      return { shift: Math.max(0, returnMon + 7 * DAY - origMon), returnMon };
    }
    const targetMon = todayMon + (monIdx(firstDay) >= todayIdx ? 0 : 7 * DAY);
    return { shift: Math.max(0, targetMon - origMon), returnMon: null };
  };

  let ease = easeCandidate;
  let { shift, returnMon } = shiftFor(ease);
  let totalWeeksDelta = ease ? 1 : 0;

  if (input.raceDay != null) {
    // Weeks free between the plan's last week and race week, then weeks not generated yet.
    const ungenerated = input.generatedThroughWeek == null ? 0 : Math.max(0, input.totalWeeks - input.generatedThroughWeek);
    const lastPlanWeekMon = mondayOf(lastDay) + Math.max(0, input.totalWeeks - maxWeekMoved) * 7 * DAY;
    const roomWeeks = Math.max(0, Math.floor((mondayOf(input.raceDay) - lastPlanWeekMon) / (7 * DAY)));
    // The plan's end moves by the shift itself (a return week sits inside it, in the gap).
    const fit = (_e: boolean, s: number) => {
      const need = s / (7 * DAY);
      const deficit = Math.max(0, need - roomWeeks);
      return { deficit, absorb: Math.min(deficit, ungenerated) };
    };
    let f = fit(ease, shift);
    if (f.deficit > f.absorb && ease) {
      ease = false;
      ({ shift, returnMon } = shiftFor(false));
      f = fit(false, shift);
    }
    if (f.deficit > f.absorb) shift = Math.max(0, shift - (f.deficit - f.absorb) * 7 * DAY);
    totalWeeksDelta = (ease ? 1 : 0) - f.absorb;
  }

  const moveIds = shift > 0 ? toMove.map(s => s.id) : [];
  const skipIds = toMove.filter(s => !isRest(s) && dayOf(s.scheduledDate!) + shift < today).map(s => s.id);
  const stillDue = movedRuns.filter(s => !skipIds.includes(s.id))
    .sort((a, b) => dayOf(a.scheduledDate!) - dayOf(b.scheduledDate!));
  const firstSessionDay = ease && returnMon != null
    ? returnMon + Math.min(...prevIdx) * DAY
    : (stillDue.length ? dayOf(stillDue[0].scheduledDate!) + shift : null);
  // The week they carry on in: N, unless a race plan had to skip past it.
  const resumeWeek = ease || !stillDue.length ? N : stillDue[0].weekNumber;

  return {
    resumeWeek,
    shiftDays: Math.round(shift / DAY),
    moveIds,
    skipIds,
    easeBack: ease && returnMon != null ? { copyWeek: N - 1, returnMonday: returnMon } : null,
    totalWeeksDelta,
    firstSessionDay,
    pausedDays,
  };
}

const fmtDay = (t: number) =>
  new Date(t).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** What resuming will do, in the words both apps show on the Resume dialog. */
export function describeResume(o: ResumeOutcome, raceDay: number | null): string {
  if (o.resumeWeek == null || o.firstSessionDay == null) return "Your plan carries on from today.";
  const parts: string[] = [];
  if (o.easeBack) {
    parts.push(`You've had ${Math.floor(o.pausedDays / 7)} weeks off, so you'll start with a lighter return week (a repeat of week ${o.easeBack.copyWeek}) from ${fmtDay(o.firstSessionDay)}, then carry on with week ${o.resumeWeek}.`);
  } else {
    parts.push(`Your plan picks up with week ${o.resumeWeek}, starting ${fmtDay(o.firstSessionDay)}, on your usual days.`);
  }
  if (o.skipIds.length > 0 && raceDay != null) {
    parts.push(`Your race on ${fmtDay(raceDay)} can't move, so ${o.skipIds.length} session${o.skipIds.length === 1 ? "" : "s"} from the weeks you missed will be skipped to keep race week in place.`);
  }
  return parts.join(" ");
}

type Plan = typeof trainingPlans.$inferSelect;

async function loadOwned(planId: string, userId: string): Promise<Plan | null> {
  const [plan] = await db.select().from(trainingPlans)
    .where(and(eq(trainingPlans.id, planId), eq(trainingPlans.userId, userId))).limit(1);
  return plan ?? null;
}

async function userTimeZone(userId: string): Promise<string | null> {
  const [u] = await db.select({ tz: users.timezone }).from(users).where(eq(users.id, userId)).limit(1);
  return u?.tz ?? null;
}

async function resumeInputs(plan: Plan, now: Date) {
  const tz = await userTimeZone(plan.userId);
  const rows = await db
    .select({ id: plannedWorkouts.id, scheduledDate: plannedWorkouts.scheduledDate, dayOfWeek: plannedWorkouts.dayOfWeek,
      isCompleted: plannedWorkouts.isCompleted, workoutType: plannedWorkouts.workoutType, weekNumber: weeklyPlans.weekNumber })
    .from(plannedWorkouts)
    .innerJoin(weeklyPlans, eq(plannedWorkouts.weeklyPlanId, weeklyPlans.id))
    .where(eq(plannedWorkouts.trainingPlanId, plan.id));
  const raceDay = plan.targetDate ? dayOf(new Date(plan.targetDate)) : null;
  const input: ResumeInput = {
    sessions: rows.map(r => ({ ...r, isCompleted: !!r.isCompleted, scheduledDate: r.scheduledDate ? new Date(r.scheduledDate) : null })),
    pausedDay: localDay(plan.pausedAt ? new Date(plan.pausedAt) : now, tz),
    today: localDay(now, tz),
    raceDay,
    totalWeeks: plan.totalWeeks,
    generatedThroughWeek: plan.generatedThroughWeek ?? null,
    trialCapped: plan.trialSessionCap != null,
  };
  return { input, raceDay };
}

export class PlanPauseError extends Error {
  constructor(message: string, public status = 400, public code = "plan_pause_error") { super(message); }
}

export async function pausePlan(planId: string, userId: string, reason?: string | null, now = new Date()) {
  const plan = await loadOwned(planId, userId);
  if (!plan) throw new PlanPauseError("Plan not found", 404, "not_found");
  if (plan.status === "paused") return { status: "paused", pausedAt: plan.pausedAt };
  if (plan.status !== "active") throw new PlanPauseError("Only an active plan can be paused", 409, "not_active");
  const pauseReason = reason && (PAUSE_REASONS as readonly string[]).includes(reason) ? reason : (reason ? "other" : null);
  await db.update(trainingPlans).set({ status: "paused", pausedAt: now, pauseReason } as any).where(eq(trainingPlans.id, planId));
  console.log(`[PlanPause] Plan ${planId} paused (${pauseReason ?? "no reason"})`);
  return { status: "paused", pausedAt: now };
}

export async function previewResume(planId: string, userId: string, now = new Date()) {
  const plan = await loadOwned(planId, userId);
  if (!plan) throw new PlanPauseError("Plan not found", 404, "not_found");
  if (plan.status !== "paused") throw new PlanPauseError("This plan isn't paused", 409, "not_paused");
  const { input, raceDay } = await resumeInputs(plan, now);
  const o = planResume(input);
  return {
    pausedDays: o.pausedDays,
    resumeWeek: o.resumeWeek,
    firstSessionDate: o.firstSessionDay != null ? new Date(o.firstSessionDay).toISOString() : null,
    easeBack: !!o.easeBack,
    skippedSessions: o.skipIds.length,
    message: describeResume(o, raceDay),
  };
}

export async function resumePlan(planId: string, userId: string, now = new Date()) {
  const plan = await loadOwned(planId, userId);
  if (!plan) throw new PlanPauseError("Plan not found", 404, "not_found");
  if (plan.status === "active") return { status: "active", message: "Your plan is already active." };
  if (plan.status !== "paused") throw new PlanPauseError("This plan isn't paused", 409, "not_paused");
  const { input, raceDay } = await resumeInputs(plan, now);
  const o = planResume(input);
  const N = o.resumeWeek;

  await db.transaction(async tx => {
    if (o.easeBack && N != null) {
      // Return week: renumber N… up one, then insert a copy of week N−1 as the new week N.
      await tx.update(weeklyPlans).set({ weekNumber: sql`${weeklyPlans.weekNumber} + 1` } as any)
        .where(and(eq(weeklyPlans.trainingPlanId, plan.id), gte(weeklyPlans.weekNumber, N)));
      const [prev] = await tx.select().from(weeklyPlans)
        .where(and(eq(weeklyPlans.trainingPlanId, plan.id), eq(weeklyPlans.weekNumber, N - 1))).limit(1);
      if (prev) {
        const { id: _pid, createdAt: _pc, ...prevRest } = prev;
        const [week] = await tx.insert(weeklyPlans).values({
          ...prevRest,
          weekNumber: N,
          weekDescription: `Return week: a lighter week to ease you back in after your break, before picking up week ${N}'s training again.`,
        }).returning();
        const prevWorkouts = await tx.select().from(plannedWorkouts).where(eq(plannedWorkouts.weeklyPlanId, prev.id));
        for (const w of prevWorkouts) {
          const { id: _id, createdAt: _c, ...rest } = w;
          const idx = w.scheduledDate ? monIdx(dayOf(new Date(w.scheduledDate))) : (w.dayOfWeek + 6) % 7;
          await tx.insert(plannedWorkouts).values({
            ...rest,
            weeklyPlanId: week.id,
            scheduledDate: new Date(o.easeBack.returnMonday + idx * DAY),
            isCompleted: false,
            completedRunId: null,
            sessionInstructionsId: null, // its own coaching plan, generated when opened
          });
        }
      }
    }
    if (o.moveIds.length > 0 && o.shiftDays > 0) {
      await tx.update(plannedWorkouts)
        .set({ scheduledDate: sql`${plannedWorkouts.scheduledDate} + make_interval(days => ${o.shiftDays})` } as any)
        .where(inArray(plannedWorkouts.id, o.moveIds));
    }
    if (o.skipIds.length > 0) {
      await tx.update(plannedWorkouts).set({ isCompleted: true }).where(inArray(plannedWorkouts.id, o.skipIds));
    }
    const ease = o.easeBack ? 1 : 0;
    await tx.update(trainingPlans).set({
      status: "active",
      pausedAt: null,
      pauseReason: null,
      scheduleShiftDays: (plan.scheduleShiftDays ?? 0) + o.shiftDays,
      currentWeek: N ?? plan.currentWeek,
      totalWeeks: plan.totalWeeks + o.totalWeeksDelta,
      generatedThroughWeek: plan.generatedThroughWeek != null ? plan.generatedThroughWeek + ease : null,
      enrichedThroughWeek: plan.enrichedThroughWeek != null && N != null && plan.enrichedThroughWeek >= N - 1
        ? plan.enrichedThroughWeek + ease : plan.enrichedThroughWeek,
      nextBlockAt: plan.nextBlockAt ? new Date(new Date(plan.nextBlockAt).getTime() + o.shiftDays * DAY) : null,
    } as any).where(eq(trainingPlans.id, plan.id));
  });

  const message = describeResume(o, raceDay);
  console.log(`[PlanPause] Plan ${planId} resumed after ${o.pausedDays} day(s): week ${N}, moved ${o.moveIds.length} by ${o.shiftDays} days, return week ${!!o.easeBack}, skipped ${o.skipIds.length}`);
  return {
    status: "active",
    resumeWeek: N,
    firstSessionDate: o.firstSessionDay != null ? new Date(o.firstSessionDay).toISOString() : null,
    easeBack: !!o.easeBack,
    skippedSessions: o.skipIds.length,
    message,
  };
}
