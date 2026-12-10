// Plans for runners whose goal isn't a race: health & wellbeing (lose weight, improve fitness,
// improve endurance, injury recovery, their own health goal) and consistency (run N times a week).
//
// Marné (2026-11-30) saved a "lose weight" goal, then had to pick a race on the plan screen
// ("What are you training for?" only offered 5K…Ultra), so she got a 10K/40:00 plan and the AI
// never knew she wanted to lose weight. The plan screen now offers the same goal types as
// Create Goal. A health or consistency plan has no distance or target time; its goal is saved
// as a normal goal (so the Goals screen tracks it and later blocks can read it), and its
// optional target date sets the plan length the way a race date does (plan-goal-match.ts).

import type { goals } from "@shared/schema";

type Goal = typeof goals.$inferSelect;

/** Plan goal types with no race distance. */
export const WELLBEING_PLAN_TYPES = [
  "lose_weight",
  "general_fitness",
  "build_endurance",
  "injury_comeback",
  "consistency",
] as const;
export type WellbeingPlanType = (typeof WELLBEING_PLAN_TYPES)[number];

export function isWellbeingPlanType(goalType: string | null | undefined): goalType is WellbeingPlanType {
  return (WELLBEING_PLAN_TYPES as readonly string[]).includes(String(goalType ?? ""));
}

/** The health targets the Create Goal screen offers, and the plan type each means. */
const HEALTH_TARGET_PLAN_TYPE: Record<string, WellbeingPlanType> = {
  "lose weight": "lose_weight",
  "improve fitness": "general_fitness",
  "improve endurance": "build_endurance",
  "injury recovery": "injury_comeback",
};

/** Plan type for a health target ("Lose weight" → lose_weight); the runner's own text → general_fitness. */
export function planTypeForHealthTarget(healthTarget: string | null | undefined): WellbeingPlanType {
  return HEALTH_TARGET_PLAN_TYPE[healthKey(healthTarget)] ?? "general_fitness";
}

/** "🩹 Injury Recovery" → "injury recovery" (older iOS builds saved the chip's emoji). */
function healthKey(healthTarget: string | null | undefined): string {
  return String(healthTarget ?? "").replace(/^[^a-z]+/i, "").trim().toLowerCase();
}

/** The wellbeing plan type a saved goal means, or null for race/distance goals. */
export function wellbeingPlanTypeForGoal(goal: Pick<Goal, "type" | "healthTarget">): WellbeingPlanType | null {
  const type = String(goal.type ?? "").toUpperCase();
  if (type === "CONSISTENCY") return "consistency";
  if (type === "HEALTH_WELLBEING") return planTypeForHealthTarget(goal.healthTarget);
  return null;
}

const PLAN_TYPE_TITLE: Record<WellbeingPlanType, string> = {
  lose_weight: "Lose weight",
  general_fitness: "Improve fitness",
  build_endurance: "Improve endurance",
  injury_comeback: "Injury recovery",
  consistency: "Run consistently",
};

/** Title for a goal the plan screen creates (the runner isn't asked for one). */
export function wellbeingGoalTitle(planType: WellbeingPlanType, healthTarget?: string | null, weeklyRunTarget?: number | null): string {
  if (planType === "consistency" && weeklyRunTarget && weeklyRunTarget > 0) {
    return `Run ${weeklyRunTarget} time${weeklyRunTarget === 1 ? "" : "s"} a week`;
  }
  const own = String(healthTarget ?? "").trim();
  if (own && !HEALTH_TARGET_PLAN_TYPE[healthKey(own)]) return own.slice(0, 80);
  return PLAN_TYPE_TITLE[planType];
}

export type WellbeingContextInput = {
  planType: WellbeingPlanType;
  goal: Goal | null;
  weeks: number;
  experienceLevel: string;
  isNovice: boolean;
  age: number;
  weightKg: number;
  bmi: number;
  daysPerWeek: number;
  /** The goal's target date when it is after this plan ends. */
  goalDateBeyondPlan: Date | null;
  /** The goal's target date when the plan runs to it. */
  goalDateInPlan: Date | null;
};

const RULES_FOR_EVERY_WELLBEING_PLAN = `Rules for this plan:
- There is no race, race distance or target time. Never mention a race, a race distance (5K, 10K…), race pace, peaking or a taper, and never schedule a time trial.
- Every session is a walk, a walk-run or a run that the app tracks with GPS and coaches live. Do NOT create standalone strength, mobility, yoga, cross-training or gym sessions: the app can only coach walking and running. Where strength or mobility helps, add a short optional routine (5–10 minutes, bodyweight) to the END of a session's instructions instead.
- Prescribe sessions by time on feet and effort ("easy, able to chat"), not by pace.
- End the plan at a clear, achievable milestone (e.g. "walk-run 30 minutes with 3-minute jogs", "run 20 minutes without stopping", "run 4 times a week for 3 weeks running") and state it in coachingProgrammeSummary.`;

/** The PLAN TYPE section of the plan prompt for a wellbeing plan. */
export function buildWellbeingGoalContext(input: WellbeingContextInput): string {
  const { planType, goal, weeks, experienceLevel, isNovice, age, weightKg, bmi, daysPerWeek } = input;
  const minor = age < 18;
  const ownTarget = goal?.healthTarget && !HEALTH_TARGET_PLAN_TYPE[healthKey(goal.healthTarget)] ? goal.healthTarget.trim() : null;
  const dateLine = input.goalDateInPlan
    ? `The runner's target date is ${input.goalDateInPlan.toDateString()}: this ${weeks}-week plan ends then.`
    : input.goalDateBeyondPlan
      ? `The runner's target date is ${input.goalDateBeyondPlan.toDateString()}, after this ${weeks}-week plan. This plan is the first phase towards it.`
      : "";

  let body: string;
  switch (planType) {
    case "lose_weight": {
      const startKg = goal?.startingWeightKg ?? weightKg;
      const targetKg = goal?.targetWeightKg ?? null;
      const weightLine = targetKg && startKg && targetKg < startKg
        ? `They want to go from about ${Math.round(startKg)} kg to ${Math.round(targetKg)} kg.`
        : "";
      body = `💪 WEIGHT LOSS / HEALTH GOAL — ${weeks}-WEEK PLAN
This runner is training to lose weight and get healthier, not to race. ${weightLine}
Coach it the way a coach would for weight loss:
- Consistency and total time moving each week matter most. Build the number of minutes per week steadily; intensity stays mostly easy (able to talk).
- Brisk walking counts and is the base for a ${experienceLevel} runner${bmi >= 30 ? " with a BMI over 30: keep impact low and build jogging slowly to protect knees, shins and ankles" : ""}. Progress from walking to walk-run to longer jogs only as fast as the load rules allow.
- One longer easy session a week (time on feet, not distance) is the anchor; the rest are shorter and comfortable.
- Explain in descriptions why the session helps (steady aerobic work, habit, joints getting used to impact), in plain words.
- Never promise a weight or a rate of weight loss, never give calorie numbers or diet plans${minor ? ", and never talk about calories, dieting or body image at all: this runner is under 18 — frame everything around energy, fitness and feeling good" : ""}. A short, general reminder that sleep, regular meals and water support training is fine.`;
      break;
    }
    case "build_endurance":
      body = `🏃 ENDURANCE GOAL — ${weeks}-WEEK PLAN
This runner wants to keep going for longer, not to race. The longest weekly session (time on feet) is the centrepiece and grows within the load rules; everything else is easy and supports it. ${isNovice ? "For a newcomer, endurance starts as walk-run: lengthen the jog intervals before lengthening the session." : "Mostly easy running, with occasional relaxed strides or a gentle steady section once the base is there."}`;
      break;
    case "injury_comeback": {
      const part = goal?.injuryBodyPart ? ` (${goal.injuryBodyPart}${goal.injurySeverity ? `, ${goal.injurySeverity}` : ""}${goal.injuryDate ? `, since ${goal.injuryDate}` : ""})` : "";
      body = `🩺 RETURN AFTER INJURY — ${weeks}-WEEK PLAN
This runner's goal is to come back safely from an injury${part}. Design what a sports physiotherapist and coach would jointly prescribe: walk-run first, gradual loading, no intensity work, and every session's instructions say what discomfort is acceptable, which symptoms mean stop, and what the next day should feel like.`;
      break;
    }
    case "consistency": {
      const target = goal?.weeklyRunTarget && goal.weeklyRunTarget > 0 ? goal.weeklyRunTarget : daysPerWeek;
      body = `📅 CONSISTENCY GOAL — ${weeks}-WEEK PLAN
This runner wants to make running a habit: ${target} session${target === 1 ? "" : "s"} a week, every week. Every session must be achievable on a tired day; keep most sessions short and easy so missing none is realistic, with one slightly longer session a week. Progress gently and keep it varied so it stays enjoyable.`;
      break;
    }
    default:
      body = `🌟 GENERAL FITNESS GOAL — ${weeks}-WEEK PLAN
This runner wants to get fitter and healthier${ownTarget ? ` — in their words: "${ownTarget}"` : ""}, not to race. A balanced, enjoyable plan: mostly easy sessions, one longer easy session a week, and ${isNovice ? "walk-run progressions until they can jog comfortably" : "a little relaxed variety (strides, a gentle steady section) once the base is there"}.`;
  }

  return [body, dateLine, RULES_FOR_EVERY_WELLBEING_PLAN].filter(Boolean).join("\n\n");
}

/** One line describing a wellbeing goal, for the "THE GOAL" section and the review pass. */
export function describeWellbeingGoal(planType: WellbeingPlanType, goal: Goal | null): string {
  const title = goal?.title && goal.title.trim() ? goal.title.trim() : PLAN_TYPE_TITLE[planType];
  return `${PLAN_TYPE_TITLE[planType]}${title !== PLAN_TYPE_TITLE[planType] ? ` ("${title}")` : ""} — no race, distance or target time`;
}

/** Race distance in km for the standard plan types, so an app's stale distance can't contradict the type. */
export function standardDistanceKm(goalType: string): number | null {
  switch (goalType) {
    case "5k": return 5;
    case "10k": return 10;
    case "half_marathon": return 21.1;
    case "marathon": return 42.2;
    default: return null;
  }
}
