/**
 * Training Plan AI Generator Service
 * 
 * Generates personalized training plans using OpenAI GPT-4.
 * Plans are tailored to user's fitness level, goals, and current training load.
 */

import { alignBpmInText } from "./plan-text-sync";
import { userHasHeartRateSource } from "./hr-source";
import { weeksToRace } from "./plan-goal-match";
import { trialWeeksToGenerate, isPlanCapped } from "./plan-trial-cap";
import { parseWeightKg } from "./utils/run-derivation";
import { firstNameOf } from "./utils/first-name";
import { db } from "./db";
import { trainingPlans, weeklyPlans, plannedWorkouts, users, runs, goals, connectedDevices, planAdaptations, sessionInstructions, coachingSessionEvents } from "@shared/schema";
import { eq, and, desc, gte, isNotNull, sql } from "drizzle-orm";
import { getCurrentFitness } from "./fitness-service";
import { HeartRateZones, ageFromDob, estimateMaxHR } from "./heart-rate-zones";
import { generateSessionInstructions } from "./session-coaching-service";
import { getRunnerProfile, runnerProfileBlock } from "./runner-profile-service";
import { generateOrientationCoachingPrompt } from "./orientation-session-service";
import { ensureOrientationFirst } from "./plan-orientation";
import { enrichWorkoutBlock, enrichmentSucceeded, getWorkoutIdsForPlanWeeks, markPlanEnrichedThroughWeek } from "./session-enrichment-service";
import { jsonrepair } from "jsonrepair";
import {
  levelBaseline, derivePaceAnchor, describeAnchor, anchorRunKm, anchorRunSecs, fmtDuration,
  buildLoadRulesPrompt, findLoadViolations, repairPlanLoad, isFixedSession, normaliseIntensity, recomputeWeekTotals,
  weekKm, continuousRunMin, longRunCeilingKm, explainLongerThanGoal, type LoadRuleOptions,
} from "./plan-quality";
import { planChat } from "./plan-ai";
import { reviewPlanText } from "./plan-review";
import { toStoredRegularSessions, readRegularSessions, regularSessionsPrompt, describeRegularSession } from "./plan-regular-sessions";
import { rewriteScheduleText } from "./plan-schedule-text";
import { fitToTrainingDays, trainingDaysPrompt, parseTrainingDays, weekOneTrainingDays, type TrainingDayPrefs } from "./plan-training-days";
import { isWellbeingPlanType, buildWellbeingGoalContext, describeWellbeingGoal, type WellbeingPlanType } from "./plan-wellbeing";

// ==================== TRAINING PLAN TEMPLATES ====================

interface WorkoutTemplate {
  dayOfWeek: number; // 0-6 (Sunday-Saturday)
  workoutType: string;
  intensity: string;
  description: string;
  instructions?: string;
  distance?: number;
  duration?: number;
  targetPace?: string;
  intervalCount?: number;
  intervalDistanceMeters?: number;
  intervalDurationSeconds?: number;
  // Per-phase coaching targets — used by session coaching engine
  restDurationSeconds?: number;       // walk/recovery phase duration
  intervalHeartRateMin?: number;      // work phase min HR bpm
  intervalHeartRateMax?: number;      // work phase max HR bpm
  restHeartRateMax?: number;          // recovery phase max HR bpm
  intervalTargetPace?: string;        // work phase pace "mm:ss"
  restTargetPace?: string;            // recovery phase pace "mm:ss"
  sessionGoal?: string; // "build_fitness", "develop_speed", "active_recovery", "endurance"
  sessionIntent?: string;
}

/**
 * Generate AI-powered training plan
 */
interface RegularSessionInput {
  name: string;
  dayOfWeek: number;   // 0=Sun … 6=Sat
  timeHour: number;
  timeMinute: number;
  distanceKm: number;
  countsTowardWeeklyTotal: boolean;
}

export interface InjuryInput {
  bodyPart: string;
  status: string; // "active" | "recovering" | "healed"
  notes?: string;
  injuryDate?: string; // ISO date string (e.g. "2026-05-08") — used to calculate weeks since injury
  isProstheticOrAFO?: boolean; // true if this is a prosthetic or orthotic device
  prostheticType?: string; // e.g., "carbon fiber AFO", "full prosthetic leg", etc.
}

/**
 * Calculate how many weeks to generate per block based on sessions/week.
 * Targets ~15 sessions per block — a sweet spot for quality, variety, and token budget.
 *
 *   2 sessions/week → 6-week block  (12 sessions)
 *   3 sessions/week → 5-week block  (15 sessions)
 *   4 sessions/week → 4-week block  (16 sessions)
 *   5 sessions/week → 3-week block  (15 sessions)
 *   6-7 sessions/week → 2-week block (12-14 sessions)
 */
export function getBlockSize(daysPerWeek: number): number {
  if (daysPerWeek <= 2) return 6;
  if (daysPerWeek === 3) return 5;
  if (daysPerWeek === 4) return 4;
  if (daysPerWeek === 5) return 3;
  return 2; // 6-7 days/week
}

// ─────────────────────────────────────────────────────────────────────────────
// NOVICE / RETURN-TO-RUN PROGRESSION GUARD
// A newcomer with no run history (0 km/week) was once given a 20 km/week
// "baseline" and a 5K plan that jumped from 3-min walk-run jogs straight to a
// 6 km continuous run in week 3. The prompt rules below stop the model doing
// that, and findProgressionViolations() checks the output deterministically —
// a violating plan is sent back to the model once for correction.
// ─────────────────────────────────────────────────────────────────────────────
const NOVICE_FITNESS_LEVELS = ["newcomer", "beginner", "novice"];

export function isNoviceFitnessLevel(level?: string | null): boolean {
  return !!level && NOVICE_FITNESS_LEVELS.includes(level.trim().toLowerCase());
}

/**
 * The apps only offer a kg weight field, but US users routinely type pounds into it
 * (e.g. "235" from a 5'10" runner → BMI 74). If the value is physiologically implausible
 * as kg but plausible as lb, treat it as lb.
 */
export function normaliseWeightKg(rawWeight: number, heightCm: number, unitConfirmed = false): number {
  return parseWeightKg(rawWeight, heightCm, unitConfirmed) ?? rawWeight;   // shared rule: utils/run-derivation.ts
}

const QUALITY_SESSION_TYPES = [
  "intervals", "tempo", "strides", "hill_repeats", "hills", "fartlek",
  "race_pace", "time_trial", "threshold", "progression_run",
];

/** Longest stretch of continuous running (minutes) a workout asks for. */
function longestContinuousRunMin(wo: any, paceMinPerKm: number): number {
  const type = String(wo.workoutType ?? "").toLowerCase();
  const sessionType = String(wo.sessionType ?? "").toLowerCase();
  if (type === "rest" || type === "orientation" || type === "walk" || sessionType === "walk") return 0;
  if (type === "walk_run" || type === "run_walk") return (Number(wo.intervalDurationSeconds) || 0) / 60;
  const durationSec = Number(wo.duration) || 0;
  if (durationSec > 0) return durationSec / 60;
  const km = Number(wo.distance) || 0;
  return km > 0 ? km * paceMinPerKm : 0;
}

/**
 * Deterministic progression checks for novice / injured athletes. Returns
 * human-readable violations (empty = OK), phrased so they can be fed back to the model.
 */
export function findProgressionViolations(
  weeks: any[],
  opts: { startingLongestRunMin: number; daysPerWeek: number; paceMinPerKm: number; runnerChoseDays?: boolean },
): string[] {
  const violations: string[] = [];
  let longestSoFar = opts.startingLongestRunMin;

  for (const week of weeks) {
    const weekNum = week.weekNumber;
    const workouts: any[] = Array.isArray(week.workouts) ? week.workouts : [];
    const allowed = Math.max(longestSoFar * 1.5, longestSoFar + 5);
    let weekMax = 0;

    for (const wo of workouts) {
      const type = String(wo.workoutType ?? "").toLowerCase();
      const mins = longestContinuousRunMin(wo, opts.paceMinPerKm);
      const label = `Week ${weekNum} "${wo.description ?? type}"`;
      if (mins > allowed + 0.5) {
        violations.push(
          `${label}: ~${Math.round(mins)} min of continuous running, but the longest continuous run so far is ~${Math.round(longestSoFar)} min — the most allowed this week is ${Math.round(allowed)} min. Use walk-run or a shorter time-based run.`,
        );
      }
      if (QUALITY_SESSION_TYPES.includes(type) && longestSoFar < 30) {
        violations.push(
          `${label}: '${type}' is not allowed until the athlete can run 30 minutes continuously (currently ~${Math.round(longestSoFar)} min).`,
        );
      }
      weekMax = Math.max(weekMax, mins);
    }

    longestSoFar = Math.max(longestSoFar, weekMax);
  }
  // The runner's own days win over the rest-day spacing (plan-training-days.ts).
  return opts.runnerChoseDays ? violations : [...violations, ...noviceSpacingViolations(weeks, opts.daysPerWeek)];
}

// ── Rest days for novice / return-to-run plans ──────────────────────────────
// ≤3 days/week: never two days in a row. 4 days/week: one back-to-back pair per week at
// most and never three in a row — "a rest day after every session" can't fit 4 sessions
// into 7 days once Sunday → Monday counts, so no model could pass it (Damion's re-runs,
// 2026-10-21) and the plan shipped with the violations. Sunday → Monday always counts.
const spacingOffset = (wo: any) => (((Number(wo.dayOfWeek) || 0) % 7) + 6) % 7; // 0=Mon … 6=Sun
const spacingDay = (offset: number) => (offset === 6 ? 7 : offset + 1);

function noviceSpacingViolations(weeks: any[], daysPerWeek: number): string[] {
  if (daysPerWeek > 4) return [];
  const days = new Set<number>();
  weeks.forEach((week, wi) => {
    for (const wo of week.workouts ?? []) {
      if (String(wo.workoutType ?? "").toLowerCase() !== "rest") days.add(wi * 7 + spacingOffset(wo));
    }
  });
  const out: string[] = [];
  const pairsInWeek = new Map<number, number>();
  for (const d of [...days].sort((a, b) => a - b)) {
    if (!days.has(d - 1)) continue;
    const wi = Math.floor(d / 7);
    const weekNum = weeks[wi]?.weekNumber ?? wi + 1;
    const crossesWeek = d % 7 === 0;
    if (daysPerWeek <= 3) {
      out.push(crossesWeek
        ? `Week ${weekNum}: Monday session follows the previous Sunday session — leave a rest day between sessions.`
        : `Week ${weekNum}: sessions on consecutive days — leave a rest day between sessions.`);
    } else if (days.has(d - 2)) {
      out.push(`Week ${weekNum}: three sessions in a row — at most two days running back to back.`);
    } else {
      pairsInWeek.set(wi, (pairsInWeek.get(wi) ?? 0) + 1);
      if (pairsInWeek.get(wi)! > 1) out.push(`Week ${weekNum}: more than one pair of back-to-back sessions — at most one per week, with a rest day either side.`);
    }
  }
  return [...new Set(out)];
}

// Standard rest-day patterns (0=Mon): every one leaves a rest day before the next week starts.
const SPACING_PATTERNS: Record<number, number[]> = { 1: [5], 2: [1, 5], 3: [1, 3, 5], 4: [1, 3, 5, 6] };

/** Last line of defence: move sessions until the spacing rule holds — single moves first, then
 *  a standard pattern for any week still in breach (keeping the session order). Week 1 sessions
 *  only move later: earlier days may already have passed. Returns what moved. */
export function repairNoviceSpacing(weeks: any[], daysPerWeek: number): string[] {
  const moved: string[] = [];
  const DAY = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const running = (week: any) => (week.workouts ?? []).filter((wo: any) => String(wo.workoutType ?? "").toLowerCase() !== "rest");
  const score = () => noviceSpacingViolations(weeks, daysPerWeek).length;

  const singleMoves = () => {
    for (let guard = 0; guard < 24 && score() > 0; guard++) {
      const before = score();
      let best: { wo: any; to: number; after: number } | null = null;
      weeks.forEach((week, wi) => {
        const sessions = running(week);
        for (const wo of sessions) {
          const from = spacingOffset(wo);
          const taken = new Set(sessions.filter((o: any) => o !== wo).map(spacingOffset));
          for (let to = 0; to <= 6; to++) {
            if (to === from || taken.has(to) || (wi === 0 && to < from)) continue;
            const original = wo.dayOfWeek;
            wo.dayOfWeek = spacingDay(to);
            const after = score();
            wo.dayOfWeek = original;
            if (after < before && (!best || after < best.after)) best = { wo, to, after };
          }
        }
      });
      if (!best) return;
      const b = best as { wo: any; to: number; after: number };
      moved.push(`"${b.wo.description ?? b.wo.workoutType}" → ${DAY[b.to]}`);
      b.wo.dayOfWeek = spacingDay(b.to);
    }
  };

  // Standard pattern for one week, if week 1's sessions would only move later.
  const applyPattern = (wi: number): boolean => {
    const week = weeks[wi];
    const sessions = running(week).sort((x: any, y: any) => spacingOffset(x) - spacingOffset(y));
    const pattern = SPACING_PATTERNS[sessions.length];
    if (!pattern || sessions.every((wo: any, i: number) => spacingOffset(wo) === pattern[i])) return false;
    if (wi === 0 && sessions.some((wo: any, i: number) => pattern[i] < spacingOffset(wo))) return false;
    sessions.forEach((wo: any, i: number) => { wo.dayOfWeek = spacingDay(pattern[i]); });
    moved.push(`Week ${week.weekNumber ?? wi + 1} → ${pattern.map(d => DAY[d]).join("/")}`);
    return true;
  };

  singleMoves();
  // Weeks still in breach (a cross-week breach names the later week — try it, then the week
  // before, then the week after), then single moves again: fixing week 2 can free week 1's options.
  for (let guard = 0; guard < weeks.length * 2 && score() > 0; guard++) {
    const weekNums = noviceSpacingViolations(weeks, daysPerWeek)
      .map(v => Number(v.match(/^Week (\d+)/)?.[1]))
      .filter(n => Number.isFinite(n));
    const wi = weeks.findIndex(w => Number(w.weekNumber) === weekNums[0]);
    if (wi < 0) break;
    if (!applyPattern(wi) && !(wi > 0 && applyPattern(wi - 1)) && !(wi + 1 < weeks.length && applyPattern(wi + 1))) break;
    singleMoves();
  }
  return moved;
}

/** Prompt section for novice / injured athletes — shared by block 1 and later blocks. */
function buildProgressionSafetyRules(opts: {
  isNovice: boolean;
  hasInjury: boolean;
  daysPerWeek: number;
  longestContinuousRunMin: number;
  targetDistance: number;
  runnerChoseDays?: boolean;
}): string {
  const who = opts.isNovice && opts.hasInjury
    ? "a newcomer to running who is also recovering from injury"
    : opts.isNovice ? "a newcomer to running" : "returning to running from injury";
  const longest = Math.round(opts.longestContinuousRunMin);
  return `━━━ BEGINNER / RETURN-TO-RUNNING PROGRESSION RULES (MANDATORY) ━━━━━━━━━━

This athlete is ${who}. These rules OVERRIDE the plan-type guidance above. Plans that break them are rejected and sent back.
1. Prescribe by TIME, not distance, until the athlete can run 30 minutes continuously: use "walk_run" sessions (intervalCount + intervalDurationSeconds + restDurationSeconds), or a continuous easy run with "duration" in seconds and "distance": null.
2. The longest CONTINUOUS running stretch (a walk_run run interval, or a whole continuous run) may grow by at most 50% or 5 minutes (whichever is larger) per week, measured against the longest prescribed so far. The longest continuous run so far is ~${longest} min. Never jump from walk-run straight to a long continuous run.
3. No intervals, tempo, hills, strides, fartlek, race-pace or time trials until the athlete has completed 30 minutes of continuous easy running.
4. Total weekly running time grows by no more than ~20–25% week to week. A deload week reduces BOTH total time AND the longest continuous stretch — it must not contain the block's longest run.
5. Keep every session (including walk breaks) to 45 minutes or less until the athlete can run 30 minutes continuously.${opts.daysPerWeek <= 4 && !opts.runnerChoseDays ? `
6. ${opts.daysPerWeek <= 3 ? "Never schedule sessions on consecutive days — always leave a rest day between sessions" : "At most ONE pair of back-to-back days per week (e.g. Sat + Sun) and never three days in a row; every other session has a rest day either side"} (Sunday → Monday across weeks counts).` : ""}${opts.isNovice && opts.targetDistance > 0 && opts.targetDistance <= 10 ? `
7. No session may be longer than the goal distance (${opts.targetDistance}km) — running ${opts.targetDistance}km comfortably IS the goal; it comes at the end of the plan, not in the opening weeks.` : ""}
- Coach effort by feel (talk test / RPE), not heart-rate caps: deconditioned runners' heart rates run high even at a slow jog.`;
}

// ─────────────────────────────────────────────────────────────────────────────
// POST-GENERATION PLAN VALIDATOR
// Deterministic safety checks run after AI generation before DB insert.
// Catches structural errors, dangerous volume jumps, and impossible paces.
// ─────────────────────────────────────────────────────────────────────────────
interface ValidatePlanOptions {
  weeksToGenerate: number;
  daysPerWeek: number;
  weeklyMileageBase: number;
  hasActiveInjuries: boolean;
  goalType: string;
  targetDistance: number;
}

function validateGeneratedPlan(planData: any, opts: ValidatePlanOptions): void {
  const { weeksToGenerate, daysPerWeek, weeklyMileageBase, hasActiveInjuries, goalType, targetDistance } = opts;
  const warnings: string[] = [];
  const errors: string[] = [];

  if (!Array.isArray(planData.weeks)) {
    errors.push("planData.weeks is not an array");
  }

  const weeks: any[] = planData.weeks ?? [];

  // ── Structural checks ─────────────────────────────────────────────────────
  if (weeks.length !== weeksToGenerate) {
    warnings.push(`Week count mismatch: expected ${weeksToGenerate}, got ${weeks.length}`);
  }

  weeks.forEach((week: any, idx: number) => {
    const weekNum = week.weekNumber ?? idx + 1;
    const workouts: any[] = Array.isArray(week.workouts) ? week.workouts : [];

    if (workouts.length !== daysPerWeek) {
      warnings.push(`Week ${weekNum}: expected ${daysPerWeek} workouts, got ${workouts.length}`);
    }

    // ── Volume checks ──────────────────────────────────────────────────────
    const weekDistKm = parseFloat(week.totalDistance) || 0;

    if (idx > 0) {
      const prevWeekDistKm = parseFloat(weeks[idx - 1].totalDistance) || 0;
      if (prevWeekDistKm > 0) {
        const jumpPct = (weekDistKm - prevWeekDistKm) / prevWeekDistKm;
        // Flag single-week volume jumps over 30% (standard coaching 10% rule, relaxed to 30% for deload weeks and early build)
        if (jumpPct > 0.30) {
          warnings.push(`Week ${weekNum}: volume jumps ${Math.round(jumpPct * 100)}% from week ${weekNum - 1} (${prevWeekDistKm}km → ${weekDistKm}km) — exceeds 30% guideline`);
        }
      }
    }

    // Injured athletes: flag suspiciously high volume in early weeks
    if (hasActiveInjuries && idx < 2 && weekDistKm > 20) {
      warnings.push(`Week ${weekNum}: ${weekDistKm}km total volume may be too high for an athlete with active/recovering injuries in the early weeks`);
    }

    // ── Session-level checks ───────────────────────────────────────────────
    workouts.forEach((wo: any) => {
      const sessionKm = parseFloat(wo.distance) || 0;
      const type = (wo.workoutType ?? '').toLowerCase();

      // Session distance should not exceed total week distance
      if (sessionKm > weekDistKm && weekDistKm > 0) {
        warnings.push(`Week ${weekNum}, day ${wo.dayOfWeek}: session distance ${sessionKm}km exceeds week total ${weekDistKm}km`);
      }

      // Interval total sanity: intervalCount × intervalDistanceMeters should not exceed session distance
      if (wo.intervalCount && wo.intervalDistanceMeters) {
        const totalIntervalKm = (wo.intervalCount * wo.intervalDistanceMeters) / 1000;
        if (totalIntervalKm > sessionKm && sessionKm > 0) {
          warnings.push(`Week ${weekNum}, day ${wo.dayOfWeek}: interval total (${totalIntervalKm.toFixed(1)}km) exceeds session distance (${sessionKm}km)`);
        }
      }

      // Pace sanity: flag if targetPace implies speed < 3:00/km or > 15:00/km
      if (wo.targetPace && typeof wo.targetPace === 'string') {
        const paceMatch = wo.targetPace.match(/(\d+):(\d{2})\s*\/km/);
        if (paceMatch) {
          const paceSecs = parseInt(paceMatch[1]) * 60 + parseInt(paceMatch[2]);
          if (paceSecs < 180) {
            warnings.push(`Week ${weekNum}, day ${wo.dayOfWeek}: targetPace ${wo.targetPace} is faster than 3:00/km — likely incorrect`);
          }
          if (paceSecs > 900) {
            warnings.push(`Week ${weekNum}, day ${wo.dayOfWeek}: targetPace ${wo.targetPace} is slower than 15:00/km — likely incorrect`);
          }
        }
      }

      // Injured athletes: flag high-intensity sessions in early weeks
      if (hasActiveInjuries && idx < 2) {
        const highIntensityTypes = ['intervals', 'tempo', 'strides', 'hill_repeats', 'fartlek', 'race_pace', 'time_trial'];
        if (highIntensityTypes.includes(type)) {
          warnings.push(`Week ${weekNum}, day ${wo.dayOfWeek}: '${type}' session in week ${weekNum} may be inappropriate for an athlete with active/recovering injuries`);
        }
      }
    });
  });

  // Log all warnings
  if (warnings.length > 0) {
    console.warn(`[Plan Validation] ${warnings.length} warning(s) detected:`);
    warnings.forEach(w => console.warn(`  ⚠️  ${w}`));
  } else {
    console.log("[Plan Validation] ✅ All checks passed");
  }

  // Hard errors only for clearly corrupt structures
  if (errors.length > 0) {
    throw new Error(`[Plan Validation] Critical errors: ${errors.join('; ')}`);
  }
}

/** Session duration in whole seconds, or null (integer column — rejects NaN). */
function safeDurationSeconds(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

/**
 * A session's duration, or — when the AI left it out — the length of its rep/rest pattern.
 * OpenAI omitted "duration" on every walk-run of a newcomer's weight-loss plan (2026-11-30, even
 * the orientation, whose prompt gives 1200), so the apps showed "1.5 km" for time-on-feet sessions.
 */
function workoutDurationSeconds(workout: any): number | null {
  const given = safeDurationSeconds(workout?.duration);
  if (given != null) return given;
  const reps = Number(workout?.intervalCount);
  const work = Number(workout?.intervalDurationSeconds);
  const rest = Number(workout?.restDurationSeconds) || 0;
  if (!(reps > 0 && work > 0)) return null;
  return Math.round(reps * (work + rest));
}

/** Coerce AI week/workout fields to the types the DB insert expects. */
function coercePlanWeeks(weeks: any[]): any[] {
  return weeks.map((week: any) => ({
    ...week,
    weekNumber: parseInt(String(week.weekNumber), 10) || 1,
    totalDistance: parseFloat(String(week.totalDistance).replace(/[^\d.]/g, '')) || 0,
    workouts: Array.isArray(week.workouts) ? week.workouts.map((wo: any) => ({
      ...wo,
      // 0=Sun … 6=Sat, but the model sometimes writes 7 for Sunday. Left as-is: date maths wraps
      // it ((7 + 6) % 7 = Sunday) and both apps sort a week's workouts by dayOfWeek, where 7 keeps
      // Sunday last — 0 would list it first.
      dayOfWeek: parseInt(String(wo.dayOfWeek), 10) || 1,
      distance: parseFloat(String(wo.distance).replace(/[^\d.]/g, '')) || 0,
    })) : []
  }));
}

/** Send a plan back to the model with the progression violations it must fix. */
async function requestPlanCorrection(
  systemPrompt: string,
  userPrompt: string,
  previousJson: string,
  violations: string[],
  task: "plan-block-1-correction" | "plan-next-block-correction",
): Promise<any> {
  const res = await planChat({
    task,
    openaiModel: "gpt-4.1",
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
      { role: "assistant", content: previousJson },
      {
        role: "user",
        content: `This plan breaks the mandatory progression rules for this athlete:\n- ${violations.join("\n- ")}\n\nRevise the plan so every rule is satisfied — change only what is needed, keep the same JSON structure, week count and sessions per week. Return the complete corrected JSON.`,
      },
    ],
    temperature: 0.3,
    maxTokens: 32000,
  });
  if (res.choices[0].finish_reason === "length") throw new Error("Correction response truncated");
  const raw = (res.choices[0].message.content || "{}").replace(/```json\n?/g, "").replace(/\n?```/g, "").trim();
  try {
    return JSON.parse(raw);
  } catch {
    return JSON.parse(jsonrepair(raw));
  }
}

/**
 * Holds a non-novice plan to the load rules (plan-quality.ts): up to two correction rounds
 * with the model, then deterministic repair of whatever is still wrong. Returns the plan
 * fields to keep (the model may also revise its summary while correcting).
 */
async function enforceLoadRules(
  planData: any,
  rawJson: string,
  opts: LoadRuleOptions,
  systemPrompt: string,
  userPrompt: string,
  weeksToGenerate: number,
  tag: string,
): Promise<any> {
  let current = planData;
  let currentJson = rawJson;
  let violations = findLoadViolations(current.weeks, opts);
  for (let attempt = 1; attempt <= 2 && violations.length > 0; attempt++) {
    console.warn(`[${tag}] Load rules: ${violations.length} violation(s), correction ${attempt}/2:\n  ${violations.join('\n  ')}`);
    try {
      const corrected = await requestPlanCorrection(systemPrompt, userPrompt, currentJson, violations, tag === 'NextBlock' ? 'plan-next-block-correction' : 'plan-block-1-correction');
      if (!Array.isArray(corrected?.weeks) || corrected.weeks.length < weeksToGenerate) break;
      const correctedWeeks = coercePlanWeeks(corrected.weeks).slice(0, weeksToGenerate);
      correctedWeeks.forEach((w: any) => (w.workouts ?? []).forEach(normaliseIntensity));
      const remaining = findLoadViolations(correctedWeeks, opts);
      if (remaining.length >= violations.length) break;
      current = { ...current, ...corrected, weeks: correctedWeeks };
      currentJson = JSON.stringify(corrected);
      violations = remaining;
    } catch (err) {
      console.error(`[${tag}] Load-rule correction failed:`, err);
      break;
    }
  }
  if (violations.length > 0) {
    const repairs = repairPlanLoad(current.weeks, opts);
    const left = findLoadViolations(current.weeks, opts);
    console.warn(`[${tag}] Load rules: repaired ${repairs.length} item(s):\n  ${repairs.join('\n  ')}${left.length ? `\n  still flagged:\n  ${left.join('\n  ')}` : ''}`);
  } else {
    console.log(`[${tag}] Load rules: ✅ plan passes`);
  }
  recomputeWeekTotals(current.weeks, opts.easyPaceSecs);
  return current;
}

export async function generateTrainingPlan(
  userId: string,
  goalType: string, // 5k, 10k, half_marathon, marathon, ultra
  targetDistance: number, // km
  targetTime?: number, // seconds
  targetDate?: Date,
  experienceLevel: string = "intermediate", // beginner, intermediate, advanced
  daysPerWeek: number = 4,
  regularSessions: RegularSessionInput[] = [],
  firstSessionStart: string = "flexible",  // "today" | "tomorrow" | "flexible"
  durationWeeks?: number,  // user-selected plan duration (takes priority over targetDate)
  injuries: InjuryInput[] = [],
  userTimezone: string | null = null,  // IANA timezone e.g. "Pacific/Auckland"
  goalId: string | null = null,  // optional: fetch goal description/notes to personalise prompt
  overrideAge: number | null = null,  // demographics from Android (used if DB profile is missing)
  overrideGender: string | null = null,
  overrideHeight: number | null = null,  // cm
  overrideWeight: number | null = null,  // kg
  isPreEventPlan: boolean = false,  // true = experienced runner doing a pre-race sharpening block
  trialSessionCap: number | null = null,  // free trial: only this many sessions unlocked, no later blocks (plan-trial-cap.ts)
  trainingDayPrefs: TrainingDayPrefs | null = null  // the runner's own days (plan-training-days.ts)
): Promise<string> {
  try {
    // Get user profile
    const user = await db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    // ── Detect device connectivity and HR history ──
    const connectedDevice = await db
      .select()
      .from(connectedDevices)
      .where(eq(connectedDevices.userId, userId))
      .limit(1);
    const hasConnectedDevice = connectedDevice.length > 0;

    // Get current fitness
    const fitness = await getCurrentFitness(userId);

    // Get recent run history (last 90 days — wider window gives better baselines)
    const ninetyDaysAgo = new Date();
    ninetyDaysAgo.setDate(ninetyDaysAgo.getDate() - 90);

    const allRecentRuns = await db
      .select()
      .from(runs)
      .where(
        and(
          eq(runs.userId, userId),
          gte(runs.completedAt, ninetyDaysAgo)
        )
      )
      .orderBy(desc(runs.completedAt))
      .limit(100); // Fetch more to filter for GPS data
    
    // Filter: ONLY use runs from Ai Run Coach app (exclude all Garmin-synced activities)
    // Garmin synced runs have significantly less data and taint the AI analysis
    // We only use them for personal best tracking in My Data
    const aiRunCoachRuns = allRecentRuns.filter(r => {
      // Include runs that:
      // 1. Have NO externalSource (native Ai Run Coach runs)
      // 2. Have externalSource === 'airuncoach' (explicit Ai Run Coach source)
      // Exclude ALL runs where externalSource === 'garmin' (even with GPS data)
      return !r.externalSource || r.externalSource === 'airuncoach';
    });
    
    // Limit to maximum 30 runs for AI coaching plan analysis (within 90-day window)
    const recentRuns = aiRunCoachRuns.slice(0, 30);

    // ── Check if user has HR data in recent runs ──
    const runsWithHRData = recentRuns.filter(r => r.avgHeartRate && r.avgHeartRate > 0);
    const hasHRHistory = runsWithHRData.length >= 3; // At least 3 runs with HR data

    // Determine which HR zone scenario applies
    // No heart-rate source at all (no watch, no run with HR): effort targets only, no zones or
    // BPM on any session (server/hr-source.ts). A Strava link alone used to count as a "device".
    const hasHeartRateSource = await userHasHeartRateSource(userId);
    let hrZoneScenario: 'device' | 'history' | 'effort' = 'effort'; // Default to effort-based
    if (hasHeartRateSource && hasConnectedDevice && connectedDevice[0]?.deviceType !== 'strava') {
      hrZoneScenario = 'device';
    } else if (hasHeartRateSource && hasHRHistory) {
      hrZoneScenario = 'history';
    }

    // ── Starting point: weekly volume (last 30 days only to reflect current load) ──
    // Measured over the span the athlete has actually been recording (1–4 weeks), so a new
    // user's first runs aren't divided by four. With fewer than 3 runs the data is too thin to
    // stand alone, so it's combined with what their stated fitness level means
    // (plan-quality.ts LEVEL_BASELINES). No history at all: their own onboarding answer, else
    // the level — never an invented per-event figure (the old 20 km/week fallback put a
    // Regular runner whose longest run was 5 km onto 9–11 km long runs in weeks 1–2).
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const runsLast30 = recentRuns.filter(r => r.completedAt && new Date(r.completedAt) >= thirtyDaysAgo);
    const totalDistanceLast30 = runsLast30.reduce((sum, r) => sum + (anchorRunKm(r) || 0), 0);
    const isNovice = isNoviceFitnessLevel(experienceLevel) || isNoviceFitnessLevel(user[0]?.fitnessLevel);
    const level = levelBaseline(experienceLevel || user[0]?.fitnessLevel);
    const sparseHistory = runsLast30.length < 3;
    const observedWeeklyKm = (() => {
      if (runsLast30.length === 0) return 0;
      const oldest = Math.min(...runsLast30.map(r => new Date(r.completedAt!).getTime()));
      const weeks = Math.min(4, Math.max(1, (Date.now() - oldest) / (7 * 24 * 60 * 60 * 1000)));
      return totalDistanceLast30 / weeks;
    })();
    const profileWeeklyKm = Number(user[0]?.averageWeeklyMileage) || 0;
    const noHistoryBaselineKm = profileWeeklyKm > 0 ? profileWeeklyKm : level.weeklyKm;
    // Regular sessions (club runs) the runner told us they do every week are part of their
    // volume even when they don't all reach the app. Emma (2026-10) runs two 5 km club runs a
    // week; the ones recorded averaged ~4 km/week, which shrank her club runs to 3.5 km.
    const regularWeeklyKm = isNovice ? 0 : regularSessions
      .filter(r => r.countsTowardWeeklyTotal && Number(r.distanceKm) > 0)
      .reduce((sum, r) => sum + Number(r.distanceKm), 0);
    const historyBaselineKm = runsLast30.length === 0
      ? noHistoryBaselineKm
      : sparseHistory ? Math.max(observedWeeklyKm, isNovice ? 0 : level.weeklyKm) : observedWeeklyKm;
    const weeklyMileageBase = Math.max(historyBaselineKm, regularWeeklyKm);
    const baselineSource = (runsLast30.length === 0
      ? `no runs recorded in the app yet — starting point from their stated fitness level "${experienceLevel}"${profileWeeklyKm > 0 ? ` and their reported ${profileWeeklyKm} km/week` : ""}`
      : sparseHistory
        ? `only ${runsLast30.length} run${runsLast30.length === 1 ? "" : "s"} recorded in the last 30 days — combined with their stated fitness level "${experienceLevel}"`
        : `${runsLast30.length} runs recorded in the last 30 days`)
      + (regularWeeklyKm > historyBaselineKm ? ` — raised to the ${Math.round(regularWeeklyKm)} km/week of regular group runs they say they do` : "");
    // Best recent effort → estimated 5K and training-pace bands (null without a 3 km+ run).
    const paceAnchor = derivePaceAnchor(recentRuns);
    const hasActiveInjuries = injuries.some(i =>
      ['active', 'recovering', 'chronic'].includes(String(i.status).toLowerCase())
    );

    // ── Helper: parse a "M:SS/km" pace string into total seconds per km
    const parsePaceSecs = (pace: string | null | undefined): number | null => {
      if (!pace) return null;
      const parts = pace.replace(/\/km.*/, "").trim().split(":");
      if (parts.length !== 2) return null;
      const m = parseInt(parts[0], 10);
      const s = parseInt(parts[1], 10);
      if (isNaN(m) || isNaN(s)) return null;
      return m * 60 + s;
    };

    // ── Average pace across all recent runs with valid pace data
    const paceValues = recentRuns.map(r => parsePaceSecs(r.avgPace)).filter((v): v is number => v !== null);
    const avgPaceSecs = paceValues.length > 0 ? paceValues.reduce((a, b) => a + b, 0) / paceValues.length : null;
    const avgPaceStr = avgPaceSecs != null
      ? `${Math.floor(avgPaceSecs / 60)}:${String(Math.round(avgPaceSecs % 60)).padStart(2, "0")}/km`
      : null;

    // ── Best pace in any recent run
    const bestPaceSecs = paceValues.length > 0 ? Math.min(...paceValues) : null;
    const bestPaceStr = bestPaceSecs != null
      ? `${Math.floor(bestPaceSecs / 60)}:${String(Math.round(bestPaceSecs % 60)).padStart(2, "0")}/km`
      : null;

    // ── Runs closest to the goal distance (±20%) — e.g. 4–6km runs for a 5k goal
    const distanceTolerance = targetDistance * 0.20;
    // runs.distance is km (legacy rows > 200 are metres); runs.duration is seconds (legacy rows may be ms)
    const runKm = (r: any): number | null => r.distance ? (r.distance > 200 ? r.distance / 1000 : r.distance) : null;
    const runSecs = (r: any): number | null => r.duration ? (r.duration > 100000 ? r.duration / 1000 : r.duration) : null;
    // Health / consistency plans (plan-wellbeing.ts) have no goal distance.
    const wellbeingPlan = isWellbeingPlanType(goalType);
    const similarDistanceRuns = wellbeingPlan ? [] : recentRuns.filter(r => {
      const km = runKm(r);
      return km != null && Math.abs(km - targetDistance) <= distanceTolerance;
    });

    // Average time at goal distance (for e.g. "how long does this runner currently take to run 5km?")
    const goalDistanceTimes = similarDistanceRuns
      .map(r => runSecs(r))
      .filter((v): v is number => v !== null && v > 0);
    const avgTimeAtGoalDistanceSecs = goalDistanceTimes.length > 0
      ? goalDistanceTimes.reduce((a, b) => a + b, 0) / goalDistanceTimes.length
      : null;
    const avgTimeAtGoalDistanceStr = avgTimeAtGoalDistanceSecs != null
      ? `${Math.floor(avgTimeAtGoalDistanceSecs / 60)}:${String(Math.round(avgTimeAtGoalDistanceSecs % 60)).padStart(2, "0")}`
      : null;

    // Best time at goal distance
    const bestTimeAtGoalSecs = goalDistanceTimes.length > 0 ? Math.min(...goalDistanceTimes) : null;
    const bestTimeAtGoalStr = bestTimeAtGoalSecs != null
      ? `${Math.floor(bestTimeAtGoalSecs / 60)}:${String(Math.round(bestTimeAtGoalSecs % 60)).padStart(2, "0")}`
      : null;

    // ── Last 3 runs for baseline snapshot ──
    const last3Runs = recentRuns.slice(0, 3);
    let daysSpanBetweenFirstAndLatest: number | null = null;
    if (last3Runs.length >= 2) {
      const firstRunDate = new Date(last3Runs[last3Runs.length - 1].completedAt || 0);
      const latestRunDate = new Date(last3Runs[0].completedAt || 0);
      daysSpanBetweenFirstAndLatest = Math.floor(
        (latestRunDate.getTime() - firstRunDate.getTime()) / (1000 * 60 * 60 * 24)
      );
    }

    // Average data from last 3 runs (for coaching summary)
    const last3AvgData = last3Runs.length > 0 ? {
      count: last3Runs.length,
      avgDistanceKm: last3Runs.reduce((sum, r) => sum + (runKm(r) || 0), 0) / last3Runs.length,
      avgPace: last3Runs
        .map(r => parsePaceSecs(r.avgPace))
        .filter((v): v is number => v !== null)
        .reduce((a, b, _, arr) => a + b / arr.length, 0),
      avgHeartRate: last3Runs
        .filter(r => r.avgHeartRate && r.avgHeartRate > 0)
        .reduce((sum, r) => sum + (r.avgHeartRate || 0), 0) / Math.max(last3Runs.length, 1),
      daysSpan: daysSpanBetweenFirstAndLatest,
    } : null;

    // ── Fetch linked goal description/notes/event for extra personalisation ──
    let goalDescription: string | null = null;
    let goalNotes: string | null = null;
    let goalEventName: string | null = null;
    let goalEventLocation: string | null = null;
    let goalRaceDate: Date | null = null;
    let linkedGoalRecord: typeof goals.$inferSelect | null = null;
    if (goalId) {
      try {
        const goalRecord = await db.select().from(goals).where(eq(goals.id, goalId)).limit(1);
        if (goalRecord[0]) {
          linkedGoalRecord = goalRecord[0];
          goalDescription = goalRecord[0].description || null;
          goalNotes = goalRecord[0].notes || null;
          goalEventName = goalRecord[0].eventName || null;
          goalEventLocation = goalRecord[0].eventLocation || null;
          goalRaceDate = goalRecord[0].targetDate ? new Date(goalRecord[0].targetDate) : null;
        }
      } catch (goalErr) {
        console.warn(`[Training Plan] Could not fetch goal ${goalId} for prompt:`, goalErr);
      }
    }

    // ── Calculate BMI from user profile — fall back to Android/iOS-sent overrides if DB is empty ──
    // Guard against NaN from bad override strings (e.g. Number("") = 0, Number("abc") = NaN)
    const rawHeight = user[0]?.height || overrideHeight;
    const rawWeight = user[0]?.weight || overrideWeight;
    const userHeight = (rawHeight != null && !isNaN(Number(rawHeight)) && Number(rawHeight) > 0) ? Number(rawHeight) : 170;
    const enteredWeight = (rawWeight != null && !isNaN(Number(rawWeight)) && Number(rawWeight) > 0) ? Number(rawWeight) : 70;
    // Confirmed only when it is the profile's own value saved through the lb/kg toggle.
    const userWeight = normaliseWeightKg(enteredWeight, userHeight, !!user[0]?.weight && !!user[0]?.weightUnitConfirmed);
    if (userWeight !== enteredWeight) {
      console.log(`[Training Plan] Weight ${enteredWeight} is implausible as kg at ${userHeight}cm — treating as lb (${userWeight}kg)`);
    }
    const bmi = userWeight / ((userHeight / 100) ** 2);
    const bmiCategory = bmi < 18.5 ? 'underweight' : bmi < 25 ? 'normal' : bmi < 30 ? 'overweight' : 'obese';

    // ── Pace trend: compare oldest 3 vs newest 3 runs
    let paceTrend: string | null = null;
    if (paceValues.length >= 6) {
      const newestAvg = paceValues.slice(0, 3).reduce((a, b) => a + b, 0) / 3;
      const oldestAvg = paceValues.slice(-3).reduce((a, b) => a + b, 0) / 3;
      const diffSecs = oldestAvg - newestAvg; // positive = runner is getting faster
      if (diffSecs > 15) paceTrend = `improving (≈${Math.round(diffSecs)}s/km faster than 3 months ago)`;
      else if (diffSecs < -15) paceTrend = `declining (≈${Math.round(Math.abs(diffSecs))}s/km slower than 3 months ago)`;
      else paceTrend = "consistent";
    }

    // Calculate plan duration
    // Priority: durationWeeks (user-selected) > targetDate > default based on goal/experience
    let weeksUntilTarget = 0;
    if (durationWeeks && durationWeeks > 0) {
      weeksUntilTarget = durationWeeks;
    } else if (targetDate && targetDate instanceof Date && !isNaN(targetDate.getTime())) {
      // Counted from week 1's Monday so the race falls in the plan's last week (plan-goal-match.ts).
      const calculatedWeeks = weeksToRace(targetDate, userTimezone, firstSessionStart)
        ?? Math.ceil((targetDate.getTime() - Date.now()) / (7 * 24 * 60 * 60 * 1000));
      // Ensure result is a valid positive number, fallback to default if calculation failed
      weeksUntilTarget = (calculatedWeeks && calculatedWeeks > 0) ? calculatedWeeks : getPlanDuration(goalType, experienceLevel);
    } else {
      weeksUntilTarget = getPlanDuration(goalType, experienceLevel);
    }
    
    // Safety check: ensure weeksUntilTarget is a valid positive integer
    if (!Number.isInteger(weeksUntilTarget) || weeksUntilTarget <= 0) {
      weeksUntilTarget = getPlanDuration(goalType, experienceLevel);
    }

    // ── A race well beyond this plan is a long-term goal, not the plan's target ──
    // Runners keep a plan for 6–10 weeks, so a race months out (Karen: Great North Run 42 weeks
    // away, 2026-11-23) doesn't set the length or the peak (plan-goal-match.ts MAX_RACE_PLAN_WEEKS).
    // The plan names it as the motivation and sets a realistic goal for the end of its own weeks.
    const goalRaceWeeksAway = !targetDate && goalRaceDate && !isNaN(goalRaceDate.getTime())
      ? weeksToRace(goalRaceDate, userTimezone, firstSessionStart)
      : null;
    const isLongTermGoal = goalRaceWeeksAway != null && goalRaceWeeksAway > weeksUntilTarget;
    const longTermGoalNote = isLongTermGoal && !wellbeingPlan
      ? `LONG-TERM GOAL, NOT THIS PLAN'S TARGET: ${goalEventName || "the race"} is on ${goalRaceDate!.toDateString()}, ${goalRaceWeeksAway} weeks away, well beyond this ${weeksUntilTarget}-week plan. Mention it as the runner's motivation, but do NOT design this plan around the race: no race-specific peaking, no taper, no race-week sessions, and the plan does not need to reach ${targetDistance} km. Set the goal for the end of these ${weeksUntilTarget} weeks to what is realistic and safe from where the runner starts today (for a beginner, e.g. running 20–30 minutes without stopping), as the first step towards the race, and state that end-of-plan goal in coachingProgrammeSummary.`
      : "";
    
    // Rolling block: generate only a block of weeks now, rest generated later as the athlete progresses.
    // weeksUntilTarget is the FULL plan duration (stored in totalWeeks).
    // weeksToGenerate is how many weeks we actually ask OpenAI to produce in this call.
    const blockSize = getBlockSize(daysPerWeek);
    // Free trial: just enough weeks to hold the free sessions (the rest wait for AI Plans).
    const weeksToGenerate = trialSessionCap != null
      ? Math.min(blockSize, weeksUntilTarget, trialWeeksToGenerate(trialSessionCap, daysPerWeek))
      : Math.min(blockSize, weeksUntilTarget);
    const isRollingPlan = weeksUntilTarget > weeksToGenerate;

    console.log(`[Training Plan] Duration: durationWeeks=${durationWeeks}, targetDate=${targetDate}, calculated weeksUntilTarget=${weeksUntilTarget}, blockSize=${blockSize}, weeksToGenerate=${weeksToGenerate}`);

    // Calculate user age for HR zone calculations — fall back to Android/iOS-sent override if DOB not set.
    // Guard against NaN: an invalid DOB string (e.g. empty string, malformed date) causes
    // Math.floor(NaN) = NaN which propagates into maxHR → hrZoneMinBpm/hrZoneMaxBpm → Postgres
    // throws "invalid input syntax for type integer: NaN".
    const userAge = (() => {
      const fromDob = ageFromDob(user[0]?.dob);
      if (fromDob != null) return fromDob;
      // Fall back to client-sent age, then safe default
      const fallback = overrideAge && !isNaN(overrideAge) && overrideAge > 0 ? overrideAge : 30;
      return fallback;
    })();

    // Orientation: the AI prompt's ORIENTATION SESSION RULE makes the first workout the
    // orientation session. (A separate deterministic orientation insert used to live here —
    // it omitted the NOT NULL trainingPlanId, so it always failed after creating an empty
    // duplicate "Week 1" row, and it prescribed a Zone 3-4 tempo effort for brand-new runners.)
    // ── Max HR: the same estimator as enrichment and session coaching (heart-rate-zones.ts) ──
    const { maxHR, source: maxHRSource } = estimateMaxHR(recentRuns as any[], userAge);
    console.log(`[Training Plan] maxHR=${maxHR} (source: ${maxHRSource}, age=${userAge})`);

    // ── LTHR estimation for enhanced zone targeting ──
    const avgHrPaceData = recentRuns
      .filter(r => r.avgHeartRate && r.avgHeartRate > 0 && r.avgPace)
      .map(r => ({
        avgHR: r.avgHeartRate!,
        avgPaceSecs: (() => {
          if (!r.avgPace) return 0;
          const parts = r.avgPace.replace(/\/km.*/, '').trim().split(':');
          if (parts.length !== 2) return 0;
          return parseInt(parts[0]) * 60 + parseInt(parts[1]);
        })(),
      }));
    const estimatedLTHR = HeartRateZones.estimateLTHRFromHistory(avgHrPaceData, maxHR);

    // Build context for AI
    const context = {
      user: {
        name: user[0]?.name,
        gender: user[0]?.gender,
        age: userAge,
        height: userHeight,
        weight: userWeight,
        bmi: bmi.toFixed(1),
        bmiCategory,
        fitnessLevel: user[0]?.fitnessLevel || experienceLevel,
        maxHeartRate: maxHR,
        maxHeartRateSource: maxHRSource,
        estimatedLactateThresholdHR: estimatedLTHR,
      },
      deviceConnectivity: {
        hasConnectedDevice,
        deviceType: hasConnectedDevice ? connectedDevice[0]?.deviceType : null,
      },
      hrZoneScenario,
      hasHRHistory,
      fitness: fitness ? {
        ctl: fitness.ctl,
        atl: fitness.atl,
        tsb: fitness.tsb,
        status: fitness.status,
      } : null,
      last3Runs: last3AvgData,
      recentActivity: {
        totalRunsOnRecord: recentRuns.length,
        runsLast30Days: runsLast30.length,
        runsLast90Days: recentRuns.length,
        runsWithHRData: runsWithHRData.length,
        avgWeeklyDistance: weeklyMileageBase,
        avgPace: avgPaceStr || recentRuns[0]?.avgPace,
        bestPace: bestPaceStr,
        avgTimeAtGoalDistance: avgTimeAtGoalDistanceStr,
        bestTimeAtGoalDistance: bestTimeAtGoalStr,
        similarDistanceRunsFound: similarDistanceRuns.length,
        paceTrend,
      },
      goal: {
        type: goalType,
        distance: targetDistance,
        targetTime,
        targetDate: targetDate?.toISOString(),
        weeksAvailable: weeksUntilTarget,
      },
      preferences: {
        daysPerWeek,
        includeSpeedWork: !wellbeingPlan,
        includeHillWork: !wellbeingPlan,
        includeLongRuns: true,
      },
      regularSessions: regularSessions.length > 0 ? regularSessions.map(s => {
        const dayNames = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
        const time = `${String(s.timeHour).padStart(2,"0")}:${String(s.timeMinute).padStart(2,"0")}`;
        return {
          name: s.name,
          day: dayNames[s.dayOfWeek] ?? `Day ${s.dayOfWeek}`,
          time,
          distanceKm: s.distanceKm,
          countsTowardWeeklyTotal: s.countsTowardWeeklyTotal,
        };
      }) : undefined,
    };

    // hasRunHistory must be declared before runnerProfileSection uses it
    const hasRunHistory = recentRuns.length > 0;

    // Gender: prefer DB value, then Android override
    const userGender = user[0]?.gender || overrideGender || 'Not specified';

    // Progression guard inputs (novice / injured athletes) — see findProgressionViolations()
    const needsProgressionGuard = isNovice || hasActiveInjuries;
    const longestRecentRunMin = runsLast30.reduce((max, r) => Math.max(max, (anchorRunSecs(r) ?? 0) / 60), 0);
    // Non-novice: thin history is combined with the stated level, like the weekly volume above.
    const startingLongestRunMin = needsProgressionGuard
      ? (longestRecentRunMin > 0 ? longestRecentRunMin : isNovice ? 2 : 10)
      : sparseHistory ? Math.max(longestRecentRunMin, level.longestRunMin) : (longestRecentRunMin || level.longestRunMin);
    // Easy pace for time ↔ distance conversions: from the best recent effort when there is one.
    const easyPaceSecs = paceAnchor ? (paceAnchor.easy.min + paceAnchor.easy.max) / 2 : level.easyPaceSecs;
    const guardPaceMinPerKm = paceAnchor ? easyPaceSecs / 60 : avgPaceSecs ? Math.max(avgPaceSecs / 60, 5) : 9;
    const storedRegular = toStoredRegularSessions(regularSessions);
    const loadRuleOpts: LoadRuleOptions = {
      daysPerWeek,
      baselineWeeklyKm: weeklyMileageBase,
      startingLongestRunMin,
      easyPaceSecs,
      continuousCapable: !isNovice && !hasActiveInjuries && startingLongestRunMin >= 25,
      sparseHistory,
      longRunCeilingKm: longRunCeilingKm(targetDistance, experienceLevel || user[0]?.fitnessLevel),
      // Regular sessions arrive 0=Sun … 6=Sat; plan days are 1=Mon … 7=Sun.
      fixedSessions: regularSessions
        .filter(r => r.countsTowardWeeklyTotal && r.name)
        .map(r => ({ name: r.name, dayOfWeek: r.dayOfWeek === 0 ? 7 : r.dayOfWeek })),
      runnerChoseDays: !!trainingDayPrefs,
    };

    const walkRunOrientationRule = `🔑 ORIENTATION SESSION RULE (new users only):
Set the FIRST workout's workoutType to "orientation". For this athlete it is a gentle WALK-RUN calibration — NOT a continuous run.
- effortLabel: "orientation_calibration"
- distance: 2, duration: 1200, intervalCount: 6, intervalDurationSeconds: 60, restDurationSeconds: 120
- instructions: "Gentle walk-run to see how your body responds. Walk briskly for 5 minutes, then alternate 1 minute of very easy jogging with 2 minutes of walking. Walk whenever you need to — there is no target pace. Your coach will use today's data to set your personalised targets."`;

    // Build personalized runner profile section  
    const runnerProfileSection = `
Runner Profile (Personal Details):
- Name: ${firstNameOf(user[0]?.name) || 'Runner'}
- Gender: ${userGender}
- Age: ${userAge} years old
- Height: ${userHeight}cm
- Weight: ${userWeight}kg
- BMI: ${bmi.toFixed(1)} (${bmiCategory}) — tailor recovery and injury prevention strategies to this metric
- Fitness level: ${experienceLevel}
- Training days per week: ${daysPerWeek}
- Current fitness (CTL): ${fitness?.ctl || 'N/A'}
- Training status: ${fitness?.status || 'N/A'}
- Estimated max HR: ${maxHR} bpm (${maxHRSource === 'run history' ? 'derived from run history — use this for zone calculations' : 'Tanaka formula estimate — use run history data when available'})
${estimatedLTHR ? `- Estimated lactate threshold HR: ~${estimatedLTHR} bpm (derived from run history — use as anchor for Zone 3/4 boundary)` : ''}

${hasRunHistory ? `Recent Running History Summary:
- Total runs on record: ${recentRuns.length}
- Runs in last 30 days: ${runsLast30.length}
- Weekly mileage (last 30 days): ${weeklyMileageBase.toFixed(1)}km/week

Last 3 Run Sessions Snapshot:
- Number of recent sessions: ${last3AvgData?.count || 0}
- Average distance per run: ${last3AvgData ? last3AvgData.avgDistanceKm.toFixed(2) : '0'}km
- Average pace: ${last3AvgData ? Math.floor(last3AvgData.avgPace / 60) + ':' + String(Math.round(last3AvgData.avgPace % 60)).padStart(2, '0') : 'N/A'}/km
- Time span between sessions: ${last3AvgData?.daysSpan || 0} days

Pace Trend: ${paceTrend || 'Not enough data yet'}` : isPreEventPlan ? `IMPORTANT: This runner has NO previous run data recorded in this app — they are a NEW USER.
However, they have explicitly indicated this is a PRE-EVENT SHARPENING BLOCK, meaning they are already fully capable of the event distance and are using this app for the first time in the weeks leading up to their race.
DO NOT treat the absence of run data as evidence of low fitness. Instead:
- Assume the runner is race-ready and capable of the event distance right now
- Start at full training volume appropriate for their stated fitness level (${experienceLevel})
- Focus on race-pace conditioning, sharpening speed, and taper strategy
- Do NOT include baseline-building or "establish current fitness" sessions — they are already fit
- Use their stated fitness level (${experienceLevel}) and target time (if provided) to set all paces` : (() => {
  const isLongDistanceGoal = targetDistance > 10 || ['ultra', 'marathon', 'half_marathon', '10k'].includes(goalType);

  if (isLongDistanceGoal) {
    return `IMPORTANT: This runner has NO previous run data recorded in this app — they are NEW to this app only.
${isLongTermGoal
  ? `Build the OPTIMAL first ${weeksUntilTarget} weeks towards this ${targetDistance}km goal, whose race is ${goalRaceWeeksAway} weeks away. These weeks do not need to reach ${targetDistance}km: they START from where the athlete is today and progress as far as is safe within the STARTING POINT & LOAD RULES below.`
  : `Build the OPTIMAL plan for this ${targetDistance}km goal. Session distances and weekly volume must build to genuinely achieve the ${targetDistance}km goal within ${weeksUntilTarget} weeks — but they START from where the athlete is today and progress within the STARTING POINT & LOAD RULES below.`}
- ${weeklyMileageBase > 0 ? `Start at ~${Math.round(weeklyMileageBase)}km/week and build to meet the event requirements` : `This athlete is not currently running (0 km/week) — start from walk-run and build gradually (see the PROGRESSION RULES below)`}
- Paces will be set after their first session using real performance data — focus on session structure, not numeric targets

${(isNovice || hasActiveInjuries) ? walkRunOrientationRule : `🔑 ORIENTATION SESSION RULE (new users only):
Set the FIRST workout's workoutType to "orientation". This is a calibration run — NOT a full training session.
- effortLabel: "orientation_calibration"
- distance: 3–5km (comfortable, not exhausting)
- instructions: "Easy exploration run. Start at a comfortable pace and let it settle naturally over the first kilometre. Run the whole session at a conversational effort — you should be able to speak in full sentences throughout. Your coach will use your pace and heart rate data from today to calibrate all future session targets specifically to you."`}
- All other week 1-2 sessions: set workoutType and effortLabel as designed, but note in instructions that specific targets will appear once the orientation run is complete`;
  } else {
    return `IMPORTANT: This runner has NO previous run data recorded in this app.
${weeklyMileageBase > 0
  ? `Use their stated fitness level (${experienceLevel}) and the ${weeklyMileageBase.toFixed(0)}km/week baseline to set appropriate starting volume.`
  : `Their stated fitness level is ${experienceLevel} and they are not currently running (0 km/week, no previous runs). Start from walk-run — do NOT assume any existing running volume.`}
${wellbeingPlan ? "Build progressively toward the runner's goal described under PLAN TYPE." : `Build progressively toward the ${targetDistance}km goal.`}

${(isNovice || hasActiveInjuries) ? walkRunOrientationRule : `🔑 ORIENTATION SESSION RULE (new users only):
Set the FIRST workout's workoutType to "orientation". This is a calibration run.
- effortLabel: "orientation_calibration"
- distance: 2–3km (gentle, achievable)
- instructions: "Easy exploration run at a comfortable conversational pace. Your coach will use your data from this session to set your personalised training targets."`}`;
  }
})()}
`;

    // ── Goal context: a single, clean description of what this plan is for ──────
    // This replaces all the fragmented if/else prompt patches. GPT-4 already has
    // the coaching science for every goal type — we just need to tell it clearly
    // what kind of plan this is and let it apply that knowledge.
    const goalContext = (() => {
      const gt = goalType.toLowerCase().replace(/[^a-z0-9_]/g, '_');

      // ── Pre-event / sharpening block ──────────────────────────────────────────
      if (isPreEventPlan) {
        return `⚡ PRE-EVENT SHARPENING BLOCK — ${weeksUntilTarget} WEEKS TO RACE DAY
This athlete is already capable of completing ${targetDistance}km. They are ${weeksUntilTarget} weeks out from their event. This is NOT a build-up plan — it is a race-preparation block.
Apply your expert coaching knowledge for pre-race preparation at this distance:
- Weeks before the final taper (weeks 1–${Math.max(1, weeksUntilTarget - 2)}) should maintain near-full training load with confidence-building long runs and race-pace work
- Taper begins in the final 1-2 weeks: volume reduces but intensity quality sessions continue
- "Taper" means reducing FROM a high volume — long runs in week 1 must reflect a trained ${targetDistance}km athlete, not a beginner. A certified coach reviewing this plan should find the long runs and weekly volumes appropriate for ${targetDistance}km race preparation.
- Focus: race-pace confidence, lactate threshold sharpening, neuromuscular activation, and arriving at the start line fresh`;
      }

      // ── Health & wellbeing / consistency: no race (plan-wellbeing.ts) ─────────
      if (wellbeingPlan) {
        return buildWellbeingGoalContext({
          planType: goalType as WellbeingPlanType,
          goal: linkedGoalRecord,
          weeks: weeksUntilTarget,
          experienceLevel,
          isNovice,
          age: userAge,
          weightKg: userWeight,
          bmi,
          daysPerWeek,
          goalDateInPlan: targetDate ?? null,
          goalDateBeyondPlan: isLongTermGoal ? goalRaceDate : null,
        });
      }

      // ── Race months beyond this plan: the first phase towards it ───────────────
      if (isLongTermGoal) {
        return `🧭 FIRST PHASE TOWARDS A ${targetDistance}km RACE ${goalRaceWeeksAway} WEEKS AWAY — ${weeksUntilTarget}-WEEK PLAN
This plan is the first ${weeksUntilTarget} weeks of a long road to ${goalEventName || `a ${targetDistance}km race`}. It is not race preparation: build the aerobic base, running habit and confidence this runner needs to train for ${targetDistance}km later. Progress from where they are today within the load rules; no race-pace work, peaking or taper. End the plan at a clear, achievable milestone for a ${experienceLevel} runner, and say what it is.`;
      }

      // ── Ultra / extreme distance ───────────────────────────────────────────────
      if (gt === 'ultra' || gt === 'distance_ultra' || targetDistance > 42.2) {
        return `🏔️ ULTRA / LONG-DISTANCE RACE GOAL — ${targetDistance}km
Apply your coaching expertise for ultra-distance preparation. This is beyond standard road-racing principles. Key considerations your coaching knowledge prescribes for this event distance and timeline:
- Time-on-feet and fatigue resistance are the primary training adaptations required
- Peak long runs should approach a meaningful fraction of event distance — what a certified ultra coach would prescribe for ${targetDistance}km in ${weeksUntilTarget} weeks
- Back-to-back long run weekends are a core ultra training tool
- Easy-pace dominance with selective quality sessions
- Terrain and elevation-specific work if appropriate
Design the plan your expert coaching judgment says this athlete genuinely needs to complete ${targetDistance}km.`;
      }

      // ── Marathon ───────────────────────────────────────────────────────────────
      if (gt === 'marathon' || gt === 'distance_marathon' || (targetDistance > 38 && targetDistance <= 42.3)) {
        return `🏅 MARATHON GOAL — ${targetDistance}km
Apply your certified coaching expertise for marathon preparation. Your training science knowledge defines what adequate marathon training looks like for a ${experienceLevel} runner with ${weeksUntilTarget} weeks available. Key coaching principles you should apply: appropriate long run progression toward peak distances, weekly volume build and deload cycles, the correct balance of easy/threshold/long work, and a proper 2-3 week taper. A plan a certified IAAF running coach would consider adequate and appropriate for marathon preparation at this athlete's level.`;
      }

      // ── Half marathon ─────────────────────────────────────────────────────────
      if (gt === 'half_marathon' || gt === 'distance_half_marathon' || (targetDistance > 18 && targetDistance <= 22)) {
        return `🏅 HALF MARATHON GOAL — ${targetDistance}km
Apply your certified coaching expertise for half marathon preparation. Your training science knowledge defines what a proper half marathon training plan looks like — appropriate long run distances, weekly volume, lactate threshold development, and taper strategy for a ${experienceLevel} runner with ${weeksUntilTarget} weeks. A certified running coach reviewing this plan should find every session — especially the long runs and weekly volumes — to be appropriate and adequate half marathon preparation, not watered-down or beginner-level.`;
      }

      // ── 10km ──────────────────────────────────────────────────────────────────
      if (gt === '10k' || gt === 'distance_10k' || (targetDistance > 8 && targetDistance <= 13)) {
        return `🏅 10KM RACE GOAL — ${targetDistance}km
Apply your certified coaching expertise for 10km preparation. Your training science knowledge defines what a proper 10km training plan looks like: long runs should substantially exceed race distance to build the aerobic endurance base a fast 10km requires, lactate threshold work is central, and the plan should be appropriate for a ${experienceLevel} runner targeting a strong 10km performance in ${weeksUntilTarget} weeks.`;
      }

      // ── 5km ───────────────────────────────────────────────────────────────────
      if ((gt === '5k' || gt === 'distance_5k' || (targetDistance > 0 && targetDistance <= 8)) && isNovice && !isPreEventPlan) {
        return `🏅 5KM COMPLETION GOAL — ${targetDistance}km, ${experienceLevel.toUpperCase()} RUNNER
This athlete is new to running. The objective is to run ${targetDistance}km continuously and comfortably by the end of the plan — a couch-to-5K style progression from walk-run to continuous running — not 5km race performance. Do NOT apply VO2max, threshold or "long runs exceed race distance" principles. Build the habit, the tendons and the aerobic base; the longest continuous run should reach ${targetDistance}km only in the final weeks.${targetTime ? ' Any target time is a long-term aspiration — it must not drive this plan.' : ''}`;
      }
      if (gt === '5k' || gt === 'distance_5k' || (targetDistance > 0 && targetDistance <= 8)) {
        return `🏅 5KM RACE GOAL — ${targetDistance}km
Apply your certified coaching expertise for 5km performance. The 5km is a speed-endurance event requiring VO2max development, lactate threshold work, and neuromuscular sharpening. Long runs exceed race distance to build the aerobic base. Design the plan your coaching knowledge says is right for a ${experienceLevel} runner targeting a strong 5km in ${weeksUntilTarget} weeks.`;
      }

      // ── Custom race distance ───────────────────────────────────────────────────
      if (gt === 'custom' && targetDistance > 0) {
        return `🏅 CUSTOM RACE / DISTANCE GOAL — ${targetDistance}km
Apply your coaching expertise for this specific distance. There is no standard template for ${targetDistance}km — use your training science judgment to determine the appropriate long run distances, weekly volumes, session composition, and periodisation for this event within ${weeksUntilTarget} weeks. Think carefully about what distance-specific physiological demands this event requires and design accordingly.`;
      }

      // ── Improve speed / PB ────────────────────────────────────────────────────
      if (gt.includes('speed') || gt.includes('improve_speed') || gt.includes('faster')) {
        return `⚡ SPEED IMPROVEMENT / PERSONAL BEST GOAL
This athlete wants to run faster. Apply your coaching expertise for speed development: VO2max intervals, lactate threshold runs, strides, and neuromuscular development are the primary tools. Easy aerobic running provides the foundation. Session composition should shift progressively toward quality work as the plan progresses. Design what a certified coach would prescribe for meaningful speed improvement for a ${experienceLevel} runner in ${weeksUntilTarget} weeks.`;
      }

      // ── Build endurance ───────────────────────────────────────────────────────
      if (gt.includes('endurance') || gt.includes('build_endurance') || gt.includes('stamina')) {
        return `🏃 ENDURANCE BUILDING GOAL
This athlete wants to build their aerobic base and run farther. Apply your coaching expertise for endurance development: progressive long runs are the centrepiece, easy-pace aerobic running dominates (80%+ of volume), and weekly mileage builds progressively. Design a plan that meaningfully develops this athlete's endurance capacity over ${weeksUntilTarget} weeks — appropriate progressive long runs, easy-paced aerobic volume, and judicious introduction of aerobic threshold work.`;
      }

      // ── Lose weight / body composition ────────────────────────────────────────
      if (gt.includes('lose_weight') || gt.includes('weight') || gt.includes('body_composition')) {
        return `💪 WEIGHT LOSS / BODY COMPOSITION GOAL
This athlete is training primarily to lose weight and improve body composition. Apply your coaching expertise: frequent sessions (maximise caloric expenditure), a mix of longer easy runs (fat-burning aerobic zone) and moderate-intensity work, with progression in both distance and frequency over ${weeksUntilTarget} weeks. Consistency and sustainability matter more than maximum intensity. Design a plan a certified coach would prescribe for healthy, sustainable weight loss through running for a ${experienceLevel} runner.`;
      }

      // ── General fitness / maintain fitness ────────────────────────────────────
      if (gt.includes('fitness') || gt.includes('maintain') || gt.includes('general')) {
        return `🌟 GENERAL FITNESS / MAINTAIN FITNESS GOAL
This athlete wants to improve or maintain their overall running fitness. Apply your coaching expertise for fitness-focused training: a balanced mix of easy runs, moderate effort runs, and some quality work to maintain aerobic fitness and running economy. Design a sustainable, enjoyable plan that improves or maintains this athlete's fitness over ${weeksUntilTarget} weeks — not overly intense, but genuinely progressive and effective.`;
      }

      // ── Comeback from injury ──────────────────────────────────────────────────
      if (gt.includes('comeback') || gt.includes('injury') || gt.includes('return') || gt.includes('recovery')) {
        return `🩺 RETURN TO RUNNING / COMEBACK FROM INJURY
This athlete is returning to running after injury. Apply your coaching expertise for safe return-to-running: gradual progressive loading, run/walk intervals in early weeks if appropriate, no aggressive intensity work until base fitness is re-established, and careful monitoring of injury-affected areas. Design what a sports physiotherapist and coach would jointly prescribe for a safe, progressive return to full training over ${weeksUntilTarget} weeks.`;
      }

      // ── Consistency / habit building ──────────────────────────────────────────
      if (gt.includes('consistency') || gt.includes('habit')) {
        return `📅 CONSISTENCY / HABIT BUILDING GOAL
This athlete wants to establish a consistent running habit. Apply your coaching expertise: sessions should be achievable and confidence-building, volume progresses gradually to avoid burnout, and variety keeps the plan engaging. The priority is building the habit of regular running — design a plan that a ${experienceLevel} runner can stick to and feel good completing over ${weeksUntilTarget} weeks.`;
      }

      // ── Fallback for any unrecognised goal type ────────────────────────────────
      return `🏃 RUNNING GOAL: ${goalDescription || goalType}
Apply your coaching expertise to design the best plan for this athlete's stated goal. Use your judgment to determine the appropriate training philosophy, session composition, distances, and periodisation for this specific goal over ${weeksUntilTarget} weeks.`;
    })();

    // Generate plan with OpenAI
    // ── First session day ──────────────────────────────────────────────────
    // Tomorrow unless the runner chose "today" (2026-11-23, Daniel): a plan made late in the day
    // used to open with a session that same evening (Jade's 7 km long run at 17:07). "flexible"
    // lets the AI pick, but never today. Week-1 sessions before this day are dropped at save, so
    // on a Sunday with "tomorrow" week 1 is empty and the plan starts on Monday's week 2.
    const startsToday = String(firstSessionStart).toLowerCase() === "today";
    const userToday = userTimezone
      ? new Date(new Date().toLocaleDateString('en-CA', { timeZone: userTimezone }) + 'T00:00:00')
      : (() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; })();
    const todayDayIdx = userToday.getDay() === 0 ? 6 : userToday.getDay() - 1; // Mon=0 … Sun=6
    // On a Sunday with "tomorrow" nothing is left this week, so week 1 is next week (Mon–Sun):
    // weekShiftDays moves every date on a week, and plan details report that Monday as the
    // plan's start (routes.ts planWeekOneAnchor) so the apps count weeks from it too.
    const weekShiftDays = todayDayIdx + (startsToday ? 0 : 1) >= 7 ? 7 : 0;
    const firstAllowedDayIdx = weekShiftDays ? 0 : todayDayIdx + (startsToday ? 0 : 1);
    // Week 1 on the runner's days still ahead, plus the start day they picked (plan-training-days.ts).
    const weekOneDayPrefs = trainingDayPrefs
      ? weekOneTrainingDays(trainingDayPrefs, firstAllowedDayIdx + 1, ["today", "tomorrow"].includes(String(firstSessionStart).toLowerCase()))
      : undefined;
    const firstSessionDate = new Date(userToday);
    firstSessionDate.setDate(userToday.getDate() + (startsToday ? 0 : 1));
    const fmtDay = (d: Date) => d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
    const firstSessionRule = weekShiftDays
      ? `Week 1 starts tomorrow, ${fmtDay(firstSessionDate)}, and is a normal full week (Monday to Sunday). Every week's dayOfWeek values refer to that week.`
      : `The first workout must be on or after ${fmtDay(firstSessionDate)}${startsToday ? " (today — the runner chose to start today)" : " (tomorrow)"}. Week-1 days before that are unavailable: omit them, so week 1 may have fewer sessions than usual.${String(firstSessionStart).toLowerCase() === "flexible" ? " Within that, pick the best start day for this runner's schedule." : ""}`;

    const prompt = `═══════════════════════════════════════════════════════════════
COACHING COMMISSION — ${weeksUntilTarget}-WEEK PERSONALISED TRAINING PLAN
${isRollingPlan ? `BLOCK 1 OF ${Math.ceil(weeksUntilTarget / weeksToGenerate)} — WEEKS 1–${weeksToGenerate}` : ''}
═══════════════════════════════════════════════════════════════

You are designing a bespoke training plan for the athlete described below. You have full creative and technical authority as a coach — choose the training philosophy, session types, periodisation model, and pacing approach that YOU believe gives this specific athlete the best possible outcome. This is not a template to fill in. There is no prescribed methodology. You are the expert.
${isRollingPlan ? `
📋 ROLLING BLOCK PLAN: The full programme is ${weeksUntilTarget} weeks. You are generating Block 1 — weeks 1 to ${weeksToGenerate}. Subsequent blocks will be generated as the athlete progresses, incorporating their real performance data. Design this block knowing it is the opening phase of a ${weeksUntilTarget}-week journey. Establish the right physiological foundation and make explicit in your weekDescription fields what training phase each week belongs to (so subsequent blocks can continue the progression coherently).
` : ''}
━━━ PLAN TYPE & PRIMARY OBJECTIVE ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

${goalContext}

━━━ THE ATHLETE ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

${runnerProfileSection}
${hasHeartRateSource ? '' : `
Heart rate: this athlete has no heart-rate monitor. Never mention heart rate, BPM or HR zones in any description or instruction; describe effort instead (conversational, able to chat, RPE).
`}
━━━ THE GOAL ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

${wellbeingPlan ? `Goal: ${describeWellbeingGoal(goalType as WellbeingPlanType, linkedGoalRecord)}` : `Event: ${goalType.toUpperCase()} — ${targetDistance}km`}
${goalEventName ? `Event name: ${goalEventName}${goalEventLocation ? ` in ${goalEventLocation}` : ''}` : ''}
${goalDescription ? `Runner's description: ${goalDescription}` : ''}
${goalNotes ? `Runner's own notes: "${goalNotes}" — weave this context into your coaching language throughout the plan` : ''}
${targetDate ? `${wellbeingPlan ? "Target date" : "Race date"}: ${targetDate.toDateString()} (${weeksUntilTarget} weeks away)` : `Timeline: ${weeksUntilTarget} weeks`}
${longTermGoalNote}
${targetTime ? (() => {
  const goalPaceSecs = Math.round(targetTime / targetDistance);
  const goalPaceStr = `${Math.floor(goalPaceSecs / 60)}:${String(goalPaceSecs % 60).padStart(2, "0")}/km`;
  const currentPaceStr = avgPaceStr || "not yet established";
  const currentTimeStr = avgTimeAtGoalDistanceStr || "unknown";
  const hasActiveInjury = injuries && injuries.some(i =>
    ['active','recovering','ACTIVE','RECOVERING','chronic','CHRONIC'].includes(i.status)
  );
  if (hasActiveInjury) {
    return `Target finish time: ${Math.floor(targetTime / 60)}:${String(Math.round((targetTime % 60))).padStart(2,'0')} (${goalPaceStr} goal pace) — THIS IS THE LONG-TERM TARGET ONLY.
⚠️ Due to active/recovering injuries, DO NOT use this goal pace or historical paces to set session paces. See PACING RULES in the Health & Injury section. Use effort descriptors only.`;
  }
  return `Target finish time: ${Math.floor(targetTime / 60)}:${String(Math.round((targetTime % 60))).padStart(2,'0')} — equivalent to a ${goalPaceStr} goal pace
Current performance at ${targetDistance}km: ${avgTimeAtGoalDistanceSecs ? `averages ${currentTimeStr} (${currentPaceStr}/km)` : `extrapolate from average pace of ${currentPaceStr}`}
Apply your coaching expertise to determine appropriate training paces across all session types based on this athlete's current fitness and target goal.`;
})() : paceAnchor && !isPreEventPlan && targetDistance > 0 && paceAnchor.sourceKm >= targetDistance * 0.9 ? (() => {
  // Already covers the goal distance: a "completion" plan would aim at something they can do today.
  const projected = paceAnchor.est5kSecs * Math.pow(targetDistance / 5, 1.06);
  return `No target time set — but this athlete ALREADY runs ${paceAnchor.sourceKm.toFixed(1)} km (estimated current ${targetDistance}km ≈ ${fmtDuration(projected)}). Completing ${targetDistance}km is not the objective; running it faster and more comfortably is. Design for a realistic improvement over ${weeksUntilTarget} weeks (typically 3–6% for a runner at this level) and say what that target is in coachingProgrammeSummary.comment.`;
})() : `No target time set — design for goal completion and optimal performance at this athlete's current fitness level.`}

━━━ CURRENT PERFORMANCE DATA ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

${hasRunHistory ? `Run History (last 90 days — ${recentRuns.length} sessions):
- Weekly volume (last 30 days): ${weeklyMileageBase.toFixed(1)}km/week
- Sessions last 30 days: ${runsLast30.length}
${(() => {
  const hasActiveInjury = injuries && injuries.some(i =>
    ['active','recovering','ACTIVE','RECOVERING','chronic','CHRONIC'].includes(i.status)
  );
  const paceLines = [
    avgPaceStr  ? `- Average pace: ${avgPaceStr}/km` : null,
    bestPaceStr ? `- Best recent pace: ${bestPaceStr}/km` : null,
  ].filter(Boolean).join('\n');
  if (!paceLines) return '';
  return hasActiveInjury
    ? `${paceLines}\n⚠️ NOTE: These paces are background context only — DO NOT use them to anchor session paces. See PACING RULES in Health & Injury section.`
    : paceLines;
})()}
${paceTrend ? `- Pace trend: ${paceTrend}` : ''}
${fitness?.ctl ? `- Chronic Training Load (CTL): ${fitness.ctl}` : ''}
${fitness?.status ? `- Training status: ${fitness.status}` : ''}
${wellbeingPlan ? '' : similarDistanceRuns.length > 0 ? `
Performance at goal distance (${targetDistance}km — ${similarDistanceRuns.length} sessions found):
${avgTimeAtGoalDistanceStr ? `- Average completion time: ${avgTimeAtGoalDistanceStr}` : ''}
${bestTimeAtGoalStr ? `- Personal best: ${bestTimeAtGoalStr}` : ''}` : `
No recorded sessions at exactly ${targetDistance}km — extrapolate from average pace and weekly volume.`}
${paceAnchor ? `- ${describeAnchor(paceAnchor)}` : ''}` : isPreEventPlan ? `NEW TO THIS APP — no run history in this system. The athlete has confirmed this is a pre-event block; they are already race-capable. Do NOT interpret missing data as low fitness.` : `NEW TO THIS APP — no run history yet. Design a plan appropriate for a ${experienceLevel} runner ${wellbeingPlan ? "working towards the goal described under PLAN TYPE" : `targeting ${targetDistance}km`}. The adaptive coaching system will refine future plan adaptations as real performance data accumulates.`}
${targetDate ? `- ${wellbeingPlan ? "Target date" : "Race date"}: ${targetDate.toDateString()}` : ''}

━━━ SCHEDULE & LIFESTYLE ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Training sessions per week: ${daysPerWeek}${trainingDayPrefs ? trainingDaysPrompt(trainingDayPrefs, weekOneDayPrefs) : ""}
Today: ${fmtDay(userToday)} ${userToday.getFullYear()}
First session: ${firstSessionRule}
${regularSessions.length > 0 ? `
Fixed Sessions Already in This Athlete's Schedule:
${regularSessions.map(s => {
  const dayNames = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
  const time = `${String(s.timeHour).padStart(2,"0")}:${String(s.timeMinute).padStart(2,"0")}`;
  return `- "${s.name}": ${dayNames[s.dayOfWeek]} at ${time}, ${s.distanceKm}km — ${s.countsTowardWeeklyTotal ? `counts toward the ${daysPerWeek} sessions/week total (integrate a coached session on this day that matches its intensity/goal)` : `BLOCKED DAY — do NOT schedule any coached session on this day; this prevents double-running`}`;
}).join("\n")}
` : ""}
━━━ ATHLETE'S SESSION TYPE PREFERENCE ━━━━━━━━━━━━━━━━━━━━━━━━���

${user?.[0]?.defaultSessionType ? (() => {
  const prefType = user[0].defaultSessionType.toLowerCase();
  if (prefType === 'walk') {
    return `This athlete prefers WALKING as their primary session type. Design the plan with walking-dominant sessions in early weeks, then gradually introduce walk/run intervals and easy jogging only as fitness and recovery allow. Bias toward walking-based progressions throughout, especially in the foundation and base-building phases.`;
  } else if (prefType === 'interval') {
    return `This athlete prefers INTERVAL and speed-focused training. Integrate intervals and tempo work progressively, but always ensure adequate easy aerobic base weeks before introducing intensity.`;
  } else {
    return `This athlete prefers RUNNING as their primary session type (standard running focus).`;
  }
})() : 'No specific session type preference recorded.'}

━━━ HEALTH & INJURY CONTEXT ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

${injuries && injuries.length > 0 ? (() => {
  // Only include active/recovering/chronic injuries — healed injuries should not constrain the plan
  const activeInjuries = injuries.filter(i =>
    !['healed','HEALED'].includes(i.status)
  );

  if (activeInjuries.length === 0) {
    return 'No current injuries or health limitations reported.';
  }

  const hasActiveOrRecovering = activeInjuries.some(i =>
    ['active','recovering','ACTIVE','RECOVERING','chronic','CHRONIC'].includes(i.status)
  );

  const injuryLines = activeInjuries.map(i => {
    const statusLabel = i.status === 'recovering' || i.status === 'RECOVERING' ? 'Recovering' :
                       i.status === 'healed'     || i.status === 'HEALED'     ? 'Healed (recent)' :
                       i.status === 'chronic'    || i.status === 'CHRONIC'    ? 'Chronic/ongoing' :
                       i.status === 'active'     || i.status === 'ACTIVE'     ? 'Active (acute)' : i.status;

    let weeksSince = '';
    if (i.injuryDate) {
      const msElapsed = Date.now() - new Date(i.injuryDate).getTime();
      const weeks = Math.floor(msElapsed / (7 * 24 * 60 * 60 * 1000));
      const days  = Math.floor((msElapsed % (7 * 24 * 60 * 60 * 1000)) / (24 * 60 * 60 * 1000));
      weeksSince = weeks > 0
        ? ` — injured ${weeks} week${weeks > 1 ? 's' : ''} ago (${new Date(i.injuryDate).toDateString()})`
        : ` — injured ${days} day${days !== 1 ? 's' : ''} ago (${new Date(i.injuryDate).toDateString()})`;
    }

    const prostheticNote = i.isProstheticOrAFO && i.prostheticType ? `\n  PROSTHETIC/ORTHOTIC: ${i.prostheticType}` : '';
    return `- ${i.bodyPart}: ${statusLabel}${weeksSince}${i.notes ? `\n  Athlete notes: "${i.notes}"` : ''}${prostheticNote}`;
  }).join('\n');

  // Check if any active injuries involve prosthetics/AFOs
  const hasProsthetic = activeInjuries.some(i => i.isProstheticOrAFO === true);
  const prostheticInjuries = activeInjuries.filter(i => i.isProstheticOrAFO === true);

  const targetTimeStr = targetTime
    ? `${Math.floor(targetTime / 60)}:${String(Math.round(targetTime % 60)).padStart(2, '0')}`
    : 'not set';

  return `⚕️ ACTIVE HEALTH CONDITIONS — APPLY CONSERVATIVE TRAINING MODIFICATIONS

⚠️ IMPORTANT DISCLAIMER: This AI running coach provides training guidance only. Nothing in this plan constitutes medical advice, diagnosis, or treatment. The athlete should consult a qualified physiotherapist or sports medicine professional before starting any return-to-running program.

COACHING PRIORITY ORDER (higher priority always overrides lower):
1. SAFETY — Do not design sessions that risk re-injury or aggravate the condition
2. INJURY RECOVERY — Match loading to the athlete's current rehabilitation stage
3. GOAL ACHIEVEMENT — Work toward the performance target within the constraints of #1 and #2
4. PERFORMANCE OPTIMISATION — Fine-tune paces and intensity only once #1–3 are satisfied

${injuryLines}

${hasActiveOrRecovering ? `This athlete has active or recovering injuries. Apply conservative training modifications informed by general sports rehabilitation principles. The performance goal (${goalType.toUpperCase()} in ${targetTimeStr}) is the eventual end target — it must not drive the early weeks.

━━━ PACING RULES FOR INJURY-MODIFIED PLANS ━━━━━━━━━━━━━━━━━━━━

⛔ DO NOT use the athlete's historical running paces OR their target finish time to set session paces.
   The historical pace data (avg pace, best pace, goal pace) is provided as context about their background fitness ONLY.
   It has NO bearing on appropriate pacing during injury rehabilitation.

✅ ALL pacing in this plan must be expressed as effort descriptors — not specific minute/km targets.
   Use language like: "comfortable conversational pace", "gentle jog where you can speak in full sentences",
   "easy shuffle — no faster than feels totally comfortable", "brisk walk", "slow easy jog (RPE 2-3/10)".
   DO NOT write "5:50/km" or "6:30/km" or any pace target for walk/run sessions or early-stage running.

   Exception: Only once the injury section explicitly states the athlete is symptom-free and cleared for
   progression (typically week 3+ depending on injury), session descriptions may describe effort zones
   (e.g. "easy Zone 2 effort") but still avoid specific pace targets until the athlete is clearly recovered.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

For each injury, consider these dimensions when designing each week:

1. RECOVERY STAGE — How long ago did the injury occur? What is the typical recovery arc for this type of injury? Design sessions appropriate for where the athlete is right now, not where a healthy athlete would be at week 1 of a standard plan.

2. APPROPRIATE LOADING — What loading is reasonable at this stage? Consider whether walk-run intervals, reduced volume, modified session types, or complete rest days are needed and for how long before progression is warranted.

3. SESSIONS TO AVOID — Which session types (tempo, intervals, hills, strides, long runs) and surfaces should be avoided at this stage, and why? Exclude them from weeks where they are not appropriate.

4. PROGRESSION CRITERIA — What must the athlete experience symptom-free before advancing each week? State these explicitly in each weekDescription.

5. REGRESSION RULE — What symptoms or outcomes indicate the athlete should repeat or step back rather than progress?

Every session's "instructions" field must include: acceptable discomfort level during the run, symptoms that mean stop immediately, and expected next-day response. Keep this brief and specific.` : `This injury is healed or in late-stage recovery. Apply gradual progressive loading — prioritise confidence and tissue resilience before targeting performance metrics.`}

${hasProsthetic ? `

━━━ PROSTHETIC / ORTHOTIC DEVICE CONTEXT ━━━━━━━━━━

This athlete uses ${prostheticInjuries.map(i => i.prostheticType || 'a prosthetic/orthotic device').join(' and ')}.

COACHING CONTEXT — Apply Your Expertise:

Prosthetic and orthotic devices introduce unique biomechanical and physiological considerations:

• TERRAIN IMPACT — Surface type significantly affects prosthetic control, energy expenditure, and proprioceptive load. Smooth, predictable surfaces (pavement, track) are typically easier to manage than variable terrain. Apply your coaching knowledge to determine appropriate terrain progression based on this athlete's fitness level, confidence, and device type.

• ASYMMETRICAL LOADING — The non-prosthetic limb typically compensates and may fatigue differently than in typically-abled athletes. This fatigue can be proprioceptive, neuromuscular, or structural—not purely aerobic. When designing sessions, account for this asymmetry in your intensity distribution and recovery planning.

• PROSTHETIC-SPECIFIC FATIGUE — Sessions that are aerobically manageable may be neuromuscularly demanding due to prosthetic control. Consider this in your progression logic and session structure. The athlete's subjective recovery may not align with traditional training load metrics.

• SESSION MONITORING — Include practical monitoring cues in session instructions: awareness of fit/comfort, skin integrity, contralateral limb response, and proprioceptive control loss. These are coaching signals specific to prosthetic use.

• CONSERVATIVE INITIAL PROGRESSION — Prosthetic users typically benefit from slower initial progressions to establish confidence and allow neuromuscular adaptation. Apply your training science expertise to determine the appropriate conservative ramp-up for this athlete, considering their fitness level, device type, and recovery stage.

⚠️ SAFETY PRIORITY: Safety and prosthetic confidence must override performance targets in early plan phases. The athlete's goal (${goalType.toUpperCase()} in ${targetTimeStr}) is the eventual target—it must not drive early progression decisions.

Your coaching expertise should determine:
— What session types and structures best serve prosthetic users
— How to progress intensity and duration appropriately
— When terrain can be more variable
— How to balance performance goals with prosthetic adaptation
— What monitoring cues and safety parameters are most relevant` : ''}

⚠️ MANDATORY JSON OUTPUT: Include a "safetyDisclaimer" object (see output spec). The disclaimer text must explicitly state this plan is AI-generated training guidance, not medical advice.`;
})() : `No current injuries or health limitations reported.`}

${needsProgressionGuard ? buildProgressionSafetyRules({ isNovice, hasInjury: hasActiveInjuries, daysPerWeek, longestContinuousRunMin: startingLongestRunMin, targetDistance, runnerChoseDays: !!trainingDayPrefs }) : buildLoadRulesPrompt(loadRuleOpts, paceAnchor, baselineSource)}

━━━ WHAT TO DELIVER ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

WEEK-BY-WEEK PROGRESSION — THIS IS THE MOST IMPORTANT QUALITY STANDARD:
Every week MUST be distinct. No two weeks should have identical sessions, distances, or intensity distribution. A plan where week 1 looks the same as week 8 is not a coaching plan — it is a repeated template and is unacceptable.

Your plan must demonstrate clear progressive overload and phase structure. Specifically:
- Weekly volume (totalDistance) must increase progressively across the plan — each phase should build, with a scheduled deload week (volume drops ~20-30%) at a strategically appropriate point
${wellbeingPlan
  ? "- Sessions must evolve — longer jog intervals, longer sessions and more total minutes as the weeks go on, within the load rules; there is no race-specific phase"
  : "- Session types must evolve — early weeks establish aerobic base with easier sessions; middle weeks introduce and develop quality work; late weeks sharpen race-specific fitness"}
- Target paces within each session type should tighten progressively as the athlete's fitness improves
- Intensity distribution must shift across the plan — do not run the same mix of easy/tempo/interval sessions every week
${isRollingPlan
  ? `- This is Block 1 (weeks 1–${weeksToGenerate} of the full ${weeksUntilTarget}-week plan). End the block at a sensible phase transition point (e.g. end of base phase).${wellbeingPlan ? "" : " Do NOT include a taper in this block — taper weeks will appear in the final block."}`
  : isPreEventPlan
    ? `- PRE-EVENT BLOCK: apply the sharpening/taper structure your coaching expertise prescribes for a trained ${targetDistance}km athlete ${weeksUntilTarget} weeks from race day (detailed in the Plan Type section above)`
    : wellbeingPlan
      ? `- No taper: the final week reaches the plan's milestone (see PLAN TYPE)`
      : `- Final 1-2 weeks MUST taper — reduced volume and intensity to arrive at the event fresh`}

NON-NEGOTIABLE STRUCTURAL CONSTRAINTS:
- Generate EXACTLY ${weeksToGenerate} weeks — every single week must be fully listed, no skipping or summarising
- Each week must have EXACTLY ${daysPerWeek} workouts (after accounting for any blocked days)
- Respect all fixed session scheduling rules above
- Honour all injury/health limitations — a conservative safe plan is always better than one that causes re-injury

Return your complete coaching plan as JSON with this structure:
{
  "planName": "A descriptive name reflecting this athlete's specific plan and approach",
  "totalWeeks": ${weeksToGenerate},
  ${injuries && injuries.length > 0 ? `"safetyDisclaimer": {
    "medicalClearanceRequired": true,
    "prerequisiteChecks": [
      "List the specific conditions the athlete MUST meet before starting ANY session in this plan — e.g. pain level, swelling, functional tests",
      "Be specific to the actual injuries listed — not generic platitudes"
    ],
    "stopCriteria": [
      "List the specific symptoms or signs during a session that mean STOP immediately and do not continue",
      "Include both during-session and next-day warning signs"
    ],
    "progressionGates": [
      "List the criteria the athlete must pass symptom-free before moving from week to week"
    ],
    "disclaimer": "A clear, plain-language paragraph that the athlete reads before starting the plan — covering: the nature of their injury, why this plan has been designed the way it has, what they must check before each session, when to seek medical advice, and an acknowledgement that this AI-generated plan is not a substitute for professional physiotherapy assessment."
  },` : ''}
  "coachingProgrammeSummary": {
    "aiDeterminedFitnessLevel": "Your expert assessment of this athlete's actual fitness level based on all data provided",
    "coachingApproach": "1-2 sentences describing the training methodology/philosophy you have chosen for this athlete and why — if injuries are present, explicitly describe the rehabilitation-first approach and how it transitions to performance work",
    "comment": "A personalised paragraph assessing this athlete — what you see in their data, what you are targeting, and how the plan is designed to get them there",
    "keyMetrics": {
      "estimatedAveragePace": "This athlete's comfortable aerobic training pace based on current fitness (not a PR pace)",
      "estimatedWeeklyMileage": "Peak weekly volume this plan builds toward — not the starting volume",
      "focusAreas": ["3-4 specific focus areas tailored to this athlete and their goal"]
    }
  },
  "weeks": [
    {
      "weekNumber": 1,
      "weekDescription": "Brief description of this week's training focus and intent",
      "totalDistance": 25.0,
      "focusArea": "What physiological quality this week develops",
      "intensityLevel": "Overall intensity descriptor for this week",
      "workouts": [
        {
          "dayOfWeek": 1,
          "workoutType": "easy",
          "distance": 6.0,
          "effortLabel": "easy_aerobic",
          "targetPace": null,
          "intensity": "z2",
          "description": "Session name, personalised to this athlete and their goal — not a generic label",
          "instructions": "2-3 sentences — session purpose, what the athlete should focus on, and why this session matters at this stage of the plan"
        },
        {
          "dayOfWeek": 3,
          "workoutType": "tempo",
          "distance": 5.0,
          "effortLabel": "lactate_threshold",
          "targetPace": null,
          "intensity": "z3",
          "description": "Personalised session description",
          "instructions": "Specific coaching instructions for this athlete"
        },
        {
          "dayOfWeek": 5,
          "workoutType": "intervals",
          "distance": 5.0,
          "effortLabel": "vo2max_intervals",
          "targetPace": null,
          "intensity": "z5",
          "intervalCount": 6,
          "intervalDistanceMeters": 400,
          "intervalDurationSeconds": null,
          "restDurationSeconds": 90,
          "description": "Personalised session description",
          "instructions": "Specific coaching instructions for this athlete"
        },
        {
          "dayOfWeek": 6,
          "workoutType": "walk_run",
          "duration": 1800,
          "effortLabel": "aerobic_walk_run",
          "targetPace": null,
          "intensity": "z2",
          "intervalCount": 5,
          "intervalDurationSeconds": 180,
          "restDurationSeconds": 120,
          "sessionGoal": "build_fitness",
          "description": "Walk-run intervals — personalised to this athlete",
          "instructions": "Specific coaching instructions for this walk-run athlete"
        }
      ]
    }
  ]
}

OUTPUT NOTES:
- duration (seconds): required on every time-based session (walks, walk-runs, timed runs) and is the WHOLE session, warm-up and cool-down walking included — the app shows it as the session's length.
- workoutType: use any appropriate label — "easy", "walk_run", "tempo", "intervals", "long_run", "fartlek", "strides", "progression_run", "hill_repeats", "race_pace", "recovery", "time_trial", "back_to_back_long", "rehab_strength", or any coaching concept you choose. Use "rest" for rest days only. Novel session types are fully supported.
- effortLabel: REQUIRED on every non-rest session. Use any descriptive coaching label that captures the physiological intent — "easy_aerobic", "threshold", "race_pace", "hill_power", "neuromuscular_strides", "temperval", "fartlek_surges", or anything that fits. This is stored and used to assign precise numeric targets based on this runner's actual data.
- targetPace: always null — do NOT output specific pace values. Numeric targets are assigned after generation using the runner's real performance data. Guessing paces without real data produces unreliable results.
- intensity: the HR zone label (z1–z5). Set this based on the physiological demand of the session — not as a paired target with targetPace, since they will be aligned with real data later.
- For "walk_run" and "intervals" workoutTypes: you MUST include intervalCount, intervalDurationSeconds (for time-based) OR intervalDistanceMeters (for distance-based), and restDurationSeconds (recovery phase duration). These fields power the in-run AI coaching engine. Do NOT include intervalHeartRateMin/Max, intervalTargetPace, or restTargetPace — those will be set during enrichment.
- safetyDisclaimer: required when injuries are present — the "disclaimer" text must address the athlete directly and state this is AI training guidance, not medical advice.
- coachingApproach: name the methodology chosen (e.g. polarised, threshold-focused, time-on-feet) and why it suits this athlete.
- weekDescription: name the specific training phase — not generic phrases like "continue building fitness".
- estimatedWeeklyMileage: peak weekly volume, not starting volume.`;

    // Fetch AI runner profile for richer personalisation
    const aiRunnerProfile = (await getRunnerProfile(userId).catch(() => null))?.profile ?? null;

    const systemPromptContent = `You are an elite AI running coach with deep expertise in exercise physiology, training periodisation, injury prevention, and performance optimisation. You have coached athletes across all levels and distances — from first-time 5K runners to ultra marathon competitors.

You have broad knowledge of general sports rehabilitation principles and conservative return-to-running progressions. When injuries are present you apply conservative training modifications informed by those principles — but you are not a medical professional and nothing you produce constitutes medical advice.

You are NOT filling in a template. You make every coaching decision: training philosophy, session types, periodisation, pacing, and structure. Apply whatever methodology you genuinely believe is optimal for this specific athlete and goal.

When injuries are present, the coaching priority order is always: Safety → Injury recovery → Goal achievement → Performance optimisation.

Always respond with valid JSON only, no extra text.

App capabilities available in every session: real-time GPS pace/distance, live audio coaching cues, HR zone monitoring (when device connected), interval/lap tracking, pace deviation alerts, pre-run briefings, and adaptive plan adjustments based on completed session data.${runnerProfileBlock(aiRunnerProfile)}`;

    // Helper to call OpenAI — retries once with compact instructions if the first attempt is truncated
    const callOpenAI = async (compactMode = false): Promise<any> => {
      const userPrompt = compactMode
        ? prompt.replace(
            /- Instructions must be highly personalised[^\n]*/,
            '- Instructions: max 1 sentence — name the session type, target metric, and why this week. No padding.'
          )
        : prompt;

      const res = await planChat({
        task: "plan-block-1",
        openaiModel: "gpt-4.1",
        messages: [
          { role: "system", content: systemPromptContent },
          { role: "user",   content: userPrompt }
        ],
        temperature: 0.5,
        maxTokens: 32000,
      });

      const reason = res.choices[0].finish_reason;
      if (reason === 'length' && !compactMode) {
        console.warn(`[Training Plan] Response truncated on full mode — retrying in compact mode`);
        return callOpenAI(true);
      }
      if (reason === 'length' && compactMode) {
        throw new Error(`Training plan response truncated even in compact mode — plan is too large to generate in a single call. Consider reducing the number of weeks.`);
      }

      return res;
    };

    const response = await callOpenAI();

    let rawContent = response.choices[0].message.content || "{}";
    
    // Clean up the JSON response — remove markdown code blocks if present
    rawContent = rawContent.replace(/```json\n?/g, '').replace(/\n?```/g, '').trim();
    
    let planData: any;
    try {
      planData = JSON.parse(rawContent);
    } catch (parseError: any) {
      // First parse attempt failed — try jsonrepair which safely handles all common AI JSON issues
      // (unescaped quotes, trailing commas, missing brackets, unescaped newlines, etc.)
      console.warn("[Training Plan] Initial JSON parse failed, attempting jsonrepair recovery:", parseError.message);
      console.warn("[Training Plan] Raw content length:", rawContent.length);
      try {
        const repairedContent = jsonrepair(rawContent);
        planData = JSON.parse(repairedContent);
        console.log("[Training Plan] Successfully recovered malformed JSON using jsonrepair");
      } catch (repairError: any) {
        console.error("[Training Plan] jsonrepair recovery also failed:", repairError.message);
        throw new Error(`Invalid JSON from AI model: ${parseError.message}. jsonrepair recovery failed: ${repairError.message}`);
      }
    }

    // Validate and coerce plan data to ensure numeric fields are actually numbers
    if (!planData.weeks || !Array.isArray(planData.weeks)) {
      throw new Error("Invalid plan data: missing or invalid weeks array");
    }

    console.log(`[Training Plan] AI returned ${planData.weeks.length} weeks, expected ${weeksToGenerate} (block 1 of ${isRollingPlan ? Math.ceil(weeksUntilTarget / weeksToGenerate) : 1})`);

    // Coerce weeks data to correct types
    planData.weeks = coercePlanWeeks(planData.weeks);

    // Enforce exact week count — AI sometimes returns wrong number of weeks
    if (planData.weeks.length < weeksToGenerate) {
      // NEVER silently copy weeks — that produces identical sessions across the plan.
      throw new Error(
        `Training plan incomplete: AI returned ${planData.weeks.length} weeks but ${weeksToGenerate} were requested. ` +
        `This usually means the response was truncated — please try again.`
      );
    } else if (planData.weeks.length > weeksToGenerate) {
      console.warn(`[Training Plan] AI returned more weeks (${planData.weeks.length}) than requested (${weeksToGenerate}). Trimming.`);
      planData.weeks = planData.weeks.slice(0, weeksToGenerate);
    }

    // ── Novice / return-to-run progression guard ──────────────────────────
    // Deterministic check; a violating plan goes back to the model once with the
    // violations listed. We keep whichever version has fewer violations.
    if (needsProgressionGuard) {
      const guardOpts = { startingLongestRunMin, daysPerWeek, paceMinPerKm: guardPaceMinPerKm, runnerChoseDays: !!trainingDayPrefs };
      let violations = findProgressionViolations(planData.weeks, guardOpts);
      if (violations.length > 0) {
        console.warn(`[Training Plan] Progression guard: ${violations.length} violation(s) — requesting correction:\n  ${violations.join('\n  ')}`);
        try {
          const corrected = await requestPlanCorrection(systemPromptContent, prompt, rawContent, violations, 'plan-block-1-correction');
          if (Array.isArray(corrected?.weeks) && corrected.weeks.length >= weeksToGenerate) {
            const correctedWeeks = coercePlanWeeks(corrected.weeks).slice(0, weeksToGenerate);
            const remaining = findProgressionViolations(correctedWeeks, guardOpts);
            if (remaining.length < violations.length) {
              planData = { ...planData, ...corrected, weeks: correctedWeeks };
              violations = remaining;
            }
          }
        } catch (correctionErr) {
          console.error(`[Training Plan] Progression correction failed — keeping original plan:`, correctionErr);
        }
        if (violations.length > 0 && !trainingDayPrefs) {
          const moved = repairNoviceSpacing(planData.weeks, daysPerWeek);
          if (moved.length) console.warn(`[Training Plan] Progression guard: moved for rest days:\n  ${moved.join('\n  ')}`);
          violations = findProgressionViolations(planData.weeks, guardOpts);
        }
        if (violations.length > 0) {
          console.warn(`[Training Plan] Progression guard: ${violations.length} violation(s) remain:\n  ${violations.join('\n  ')}`);
        } else {
          console.log(`[Training Plan] Progression guard: ✅ corrected plan passes`);
        }
      }
    }

    // ── Load rules for everyone else (plan-quality.ts) ────────────────────
    planData.weeks.forEach((w: any) => (w.workouts ?? []).forEach(normaliseIntensity));
    if (!needsProgressionGuard) {
      planData = await enforceLoadRules(planData, rawContent, loadRuleOpts, systemPromptContent, prompt, weeksToGenerate, 'Training Plan');
    } else {
      recomputeWeekTotals(planData.weeks, guardPaceMinPerKm * 60);
    }
    // The runner's own days (plan-training-days.ts): sessions on exactly those days, long run on
    // its day, no two hard days back to back. Last, so no earlier repair moves them off.
    if (trainingDayPrefs) {
      const fitted = fitToTrainingDays(planData.weeks, trainingDayPrefs, wo => isFixedSession(wo, loadRuleOpts), weekOneDayPrefs, storedRegular);
      if (fitted.length) console.log(`[Training Plan] Training days ${trainingDayPrefs.days.join(",")}:\n  ${fitted.join("\n  ")}`);
      recomputeWeekTotals(planData.weeks, needsProgressionGuard ? guardPaceMinPerKm * 60 : easyPaceSecs);
      // The model wrote its text for the days it picked; sessions may have moved since.
      await rewriteScheduleText(planData.weeks, storedRegular, 'Training Plan');
    }
    await reviewPlanText(planData.weeks, {
      goal: wellbeingPlan
        ? `${describeWellbeingGoal(goalType as WellbeingPlanType, linkedGoalRecord)}${targetDate ? `, by ${targetDate.toDateString()}` : ""}`
        : `${goalType} (${targetDistance} km)${targetTime ? `, target ${fmtDuration(targetTime)}` : ", no target time"}${targetDate ? ` on ${targetDate.toDateString()}` : ""}`,
      fitnessLevel: experienceLevel,
      easyPaceSecs: needsProgressionGuard ? guardPaceMinPerKm * 60 : easyPaceSecs,
      regularSessions: regularSessions.map(r => `${r.name} (${["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"][r.dayOfWeek] ?? "?"})`),
    }, 'Training Plan');
    explainLongerThanGoal(planData.weeks, targetDistance, easyPaceSecs);

    // New runners: the first session they'll actually see is the orientation run (plan-orientation.ts).
    // Week-1 days already past are dropped at save time below, which used to drop the orientation too.
    if (!hasRunHistory && !isPreEventPlan) {
      const changed = ensureOrientationFirst(planData.weeks, {
        walkRun: needsProgressionGuard,
        isDropped: (weekNumber, dayOfWeek) => weekNumber === 1 && ((Number(dayOfWeek) || 1) + 6) % 7 < firstAllowedDayIdx,
      });
      if (changed) {
        console.warn(`[Training Plan] Orientation: ${changed}`);
        recomputeWeekTotals(planData.weeks, needsProgressionGuard ? guardPaceMinPerKm * 60 : easyPaceSecs);
      }
    }

    // Sanitise numeric fields before DB insert — Postgres rejects NaN for integer/real columns
    const safeTargetTime   = (targetTime != null && !isNaN(targetTime) && targetTime > 0) ? Math.round(targetTime) : null;
    const safeWeeklyMileage = (!isNaN(weeklyMileageBase) && weeklyMileageBase >= 0) ? weeklyMileageBase : 0;
    const safeDaysPerWeek   = (!isNaN(daysPerWeek) && daysPerWeek >= 1) ? Math.round(daysPerWeek) : 4;

    // nextBlockAt: start of the last week of this block (i.e. when we should generate the next batch)
    // This gives the app a week's lead time — next block is ready before the athlete needs it.
    const nextBlockAt: Date | null = (() => {
      if (!isRollingPlan) return null;
      const today = userTimezone
        ? new Date(new Date().toLocaleDateString('en-CA', { timeZone: userTimezone }) + 'T00:00:00')
        : new Date();
      const daysSinceMonday = today.getDay() === 0 ? 6 : today.getDay() - 1;
      const weekStart = new Date(today);
      weekStart.setDate(today.getDate() - daysSinceMonday);
      // Trigger generation at the start of the final week of this block
      const triggerDate = new Date(weekStart);
      triggerDate.setDate(weekStart.getDate() + (weeksToGenerate - 1) * 7);
      return triggerDate;
    })();

    // ═══════════════════════════════════════════════════════════════
    // POST-GENERATION VALIDATION — deterministic safety checks
    // These catch AI mistakes before anything gets written to the DB.
    // Warnings are logged but do NOT throw — we prefer a slightly-off
    // plan over a hard failure. Hard errors only for clearly corrupt data.
    // ═══════════════════════════════════════════════════════════════
    validateGeneratedPlan(planData, {
      weeksToGenerate,
      daysPerWeek,
      weeklyMileageBase,
      hasActiveInjuries,
      goalType,
      targetDistance,
    });

    // Extract safety disclaimer from AI output (present when injuries were provided)
    const safetyDisclaimerJson = planData.safetyDisclaimer
      ? JSON.stringify(planData.safetyDisclaimer)
      : null;

    // Create training plan in database — totalWeeks is the FULL plan duration
    const plan = await db
      .insert(trainingPlans)
      .values({
        userId,
        goalType,
        targetDistance: wellbeingPlan ? null : targetDistance,
        targetTime: safeTargetTime,
        targetDate,
        totalWeeks: weeksUntilTarget,  // full plan duration
        experienceLevel,
        weeklyMileageBase: safeWeeklyMileage,
        daysPerWeek: safeDaysPerWeek,
        trainingDays: trainingDayPrefs?.days ?? null,
        longRunDay: trainingDayPrefs?.longRunDay ?? null,
        regularSessions: storedRegular.length ? storedRegular : null,
        includeSpeedWork: true,
        includeHillWork: true,
        includeLongRuns: true,
        status: "active",
        aiGenerated: true,
        generatedThroughWeek: weeksToGenerate,  // how many weeks are actually in the DB now
        trialSessionCap,                         // free-trial cap (null = full plan)
        nextBlockAt,                             // when to generate the next block (null if full plan already generated)
        safetyDisclaimer: safetyDisclaimerJson,  // AI-generated safety/medical disclaimer for injured athletes
        injuriesAtCreation: injuries.length > 0 ? JSON.stringify(injuries) : null,  // Store injuries used at plan creation
      })
      .returning();

    const planId = plan[0].id;

    // Collects workout data as we insert them — passed to background AI generation
    const pendingSessionInstructions: Array<{
      workoutId: string;
      workoutType: string;
      intensity: string;
      sessionGoal?: string | null;
      sessionIntent?: string | null;
      intervalCount?: number | null;
      distance?: number | null;
      duration?: number | null;
    }> = [];

    // Create weekly plans and workouts
    for (const week of planData.weeks) {
      // weekNumber is NOT NULL integer — guard against AI returning undefined/NaN
      const safeWeekNumber = (typeof week.weekNumber === 'number' && !isNaN(week.weekNumber) && week.weekNumber > 0)
        ? Math.round(week.weekNumber)
        : planData.weeks.indexOf(week) + 1; // fallback: position in array

      const weeklyPlan = await db
        .insert(weeklyPlans)
        .values({
          trainingPlanId: planId,
          weekNumber: safeWeekNumber,
          weekDescription: week.weekDescription,
          totalDistance: (week.totalDistance != null && !isNaN(week.totalDistance)) ? week.totalDistance : null,
          focusArea: week.focusArea,
          intensityLevel: week.intensityLevel,
        })
        .returning();

      const weeklyPlanId = weeklyPlan[0].id;

      // Create individual workouts
      for (const workout of week.workouts) {
        // ── Scheduled date calculation ──────────────────────────────────────
        // dayOfWeek: 0=Sun, 1=Mon, 2=Tue … 6=Sat (matches JS Date.getDay())
        //
        // Anchor to Monday of the current week so that week 1 aligns with the
        // real calendar week. For week N, advance (N-1) * 7 days then add the
        // day offset from Monday: ((dayOfWeek + 6) % 7) gives 0=Mon…6=Sun.
        //
        // Example — generated on Wednesday (today.getDay()=3):
        //   weekStart = this Monday
        //   week 1 Mon (dayOfWeek=1): weekStart + 0 = Mon  ← in the past, SKIP
        //   week 1 Wed (dayOfWeek=3): weekStart + 2 = Wed  ← today, KEEP
        //   week 1 Fri (dayOfWeek=5): weekStart + 4 = Fri  ← future, KEEP
        //   week 2 Mon (dayOfWeek=1): weekStart + 7 = next Mon ← KEEP

        // Use user's local timezone if provided, otherwise fall back to server UTC.
        // This prevents NZST (UTC+13) users getting last-week sessions when generating
        // at e.g. 10am Tuesday NZ time (which is still Monday UTC).
        const todayInUserTz = userTimezone
          ? new Date(new Date().toLocaleDateString('en-CA', { timeZone: userTimezone }) + 'T00:00:00')
          : new Date();
        if (!userTimezone) todayInUserTz.setHours(0, 0, 0, 0);
        const today = todayInUserTz;

        // Monday of the current week (in user's timezone)
        const daysSinceMonday = today.getDay() === 0 ? 6 : today.getDay() - 1;
        const weekStart = new Date(today);
        weekStart.setDate(today.getDate() - daysSinceMonday);

        // Day offset from Monday (Mon=0, Tue=1 … Sun=6)
        const dayOffsetFromMonday = (workout.dayOfWeek + 6) % 7;

        const scheduledDate = new Date(weekStart);
        scheduledDate.setDate(
          weekStart.getDate() + weekShiftDays + ((week.weekNumber - 1) * 7) + dayOffsetFromMonday
        );

        // Skip week-1 workouts before the first allowed day: days already past, and today too
        // unless the runner chose to start today (firstAllowedDayIdx, set with the prompt).
        if (week.weekNumber === 1 && dayOffsetFromMonday < firstAllowedDayIdx) {
          continue;
        }

        // ── Parse HR zone from intensity field (z1-z5) and populate HR metadata ──
        const intensityStr = workout.intensity || '';
        const hrZoneMatch = intensityStr.match(/z(\d)/i);
        const hrZoneNumber = hasHeartRateSource && hrZoneMatch ? parseInt(hrZoneMatch[1], 10) : null;

        let hrZoneMinBpm: number | null = null;
        let hrZoneMaxBpm: number | null = null;
        let effortDescription: string | null = null;

        if (hrZoneNumber && hrZoneNumber >= 1 && hrZoneNumber <= 5) {
          const zoneRange = HeartRateZones.getZoneRange(hrZoneNumber, maxHR);
          // Guard: if maxHR was NaN (bad DOB), zone calculations also return NaN.
          // Postgres integer columns reject NaN — store null instead.
          hrZoneMinBpm = (zoneRange.min != null && !isNaN(zoneRange.min)) ? Math.round(zoneRange.min) : null;
          hrZoneMaxBpm = (zoneRange.max != null && !isNaN(zoneRange.max)) ? Math.round(zoneRange.max) : null;

          // Set effort description based on scenario
          if (hrZoneScenario === 'effort') {
            const zoneDesc = HeartRateZones.getZoneDescription(hrZoneNumber);
            effortDescription = zoneDesc.effortLabel;
          }
        }

        // Guard dayOfWeek: if AI returns a non-numeric value, default to Monday (1)
        const safeDay = (typeof workout.dayOfWeek === 'number' && !isNaN(workout.dayOfWeek))
          ? workout.dayOfWeek
          : 1;

        // Guard workout.distance — real column, rejects NaN; use null if AI omits it
        const safeDistance = (workout.distance != null && !isNaN(Number(workout.distance)) && Number(workout.distance) > 0)
          ? Number(workout.distance)
          : null;

        // Determine if this workout is pending enrichment (new architecture)
        // Orientation sessions and rest days are excluded from enrichment
        const isEnrichmentPending =
          workout.workoutType !== "rest" && workout.workoutType !== "orientation";

        const plannedWorkoutResult = await db
          .insert(plannedWorkouts)
          .values({
            weeklyPlanId,
            trainingPlanId: planId,
            dayOfWeek: safeDay,
            scheduledDate,
            workoutType: workout.workoutType,
            distance: safeDistance,
            duration: workoutDurationSeconds(workout),
            targetPace: null, // Always null at generation — enrichment service fills this in
            intensity: workout.intensity,
            hrZoneNumber,
            hrZoneMinBpm,
            hrZoneMaxBpm,
            hrZoneScenario: hrZoneNumber ? (hrZoneScenario as 'device' | 'history' | 'effort') : null,
            effortDescription: workout.effortLabel ?? effortDescription, // Store GPT's effort intent
            effortLabel: workout.effortLabel ?? null,
            isEnrichmentPending,
            // The AI's own bpm figures in the text become the stored zone (plan-text-sync.ts)
            description: alignBpmInText(workout.description, hrZoneMinBpm, hrZoneMaxBpm, hasHeartRateSource),
            instructions: alignBpmInText(workout.instructions, hrZoneMinBpm, hrZoneMaxBpm, hasHeartRateSource),
            isCompleted: false,
            // Interval/rep structure — set by GPT at generation time
            intervalCount:          workout.intervalCount ?? null,
            intervalDistanceMeters: workout.intervalDistanceMeters ?? null,
            intervalDurationSeconds: workout.intervalDurationSeconds ?? null,
            restDurationSeconds:    workout.restDurationSeconds ?? null,
            // Per-phase numeric targets — null at generation, filled by enrichment
            intervalHeartRateMin:   null,
            intervalHeartRateMax:   null,
            restHeartRateMax:       null,
            intervalTargetPace:     null,
            restTargetPace:         null,
            sessionGoal: workout.sessionGoal,
            sessionIntent: workout.sessionIntent,
          } as any)
          .returning({ id: plannedWorkouts.id });

        // Collect workout info for background session instruction generation
        if (plannedWorkoutResult && plannedWorkoutResult.length > 0) {
          pendingSessionInstructions.push({
            workoutId: plannedWorkoutResult[0].id,
            workoutType: workout.workoutType,
            intensity: workout.intensity || 'z3',
            sessionGoal: workout.sessionGoal,
            sessionIntent: workout.sessionIntent,
            intervalCount: workout.intervalCount,
            distance: workout.distance,
            duration: workout.duration,
          });
        }
      }
    }

    console.log(`✅ Generated ${isRollingPlan ? `block 1 (weeks 1-${weeksToGenerate}) of ${weeksUntilTarget}` : `${weeksUntilTarget}`}-week training plan for user ${userId} (${pendingSessionInstructions.length} workouts queued for coaching instructions)${nextBlockAt ? `, next block scheduled at ${nextBlockAt.toDateString()}` : ''}`);

    // ── Enrichment: add runner-specific numeric targets to the first 2 weeks ──
    // IMPORTANT: Enrichment is run SYNCHRONOUSLY (awaited) before returning the planId.
    // This ensures the plan is fully enriched with correct paces and HR zones BEFORE
    // the API response is sent and the user sees the plan. Running it async caused users
    // to see incorrect/placeholder values if they opened a session too quickly.
    //
    // For new users (no runs at all): weeks 1-2 stay with placeholders — enrichment fires
    // after the orientation session completes (no data to enrich from yet).
    try {
      if (hasRunHistory) {
        // Returning user — enrich weeks 1-2 synchronously before returning
        console.log(`[Plan] Enriching weeks 1-2 synchronously for returning user ${userId} (HR data: ${hasHRHistory ? 'yes' : 'no — pace-only estimate'})`);
        const workoutIdsToEnrich = await getWorkoutIdsForPlanWeeks(planId, [1, 2]);
        if (workoutIdsToEnrich.length > 0) {
          const result = await enrichWorkoutBlock(userId, workoutIdsToEnrich);
          // On failure mark 0, not nothing: the daily job only picks up marked plans, and
          // retries weeks 1-2 from week 0 (two days after the first session).
          await markPlanEnrichedThroughWeek(planId, enrichmentSucceeded(result) ? 2 : 0);
          console.log(`[Plan] ${enrichmentSucceeded(result) ? "✅ Weeks 1-2 enriched" : "⚠️ Weeks 1-2 enrichment failed, left for the daily job"} (synchronous) for plan ${planId}`);
        }
      } else {
        // New user — mark plan as using enrichment architecture with week 0 (nothing enriched yet)
        // Enrichment will fire after orientation session completes
        await markPlanEnrichedThroughWeek(planId, 0);
        console.log(`[Plan] New user ${userId} — enrichment will fire after orientation session completes`);
      }
    } catch (enrichErr) {
      console.error(`[Plan] Enrichment failed for plan ${planId}:`, enrichErr);
      // Non-fatal — plan is still usable with Tanaka-computed BPMs from plan generation,
      // just without the pace-history-calibrated targets. Self-healing job will retry.
    }

    // DISABLED: Background session instruction pre-generation is wasteful — these plans are
    // generated with gpt-4o-mini in an old format (pre-v2.8) and are immediately discarded
    // when the user opens the workout and hits /prepare-coaching, which always regenerates
    // them with gpt-4o using the current CURRENT_PLAN_VERSION gate. Every token spent here
    // is wasted. Session instructions are generated on-demand at Prepare Run time instead.
    // setImmediate(() => {
    //   generateSessionInstructionsInBackground(userId, pendingSessionInstructions).catch((err) =>
    //     console.error(`[SessionInstructions] Background generation failed for plan ${planId}:`, err)
    //   );
    // });

    return planId;
  } catch (error) {
    console.error("Error generating training plan:", error);
    throw error;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// ROLLING BLOCK GENERATION
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Generate the next training block for a rolling plan.
 *
 * Called automatically when:
 *   - The user opens the app and nextBlockAt has passed, OR
 *   - A POST /api/training-plans/:planId/next-block request arrives
 *
 * Uses the athlete's actual run data since block 1 was generated, plus a
 * summary of the previous block, so each new block genuinely adapts to growth.
 */
// Plans with a next block being generated on this instance: a cheap first check before the
// database claim below.
const nextBlockInFlight = new Set<string>();

// A claim older than this is from a generation that died (instance restarted mid-block).
const NEXT_BLOCK_CLAIM_STALE_MINUTES = 10;

/**
 * Whether a next block is being generated for this plan right now, on any instance. The plan
 * screen shows "building the rest of your plan" and reloads until it's done.
 */
export async function isNextBlockGenerating(planId: string): Promise<boolean> {
  const result = await db.execute(sql`
    SELECT 1 FROM training_plans
    WHERE id = ${planId}
      AND next_block_generating_at > NOW() - make_interval(mins => ${NEXT_BLOCK_CLAIM_STALE_MINUTES})
  `);
  return result.rows.length > 0;
}

/**
 * @param opts.onlyIfDue only generate if nextBlockAt has passed. The app-start check passes it:
 *   it read the plan before calling, so without this a block another instance has just
 *   finished would be followed straight away by the one after it.
 */
export async function generateNextBlock(planId: string, userId: string, opts: { onlyIfDue?: boolean } = {}): Promise<void> {
  if (nextBlockInFlight.has(planId)) {
    console.log(`[NextBlock] Plan ${planId} already has a block being generated — skipping`);
    return;
  }
  nextBlockInFlight.add(planId);
  try {
    // Atomic claim across instances: lifting a trial cap, the app-start check and the manual
    // trigger can all ask for the same block at once, on different autoscale instances.
    const claim = await db.execute(sql`
      UPDATE training_plans SET next_block_generating_at = NOW()
      WHERE id = ${planId}
        AND (next_block_generating_at IS NULL
             OR next_block_generating_at <= NOW() - make_interval(mins => ${NEXT_BLOCK_CLAIM_STALE_MINUTES}))
        AND (${opts.onlyIfDue === true} = FALSE OR (next_block_at IS NOT NULL AND next_block_at <= NOW()))
      RETURNING id
    `);
    if (claim.rows.length === 0) {
      console.log(`[NextBlock] Plan ${planId}: block already being generated elsewhere, or not due — skipping`);
      return;
    }
    try {
      await generateNextBlockInner(planId, userId);
    } finally {
      await db.execute(sql`UPDATE training_plans SET next_block_generating_at = NULL WHERE id = ${planId}`)
        .catch((err) => console.error(`[NextBlock] Could not release the claim on plan ${planId}:`, err));
    }
  } finally {
    nextBlockInFlight.delete(planId);
  }
}

async function generateNextBlockInner(planId: string, userId: string): Promise<void> {
  // ── 1. Load plan + existing weeks ──────────────────────────────────────────
  const [plan] = await db.select().from(trainingPlans).where(eq(trainingPlans.id, planId));
  if (!plan) throw new Error(`Plan ${planId} not found`);
  if (plan.status !== 'active') throw new Error(`Plan ${planId} is not active`);
  // Free-trial plan: the rest is generated only once the runner has AI Plans. nextBlockAt is
  // left as it is, so the normal triggers pick it up straight after they upgrade.
  if (plan.trialSessionCap != null) {
    if (await isPlanCapped(plan)) {
      console.log(`[NextBlock] Plan ${planId} is a free-trial plan (first ${plan.trialSessionCap} sessions) — next block waits for AI Plans`);
      return;
    }
    // Upgraded since: lift the cap (activePlanCap claims it atomically). If another request
    // lifted it first, that request is generating this block.
    const claimed = await db
      .update(trainingPlans)
      .set({ trialSessionCap: null })
      .where(and(eq(trainingPlans.id, planId), isNotNull(trainingPlans.trialSessionCap)))
      .returning({ id: trainingPlans.id });
    if (claimed.length === 0) {
      console.log(`[NextBlock] Plan ${planId}'s trial cap was lifted by another request — it generates the block`);
      return;
    }
    console.log(`[NextBlock] Plan ${planId}: runner has AI Plans now, trial cap lifted`);
  }
  if (plan.generatedThroughWeek == null) {
    console.log(`[NextBlock] Plan ${planId} is a legacy plan (all weeks already generated) — skipping`);
    return;
  }

  const generatedThrough = plan.generatedThroughWeek;
  const totalWeeks = plan.totalWeeks;

  if (generatedThrough >= totalWeeks) {
    console.log(`[NextBlock] Plan ${planId} is fully generated (${generatedThrough}/${totalWeeks} weeks)`);
    // Clear nextBlockAt so we don't keep checking
    await db.update(trainingPlans)
      .set({ nextBlockAt: null })
      .where(eq(trainingPlans.id, planId));
    return;
  }

  const daysPerWeek = plan.daysPerWeek ?? 4;
  const blockSize = getBlockSize(daysPerWeek);
  const nextBlockStart = generatedThrough + 1;
  const nextBlockEnd = Math.min(generatedThrough + blockSize, totalWeeks);
  const weeksToGenerate = nextBlockEnd - nextBlockStart + 1;
  const blockNumber = Math.floor(generatedThrough / blockSize) + 1;
  const totalBlocks = Math.ceil(totalWeeks / blockSize);

  console.log(`[NextBlock] Generating block ${blockNumber} (weeks ${nextBlockStart}–${nextBlockEnd}) for plan ${planId}`);

  // ── 2. Build context from previous block ──────────────────────────────────
  const previousWeeks = await db
    .select()
    .from(weeklyPlans)
    .where(eq(weeklyPlans.trainingPlanId, planId))
    .orderBy(weeklyPlans.weekNumber);

  const previousBlockSummary = previousWeeks.map(w =>
    `Week ${w.weekNumber}: ${w.weekDescription ?? ''} | Focus: ${w.focusArea ?? ''} | Volume: ${w.totalDistance ? `${w.totalDistance}km` : 'n/a'} | Intensity: ${w.intensityLevel ?? ''}`
  ).join('\n');

  // ── 3. Fetch runner's recent performance data ──────────────────────────────
  const aiRunnerProfile = (await getRunnerProfile(userId).catch(() => null))?.profile ?? null;

  // Existing workouts — adherence, progression baseline and the plan's calendar anchor
  const existingWorkouts = await db
    .select({ workout: plannedWorkouts, weekNumber: weeklyPlans.weekNumber })
    .from(plannedWorkouts)
    .innerJoin(weeklyPlans, eq(plannedWorkouts.weeklyPlanId, weeklyPlans.id))
    .where(eq(plannedWorkouts.trainingPlanId, planId));
  const [blockUser] = await db.select().from(users).where(eq(users.id, userId)).limit(1);

  const isNovice = isNoviceFitnessLevel(plan.experienceLevel) || isNoviceFitnessLevel(blockUser?.fitnessLevel);
  // Health / consistency plan: the goal it was built for still sets what the block is for (plan-wellbeing.ts).
  const wellbeingPlan = isWellbeingPlanType(plan.goalType);
  const [blockGoal] = wellbeingPlan
    ? await db.select().from(goals).where(eq(goals.linkedTrainingPlanId, planId)).limit(1)
    : [];
  const wellbeingContext = wellbeingPlan ? (() => {
    const age = ageFromDob(blockUser?.dob) ?? 30;
    const heightCm = Number(blockUser?.height) || 170;
    const weightKg = Number(blockUser?.weight) || 70;
    return buildWellbeingGoalContext({
      planType: plan.goalType as WellbeingPlanType,
      goal: blockGoal ?? null,
      weeks: totalWeeks,
      experienceLevel: plan.experienceLevel,
      isNovice,
      age: age > 0 && age < 120 ? age : 30,
      weightKg,
      bmi: weightKg / ((heightCm / 100) ** 2),
      daysPerWeek,
      goalDateInPlan: plan.targetDate ? new Date(plan.targetDate) : null,
      goalDateBeyondPlan: null,
    });
  })() : "";
  const planInjuries: InjuryInput[] = (() => {
    try { return plan.injuriesAtCreation ? JSON.parse(plan.injuriesAtCreation) : []; } catch { return []; }
  })();
  const hasActiveInjuries = planInjuries.some(i =>
    ['active', 'recovering', 'chronic'].includes(String(i.status).toLowerCase())
  );
  const progressionGates: string[] = (() => {
    try { return plan.safetyDisclaimer ? (JSON.parse(plan.safetyDisclaimer).progressionGates ?? []) : []; } catch { return []; }
  })();
  const needsProgressionGuard = isNovice || hasActiveInjuries;
  // The runner's own days, stored on the plan (plan-training-days.ts).
  const blockDayPrefs: TrainingDayPrefs | null = parseTrainingDays({ trainingDays: (plan as any).trainingDays, longRunDay: (plan as any).longRunDay });
  const blockRegular = readRegularSessions((plan as any).regularSessions);
  // Easy pace from the athlete's best recent effort (plan-quality.ts), else their level.
  const blockLevel = levelBaseline(plan.experienceLevel || blockUser?.fitnessLevel);
  const blockRecentRuns = await db.select({
    distance: runs.distance, duration: runs.duration, movingTime: runs.movingTime, completedAt: runs.completedAt,
  }).from(runs).where(and(eq(runs.userId, userId), gte(runs.completedAt, new Date(Date.now() - 90 * 24 * 60 * 60 * 1000))))
    .orderBy(desc(runs.completedAt)).limit(60);
  const blockAnchor = derivePaceAnchor(blockRecentRuns);
  const blockEasyPaceSecs = blockAnchor ? (blockAnchor.easy.min + blockAnchor.easy.max) / 2 : blockLevel.easyPaceSecs;
  const guardPaceMinPerKm = needsProgressionGuard ? 9 : blockEasyPaceSecs / 60;

  const sessionWorkouts = existingWorkouts.filter(r => r.workout.workoutType !== 'rest');
  const completedWorkouts = sessionWorkouts.filter(r => r.workout.isCompleted);
  const pastDueWorkouts = sessionWorkouts.filter(r => r.workout.scheduledDate && new Date(r.workout.scheduledDate) < new Date());
  // Baseline for the progression guard: what the athlete has actually done if anything,
  // otherwise what block 1 prescribed.
  const longestOf = (rows: typeof sessionWorkouts) =>
    rows.reduce((max, r) => Math.max(max, longestContinuousRunMin(r.workout, guardPaceMinPerKm)), 0);
  const startingLongestRunMin = Math.max(
    completedWorkouts.length > 0 ? longestOf(completedWorkouts) : longestOf(sessionWorkouts),
    isNovice ? 2 : 10,
  );
  // Earlier weeks' volumes (oldest first) — the next block progresses from these.
  const priorWeeklyKms = previousWeeks.map(w =>
    weekKm({ workouts: existingWorkouts.filter(r => r.weekNumber === w.weekNumber).map(r => r.workout) }, blockEasyPaceSecs));
  const blockLoadOpts: LoadRuleOptions = {
    daysPerWeek,
    baselineWeeklyKm: Math.max(0, ...priorWeeklyKms),
    startingLongestRunMin,
    easyPaceSecs: blockEasyPaceSecs,
    continuousCapable: !isNovice && !hasActiveInjuries && startingLongestRunMin >= 25,
    sparseHistory: false,
    priorWeeklyKms,
    longRunCeilingKm: longRunCeilingKm(plan.targetDistance, plan.experienceLevel || blockUser?.fitnessLevel),
    runnerChoseDays: !!blockDayPrefs,
    // Regular sessions stored on the plan (plan-regular-sessions.ts); before 2026-12-18 later
    // blocks never knew about them.
    fixedSessions: blockRegular.filter(r => r.countsTowardWeeklyTotal).map(r => ({ name: r.name, dayOfWeek: r.dayOfWeek })),
  };

  // ── 4. Build the next-block prompt ────────────────────────────────────────
  const isLastBlock = nextBlockEnd >= totalWeeks;
  const weeksRemainingAfter = totalWeeks - nextBlockEnd;

  const prompt = `═══════════════════════════════════════════════════════════════
COACHING COMMISSION — NEXT TRAINING BLOCK
BLOCK ${blockNumber} OF ${totalBlocks} — WEEKS ${nextBlockStart}–${nextBlockEnd} OF ${totalWeeks}
═══════════════════════════════════════════════════════════════

You are continuing a ${totalWeeks}-week personalised training programme. The athlete has completed the previous block and you are now designing the next phase of their journey.

━━━ PREVIOUS BLOCK SUMMARY ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

The athlete has completed (or is completing) the following weeks:
${previousBlockSummary}

Continue the progression logically from where this block ends. Do not repeat the same sessions or volumes — build on the foundation that has been laid.
Adherence so far: ${completedWorkouts.length} of ${pastDueWorkouts.length} sessions due to date were completed${pastDueWorkouts.length > 0 && completedWorkouts.length < pastDueWorkouts.length * 0.75 ? ' — the athlete is behind the plan: consolidate (repeat or gently extend the last completed level) rather than progressing further' : ''}.

━━━ THE ATHLETE ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Fitness level: ${plan.experienceLevel}${isNovice ? ' (new to running)' : ''}
${hasActiveInjuries ? `Injuries at plan creation: ${planInjuries.map(i => `${i.bodyPart} (${i.status}${i.injuryDate ? `, since ${i.injuryDate}` : ''})`).join('; ')} — keep all rehabilitation constraints from block 1; every session's instructions must state acceptable discomfort, stop symptoms and expected next-day response.` : 'No injuries recorded at plan creation.'}
${progressionGates.length > 0 ? `Progression gates the athlete must pass before advancing:\n${progressionGates.map(g => `- ${g}`).join('\n')}` : ''}

━━━ PLAN CONTEXT ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

${wellbeingPlan
  ? `Full plan: ${describeWellbeingGoal(plan.goalType as WellbeingPlanType, blockGoal ?? null)}, over ${totalWeeks} weeks
${plan.targetDate ? `Target date: ${new Date(plan.targetDate).toDateString()}` : ''}

${wellbeingContext}`
  : `Full plan: ${plan.goalType.toUpperCase()} — ${plan.targetDistance}km over ${totalWeeks} weeks
${plan.targetDate ? `Race date: ${new Date(plan.targetDate).toDateString()}` : ''}`}
Sessions per week: ${daysPerWeek}${blockDayPrefs ? trainingDaysPrompt(blockDayPrefs) : ""}${regularSessionsPrompt(blockRegular, daysPerWeek)}
This is Block ${blockNumber} of ${totalBlocks} — covering weeks ${nextBlockStart} to ${nextBlockEnd}.
${isLastBlock
  ? (wellbeingPlan ? `⚡ FINAL BLOCK: no taper. The last week reaches the plan's milestone; end with a session that celebrates it.` : `⚡ FINAL BLOCK: Include a taper in the last 1-2 weeks — reduce volume and intensity to arrive at the event fresh and race-ready.`)
  : `Weeks remaining after this block: ${weeksRemainingAfter}. End at a sensible phase transition${wellbeingPlan ? '' : ' (do NOT taper yet)'}.`}

━━━ WEEK-BY-WEEK PROGRESSION ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

All the same rules apply as block 1:
- Every week MUST be distinct. No two weeks can have identical sessions.
- Weekly volume must show progression (except a deload week if appropriate)
- Session types, paces, and intensity must evolve across these weeks
- Name each week's training phase explicitly in weekDescription

${needsProgressionGuard ? buildProgressionSafetyRules({ isNovice, hasInjury: hasActiveInjuries, daysPerWeek, longestContinuousRunMin: startingLongestRunMin, targetDistance: plan.targetDistance ?? 0, runnerChoseDays: !!blockDayPrefs }) : buildLoadRulesPrompt(blockLoadOpts, blockAnchor, `weeks 1–${generatedThrough} of this plan as prescribed`)}

━━━ WHAT TO DELIVER ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Generate EXACTLY ${weeksToGenerate} weeks (weeks ${nextBlockStart} to ${nextBlockEnd}).
weekNumber values must start at ${nextBlockStart} and end at ${nextBlockEnd}.

Return valid JSON only:
{
  "weeks": [
    {
      "weekNumber": ${nextBlockStart},
      "weekDescription": "Phase name and what makes this week unique",
      "totalDistance": 28.0,
      "focusArea": "The physiological quality this week develops",
      "intensityLevel": "Overall intensity for this week",
      "workouts": [
        {
          "dayOfWeek": 1,
          "workoutType": "tempo",
          "distance": 7.0,
          "effortLabel": "lactate_threshold",
          "intensity": "z4",
          "description": "Personalised session name",
          "instructions": "2-3 sentences: session purpose, physiological intent, why it matters at this point in the plan"
        },
        {
          "dayOfWeek": 3,
          "workoutType": "walk_run",
          "distance": null,
          "duration": 2100,
          "intervalCount": 6,
          "intervalDurationSeconds": 180,
          "restDurationSeconds": 120,
          "effortLabel": "aerobic_walk_run",
          "intensity": "z2",
          "description": "Personalised session name",
          "instructions": "2-3 sentences, including the warm-up and cool-down walking"
        }
      ]
    }
  ]
}

STRUCTURAL CONSTRAINTS:
- Generate EXACTLY ${weeksToGenerate} weeks (${nextBlockStart} to ${nextBlockEnd})
- Every time-based session (walks, walk-runs, timed runs) has "duration": the WHOLE session in seconds, warm-up and cool-down included (5 min walk + 6 × (3 min jog + 2 min walk) + 5 min walk = 2100). Walk-runs also give intervalCount, intervalDurationSeconds and restDurationSeconds.
- Each week must have EXACTLY ${daysPerWeek} workouts
- weekNumber values must be ${nextBlockStart} through ${nextBlockEnd} (not 1 through ${weeksToGenerate})
- Do not include a coachingProgrammeSummary — just the weeks array`;

  const systemPrompt = `You are an elite AI running coach continuing a personalised multi-block training programme. You have full creative authority. Use the previous block summary and athlete profile to design the next logical training phase. Always respond with valid JSON only, no extra text.${runnerProfileBlock(aiRunnerProfile)}`;
  const response = await planChat({
    task: "plan-next-block",
    openaiModel: "gpt-4.1",
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: prompt }
    ],
    temperature: 0.5,
    maxTokens: 32000,
  });

  if (response.choices[0].finish_reason === 'length') {
    throw new Error(`[NextBlock] Response truncated for block ${blockNumber} — try reducing block size`);
  }

  let rawContent = (response.choices[0].message.content || '{}').replace(/```json\n?/g, '').replace(/\n?```/g, '').trim();
  let blockData = JSON.parse(rawContent);

  if (!blockData.weeks || !Array.isArray(blockData.weeks) || blockData.weeks.length < weeksToGenerate) {
    throw new Error(`[NextBlock] AI returned ${blockData.weeks?.length ?? 0} weeks, expected ${weeksToGenerate}`);
  }
  blockData.weeks = coercePlanWeeks(blockData.weeks);

  // Same novice / return-to-run progression guard as block 1
  if (needsProgressionGuard) {
    const guardOpts = { startingLongestRunMin, daysPerWeek, paceMinPerKm: guardPaceMinPerKm, runnerChoseDays: !!blockDayPrefs };
    let violations = findProgressionViolations(blockData.weeks, guardOpts);
    if (violations.length > 0) {
      console.warn(`[NextBlock] Progression guard: ${violations.length} violation(s) — requesting correction:\n  ${violations.join('\n  ')}`);
      try {
        const corrected = await requestPlanCorrection(systemPrompt, prompt, rawContent, violations, 'plan-next-block-correction');
        if (Array.isArray(corrected?.weeks) && corrected.weeks.length >= weeksToGenerate) {
          const correctedWeeks = coercePlanWeeks(corrected.weeks);
          const remaining = findProgressionViolations(correctedWeeks, guardOpts);
          if (remaining.length < violations.length) {
            blockData = { ...blockData, weeks: correctedWeeks };
            violations = remaining;
          }
        }
      } catch (correctionErr) {
        console.error(`[NextBlock] Progression correction failed — keeping original block:`, correctionErr);
      }
      if (violations.length > 0 && !blockDayPrefs) {
        const moved = repairNoviceSpacing(blockData.weeks, daysPerWeek);
        if (moved.length) console.warn(`[NextBlock] Progression guard: moved for rest days:\n  ${moved.join('\n  ')}`);
        violations = findProgressionViolations(blockData.weeks, guardOpts);
      }
      if (violations.length > 0) {
        console.warn(`[NextBlock] Progression guard: ${violations.length} violation(s) remain:\n  ${violations.join('\n  ')}`);
      }
    }
  }

  blockData.weeks.forEach((w: any) => (w.workouts ?? []).forEach(normaliseIntensity));
  if (!needsProgressionGuard) {
    blockData = await enforceLoadRules(blockData, rawContent, blockLoadOpts, systemPrompt, prompt, weeksToGenerate, 'NextBlock');
  } else {
    recomputeWeekTotals(blockData.weeks, guardPaceMinPerKm * 60);
  }
  if (blockDayPrefs) {
    const fitted = fitToTrainingDays(blockData.weeks, blockDayPrefs, wo => isFixedSession(wo, blockLoadOpts), undefined, blockRegular);
    if (fitted.length) console.log(`[NextBlock] Training days ${blockDayPrefs.days.join(",")}:\n  ${fitted.join("\n  ")}`);
    recomputeWeekTotals(blockData.weeks, needsProgressionGuard ? guardPaceMinPerKm * 60 : blockEasyPaceSecs);
    await rewriteScheduleText(blockData.weeks, blockRegular, 'NextBlock');
  }
  await reviewPlanText(blockData.weeks, {
    goal: wellbeingPlan ? describeWellbeingGoal(plan.goalType as WellbeingPlanType, blockGoal ?? null) + `, weeks ${nextBlockStart}–${nextBlockEnd} of ${totalWeeks}` : `${plan.goalType} (${plan.targetDistance} km)${plan.targetTime ? `, target ${fmtDuration(plan.targetTime)}` : ", no target time"}${plan.targetDate ? ` on ${new Date(plan.targetDate).toDateString()}` : ""}, weeks ${nextBlockStart}–${nextBlockEnd} of ${totalWeeks}`,
    fitnessLevel: plan.experienceLevel || blockUser?.fitnessLevel || "regular",
    easyPaceSecs: needsProgressionGuard ? guardPaceMinPerKm * 60 : blockEasyPaceSecs,
    regularSessions: blockRegular.map(describeRegularSession),
  }, 'NextBlock');
  explainLongerThanGoal(blockData.weeks, plan.targetDistance, blockEasyPaceSecs);

  // ── 5. Plan calendar anchor + nextBlockAt ─────────────────────────────────
  // Week N's dates must be offset from the plan's own week-1 Monday. This used to use the
  // Monday of the week the block was *generated*, which pushed every later block 3–5 weeks
  // into the future (a block generated during week 4 put week 5 at week-4-Monday + 28 days).
  // Inverting block 1's own date formula on an existing workout keeps the same timezone basis.
  const userTimezone = blockUser?.timezone ?? null;
  const planWeekStart: Date = (() => {
    // The LATEST week's session: a plan moved back a week after a missed week (plan-stall.ts)
    // has later weeks shifted but week 1 not, and the next block must follow the shifted ones.
    const ref = existingWorkouts
      .filter(r => r.workout.scheduledDate && r.weekNumber != null)
      .sort((a, b) => (b.weekNumber - a.weekNumber) || (new Date(b.workout.scheduledDate!).getTime() - new Date(a.workout.scheduledDate!).getTime()))[0];
    if (ref) {
      const anchor = new Date(ref.workout.scheduledDate!);
      const dayOffsetFromMonday = (((ref.workout.dayOfWeek ?? 1) % 7) + 6) % 7;
      anchor.setDate(anchor.getDate() - dayOffsetFromMonday - (ref.weekNumber - 1) * 7);
      return anchor;
    }
    const today = userTimezone
      ? new Date(new Date().toLocaleDateString('en-CA', { timeZone: userTimezone }) + 'T00:00:00')
      : (() => { const d = new Date(); d.setHours(0,0,0,0); return d; })();
    const daysSinceMonday = today.getDay() === 0 ? 6 : today.getDay() - 1;
    const weekStart = new Date(today);
    weekStart.setDate(today.getDate() - daysSinceMonday);
    return weekStart;
  })();

  const newNextBlockAt: Date | null = (() => {
    if (isLastBlock) return null; // Plan fully generated after this block
    // Trigger at the start of the last week of this new block
    const triggerDate = new Date(planWeekStart);
    triggerDate.setDate(planWeekStart.getDate() + (nextBlockEnd - 1) * 7);
    return triggerDate;
  })();

  // ── 6. Insert weeks + workouts into DB ────────────────────────────────────
  const pendingSessionInstructions: Array<{
    workoutId: string;
    workoutType: string;
    intensity: string;
    sessionGoal?: string | null;
    sessionIntent?: string | null;
    intervalCount?: number | null;
    distance?: number | null;
    duration?: number | null;
  }> = [];

  for (const week of blockData.weeks) {
    const weekNum = parseInt(String(week.weekNumber), 10);
    const weeklyPlan = await db.insert(weeklyPlans).values({
      trainingPlanId: planId,
      weekNumber: weekNum,
      weekDescription: week.weekDescription,
      totalDistance: parseFloat(String(week.totalDistance ?? 0).replace(/[^\d.]/g, '')) || 0,
      focusArea: week.focusArea,
      intensityLevel: week.intensityLevel,
    }).returning();

    const weeklyPlanId = weeklyPlan[0].id;

    for (const workout of (week.workouts ?? [])) {
      const dayOfWeek = workout.dayOfWeek; // integer from coercePlanWeeks (7 = Sunday)
      const dayOffsetFromMonday = (dayOfWeek + 6) % 7;
      const scheduledDate = new Date(planWeekStart);
      scheduledDate.setDate(planWeekStart.getDate() + ((weekNum - 1) * 7) + dayOffsetFromMonday);

      const workoutType = workout.workoutType || 'easy';
      const workoutResult = await db.insert(plannedWorkouts).values({
        weeklyPlanId,
        trainingPlanId: planId,
        dayOfWeek,
        scheduledDate,
        workoutType,
        distance: parseFloat(String(workout.distance ?? 0).replace(/[^\d.]/g, '')) || 0,
        duration: workoutDurationSeconds(workout),
        targetPace: null, // Always null at generation — enrichment service fills this in
        effortLabel: workout.effortLabel ?? null,
        effortDescription: workout.effortLabel ?? null, // Mirror to effortDescription for display
        isEnrichmentPending: workoutType !== 'rest',
        intensity: workout.intensity,
        description: workout.description,
        instructions: workout.instructions,
        intervalCount: workout.intervalCount ?? null,
        intervalDistanceMeters: workout.intervalDistanceMeters ?? null,
        intervalDurationSeconds: workout.intervalDurationSeconds ?? null,
        // Per-phase coaching targets (walk_run + interval sessions)
        restDurationSeconds:    workout.restDurationSeconds ?? null,
        intervalHeartRateMin:   null,
        intervalHeartRateMax:   null,
        restHeartRateMax:       null,
        intervalTargetPace:     null,
        restTargetPace:         null,
        sessionGoal:            workout.sessionGoal ?? null,
        sessionIntent:          workout.sessionIntent ?? null,
        isCompleted: false,
      } as any).returning({ id: plannedWorkouts.id });

      if (workoutResult[0]) {
        pendingSessionInstructions.push({
          workoutId: workoutResult[0].id,
          workoutType: workout.workoutType || 'easy',
          intensity: workout.intensity || 'z3',
          distance: parseFloat(String(workout.distance ?? 0)) || null,
        });
      }
    }
  }

  // ── 7. Update plan metadata ───────────────────────────────────────────────
  await db.update(trainingPlans)
    .set({
      generatedThroughWeek: nextBlockEnd,
      nextBlockAt: newNextBlockAt,
    })
    .where(eq(trainingPlans.id, planId));

  console.log(`✅ [NextBlock] Generated block ${blockNumber} (weeks ${nextBlockStart}–${nextBlockEnd}) for plan ${planId}. Next block at: ${newNextBlockAt?.toDateString() ?? 'N/A (plan complete)'}`);

  // Enrich the newly generated block synchronously before the function returns.
  // The caller (next-block API route) awaits this function, so enrichment completes
  // before the 200 response is sent and the app refreshes the plan display.
  try {
    console.log(`[NextBlock] Enriching weeks ${nextBlockStart}–${nextBlockEnd} synchronously for plan ${planId}`);
    const weekNumbers: number[] = [];
    for (let w = nextBlockStart; w <= nextBlockEnd; w++) weekNumbers.push(w);
    const workoutIds = await getWorkoutIdsForPlanWeeks(planId, weekNumbers);
    if (workoutIds.length > 0) {
      const result = await enrichWorkoutBlock(userId, workoutIds);
      if (enrichmentSucceeded(result)) {
        await markPlanEnrichedThroughWeek(planId, nextBlockEnd);
        console.log(`[NextBlock] ✅ Enriched weeks ${nextBlockStart}–${nextBlockEnd} (synchronous) for plan ${planId}`);
      } else {
        console.warn(`[NextBlock] Enrichment of weeks ${nextBlockStart}–${nextBlockEnd} failed for plan ${planId}; the daily job will retry`);
      }
    }
  } catch (err) {
    console.error(`[NextBlock] Enrichment failed for weeks ${nextBlockStart}–${nextBlockEnd}:`, err);
    // Non-fatal — self-healing BPM job + daily scheduler will correct remaining issues
  }

  // DISABLED: Same reason as generateTrainingPlan — background session instructions are
  // pre-v2.8 placeholder quality and always replaced on first Prepare Run. No-op here.
  // setImmediate(() => {
  //   generateSessionInstructionsInBackground(userId, pendingSessionInstructions).catch(err =>
  //     console.error(`[NextBlock][SessionInstructions] Background generation failed:`, err)
  //   );
  // });
}

/**
 * Check if any active rolling plans need their next block generated now.
 * Call this on app startup and after each run completion.
 */
export async function checkAndGeneratePendingBlocks(userId: string): Promise<void> {
  const now = new Date();
  const activePlans = await db.select().from(trainingPlans).where(
    and(
      eq(trainingPlans.userId, userId),
      eq(trainingPlans.status, 'active')
    )
  );

  for (const plan of activePlans) {
    if (plan.nextBlockAt && plan.nextBlockAt <= now && plan.generatedThroughWeek != null) {
      console.log(`[NextBlock] Auto-triggering next block for plan ${plan.id} (nextBlockAt=${plan.nextBlockAt.toDateString()})`);
      generateNextBlock(plan.id, userId, { onlyIfDue: true }).catch(err =>
        console.error(`[NextBlock] Auto-generation failed for plan ${plan.id}:`, err)
      );
    }
  }
}

/**
 * Generate session instructions for all workouts in a plan in the background.
 * Runs in parallel batches of 5 to balance speed vs. OpenAI rate limits.
 * Called via setImmediate after generateTrainingPlan returns planId.
 */
async function generateSessionInstructionsInBackground(
  userId: string,
  workouts: Array<{
    workoutId: string;
    workoutType: string;
    intensity: string;
    sessionGoal?: string | null;
    sessionIntent?: string | null;
    intervalCount?: number | null;
    distance?: number | null;
    duration?: number | null;
  }>
): Promise<void> {
  const BATCH_SIZE = 5;
  console.log(`[SessionInstructions] Starting background generation for ${workouts.length} workouts (batches of ${BATCH_SIZE})`);

  for (let i = 0; i < workouts.length; i += BATCH_SIZE) {
    const batch = workouts.slice(i, i + BATCH_SIZE);
    await Promise.allSettled(
      batch.map(async (w) => {
        try {
          let coaching;
          
          // ========== PHASE 3: SPECIAL HANDLING FOR ORIENTATION SESSIONS ==========
          if (w.workoutType === "orientation" && w.sessionIntent === "orientation_run") {
            console.log(`[SessionInstructions] Generating orientation-specific coaching for workout ${w.workoutId}...`);
            
            // For orientation sessions, use the specialized coaching prompt
            // that emphasizes assessment, confidence, and learning over performance
            const orientationCoachingPrompt = generateOrientationCoachingPrompt(
              {
                age: undefined,
                gender: undefined,
                height: undefined,
                weight: undefined,
                bmi: undefined,
                experienceLevel: "intermediate",
                recentRunCount: 0,
                hasGpsData: false,
                averagePace: undefined,
                maxHeartRate: undefined,
                restingHeartRate: undefined,
              },
              {
                needsOrientation: true,
                recommendedDistance: w.distance || 5,
                recommendedPace: undefined,
                targetHeartRateZone: { min: 120, max: 140, label: "Zone 2" },
                orientationBrief: "Fitness assessment run",
                postOrientationPlan: "Results will personalize your plan",
              },
              "5k" // Default goal type for orientation
            );
            
            // For orientation, create a simplified briefing that includes the special prompt
            coaching = {
              preRunBrief: orientationCoachingPrompt.substring(0, 500), // Use first part as brief
              sessionStructure: {
                phases: [
                  {
                    name: "Warm-up",
                    duration: "5 min",
                    description: "Easy jog to get body ready"
                  },
                  {
                    name: "Main Run",
                    duration: `${Math.round((w.distance || 5) / 6)} minutes`,
                    description: "Steady, conversational pace"
                  },
                  {
                    name: "Cool-down",
                    duration: "5 min",
                    description: "Easy jog to finish"
                  }
                ]
              },
              aiDeterminedTone: "encouraging",
              aiDeterminedIntensity: "comfortable",
              coachingStyle: "assessment",
              insightFilters: ["form_check", "effort_feedback", "encouragement"],
              toneReasoning: "Orientation session - focus on confidence and learning"
            };
          } else {
            // Standard workout coaching generation
            coaching = await generateSessionInstructions(userId, w.workoutId, {
              userId,
              plannedWorkoutId: w.workoutId,
              workoutType: w.workoutType,
              intensity: w.intensity,
              sessionGoal: w.sessionGoal ?? undefined,
              sessionIntent: w.sessionIntent ?? undefined,
              intervalCount: w.intervalCount ?? undefined,
              distance: w.distance ?? undefined,
              duration: w.duration ?? undefined,
            });
          }

          const instructionResult = await db
            .insert(sessionInstructions)
            .values({
              plannedWorkoutId: w.workoutId,
              preRunBrief: coaching.preRunBrief,
              sessionStructure: coaching.sessionStructure,
              aiDeterminedTone: coaching.aiDeterminedTone,
              aiDeterminedIntensity: coaching.aiDeterminedIntensity,
              coachingStyle: coaching.coachingStyle,
              insightFilters: coaching.insightFilters,
              toneReasoning: coaching.toneReasoning,
            })
            .returning({ id: sessionInstructions.id });

          if (instructionResult && instructionResult.length > 0) {
            await db
              .update(plannedWorkouts)
              .set({ sessionInstructionsId: instructionResult[0].id })
              .where(eq(plannedWorkouts.id, w.workoutId));
          }
        } catch (err) {
          console.warn(`[SessionInstructions] Failed for workout ${w.workoutId}:`, err);
        }
      })
    );
    console.log(`[SessionInstructions] Batch ${Math.floor(i / BATCH_SIZE) + 1}/${Math.ceil(workouts.length / BATCH_SIZE)} complete`);
  }

  console.log(`[SessionInstructions] Background generation complete for ${workouts.length} workouts`);
}

/**
 * Get default plan duration based on goal type and experience level
 */
function getPlanDuration(goalType: string, experienceLevel: string): number {
  const durations: Record<string, Record<string, number>> = {
    "5k": { beginner: 8, intermediate: 8, advanced: 6 },
    "10k": { beginner: 10, intermediate: 8, advanced: 8 },
    "half_marathon": { beginner: 14, intermediate: 12, advanced: 10 },
    "marathon": { beginner: 20, intermediate: 18, advanced: 16 },
    "ultra": { beginner: 24, intermediate: 20, advanced: 18 },
  };

  // Normalize fitness level to beginner/intermediate/advanced
  // The app sends values like "Regular", "Casual", "Committed", etc.
  // Guard against null/undefined/empty string before calling .toLowerCase()
  if (!experienceLevel || experienceLevel.trim() === '') {
    return durations[goalType]?.['intermediate'] ?? 8;
  }
  const level = experienceLevel.toLowerCase();
  let normalizedLevel: string;
  if (['newcomer', 'beginner', 'casual'].includes(level)) {
    normalizedLevel = 'beginner';
  } else if (['regular', 'committed', 'intermediate'].includes(level)) {
    normalizedLevel = 'intermediate';
  } else if (['competitive', 'advanced', 'elite', 'professional'].includes(level)) {
    normalizedLevel = 'advanced';
  } else {
    normalizedLevel = 'intermediate'; // safe default
  }

  return durations[goalType]?.[normalizedLevel] ?? 8;
}

/**
 * Adapt training plan based on recent performance
 */
export async function adaptTrainingPlan(
  planId: string,
  reason: string,
  userId: string,
  options?: {
    sessionCompliance?: {
      sessionType?: string;
      hrZoneHighAlerts: number;   // how many times HR went above zone
      hrZoneLowAlerts: number;    // how many times HR dropped below zone
      paceDeviationAlerts: number;// how many pace deviation alerts fired
      intervalsCompleted?: number;
      intervalsFailed?: number;
      overallAdherence: "good" | "moderate" | "poor";
    };
    fullAssessment?: {
      adjustmentType?: string;
      recommendation?: string;
    };
    hasHeartRateData?: boolean;  // Whether this runner has HR monitoring — gates zone-based language
  }
): Promise<void> {
  try {
    // Get plan
    const plan = await db
      .select()
      .from(trainingPlans)
      .where(eq(trainingPlans.id, planId))
      .limit(1);

    if (!plan[0]) {
      throw new Error("Training plan not found");
    }

    // Get current fitness
    const fitness = await getCurrentFitness(userId);

    // Get user profile for prosthetic context
    const userProfile = await db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    // Get completed workouts
    const completedWorkouts = await db
      .select()
      .from(plannedWorkouts)
      .where(
        and(
          eq(plannedWorkouts.trainingPlanId, planId),
          eq(plannedWorkouts.isCompleted, true)
        )
      );

    // Fetch the next 7 upcoming incomplete workouts — the AI needs these IDs to generate
    // specific, actionable adjustments. Without real workout IDs, changes can't be applied.
    const upcomingWorkouts = await db
      .select({
        id: plannedWorkouts.id,
        dayOfWeek: plannedWorkouts.dayOfWeek,
        scheduledDate: plannedWorkouts.scheduledDate,
        workoutType: plannedWorkouts.workoutType,
        distance: plannedWorkouts.distance,
        intensity: plannedWorkouts.intensity,
        description: plannedWorkouts.description,
        intervalCount: plannedWorkouts.intervalCount,
        intervalDistanceMeters: plannedWorkouts.intervalDistanceMeters,
      })
      .from(plannedWorkouts)
      .where(
        and(
          eq(plannedWorkouts.trainingPlanId, planId),
          eq(plannedWorkouts.isCompleted, false)
        )
      )
      .orderBy(plannedWorkouts.scheduledDate)
      .limit(7);

    // Whether this runner has a heart rate monitor — gates all HR zone language in the prompt
    const hasHR = options?.hasHeartRateData ?? true; // default true (conservative) if not provided

    // Build session compliance section if available
    const complianceSection = options?.sessionCompliance
      ? `
SESSION PERFORMANCE DETAILS:
- Session type: ${options.sessionCompliance.sessionType || "run"}
${hasHR
  ? `- HR above zone alerts fired: ${options.sessionCompliance.hrZoneHighAlerts} times
- HR below zone alerts fired: ${options.sessionCompliance.hrZoneLowAlerts} times`
  : `- HR zone alerts: not applicable (runner has no heart rate device)`}
- Pace deviation alerts fired: ${options.sessionCompliance.paceDeviationAlerts} times
${options.sessionCompliance.intervalsCompleted != null ? `- Intervals completed: ${options.sessionCompliance.intervalsCompleted}` : ""}
${options.sessionCompliance.intervalsFailed != null ? `- Intervals failed/cut short: ${options.sessionCompliance.intervalsFailed}` : ""}
- Overall session adherence: ${options.sessionCompliance.overallAdherence}`
      : "";

    // Build upcoming workouts section so AI can generate specific workout IDs in its response
    const upcomingSection = upcomingWorkouts.length > 0
      ? `
UPCOMING WORKOUTS (next ${upcomingWorkouts.length} sessions):
${upcomingWorkouts.map((w, i) => `${i + 1}. ID="${w.id}" | ${w.workoutType} | ${w.distance ?? "?"}km | intensity=${w.intensity ?? "?"} | ${w.scheduledDate ? new Date(w.scheduledDate).toDateString() : "unscheduled"}`).join("\n")}`
      : "\nNo upcoming workouts found.";

    const aiRunnerProfile = (await getRunnerProfile(userId).catch(() => null))?.profile ?? null;

    // Check if runner has prosthetic/AFO
    const hasProsthetic = userProfile?.[0]?.injuryHistory && Array.isArray(userProfile[0].injuryHistory) && 
      userProfile[0].injuryHistory.some((i: any) => i.isProstheticOrAFO === true);
    const prostheticAdaptContext = hasProsthetic ? `
⚠️ PROSTHETIC/ORTHOTIC DEVICE CONTEXT: This athlete uses a prosthetic or orthotic device. 
When suggesting adjustments:
• Respect conservative progression principles specific to prosthetic users
• Consider prosthetic-specific fatigue (may differ from standard aerobic fatigue)
• Monitor non-prosthetic limb compensation patterns
• Maintain safety and confidence as primary priorities in progression decisions` : '';

    const sessionTypeAdaptContext = userProfile?.[0]?.defaultSessionType ? `
✓ ATHLETE PREFERENCE: This runner prefers ${userProfile[0].defaultSessionType} sessions. Maintain this preference in adaptations.` : '';

    const prompt = `As an expert running coach, adapt this training plan based on real session performance data.${prostheticAdaptContext}${sessionTypeAdaptContext}

REASON FOR ADAPTATION: ${reason}
${options?.fullAssessment?.recommendation ? `INITIAL ASSESSMENT: ${options.fullAssessment.recommendation}` : ""}

TRAINING PLAN:
- Goal: ${plan[0].goalType}
- Current Week: ${plan[0].currentWeek}/${plan[0].totalWeeks}
- Experience Level: ${plan[0].experienceLevel}
- Current Fitness (CTL): ${fitness?.ctl || "N/A"}
- Training Status: ${fitness?.status || "N/A"}
- Completed workouts so far: ${completedWorkouts.length}
${complianceSection}
${upcomingSection}

${!hasHR ? `⚠️ IMPORTANT: This runner has NO heart rate monitor. NEVER reference heart rate zones, BPM values, zone 1/2/3/4/5, or any HR-based targets in descriptions, summaries or suggestions. Use pace and effort level instead.\n\n` : ''}INSTRUCTIONS:
- Only adjust workouts that genuinely need it — not every session requires a change
- Use the exact workout IDs from the UPCOMING WORKOUTS list above in your response
${hasHR
  ? `- For HR zone adherence issues (many hr_zone_high alerts): reduce intensity of next hard session`
  : `- For pace adherence issues (too fast): reduce target pace or distance of next hard session`}
- For poor interval completion: reduce interval count or distance for next interval session
- For overtraining signals: add rest, reduce volume
- For underperformance: encourage consistency, don't increase load yet
- Keep changes minimal and targeted — 1-3 workouts maximum
${!hasHR ? `- Describe workouts using pace targets and perceived effort — NEVER heart rate zones` : ''}

Respond with ONLY valid JSON in this exact format:
{
  "summary": "2-3 sentence explanation of what you're changing and why, written directly to the runner",
  "changeCount": 2,
  "upcoming_workout_adjustments": [
    {
      "workoutId": "exact-id-from-list-above",
      "newIntensity": "z2",
      "newWorkoutType": "easy",
      "newDescription": "${hasHR ? 'Easy recovery run — keep heart rate in zone 2 the whole way' : 'Easy recovery run — keep the pace conversational and comfortable'}",
      "newDistance": 6.0,
      "skip": false
    }
  ]
}`;

    const response = await planChat({
      task: "plan-adaptation",
      openaiModel: "gpt-4o",
      messages: [
        {
          role: "system",
          content: `You are an expert running coach adapting a training plan based on session performance data. You have access to specific upcoming workout IDs and must reference them exactly. Respond with JSON only.${runnerProfileBlock(aiRunnerProfile)}`
        },
        {
          role: "user",
          content: prompt
        }
      ],
      temperature: 0.6,
      maxTokens: 800,
    });

    const adaptation = JSON.parse(response.choices[0].message.content || "{}");

    // Save adaptation — `changes` is now in the correct format for acceptAndApplyAdaptation
    await db.insert(planAdaptations).values({
      trainingPlanId: planId,
      reason,
      changes: adaptation,
      aiSuggestion: adaptation.summary,
      userAccepted: false,
    });

    console.log(`✅ Plan adaptation created for ${reason} (${adaptation.changeCount ?? 0} workout(s) targeted)`);
  } catch (error) {
    console.error("Error adapting training plan:", error);
    throw error;
  }
}

/**
 * Mark workout as completed and link to run.
 * Updates both sides of the relationship:
 *   - planned_workouts.is_completed / completed_run_id
 *   - runs.linked_workout_id (so plan-adherence filters work correctly)
 */
export async function completeWorkout(
  workoutId: string,
  runId: string
): Promise<void> {
  // First, fetch the workout so we can copy plan context onto the run
  const [workout] = await db
    .select()
    .from(plannedWorkouts)
    .where(eq(plannedWorkouts.id, workoutId));

  await db
    .update(plannedWorkouts)
    .set({
      isCompleted: true,
      completedRunId: runId,
    })
    .where(eq(plannedWorkouts.id, workoutId));

  // Mirror the link on the run so plan-adherence queries work
  await db
    .update(runs)
    .set({
      linkedWorkoutId: workoutId,
      linkedPlanId: workout?.trainingPlanId ?? null,
      workoutType: workout?.workoutType ?? null,
      workoutIntensity: workout?.intensity ?? null,
      workoutDescription: workout?.description ?? null,
    })
    .where(eq(runs.id, runId));
}

/**
 * Reassess all active training plans for a user based on a completed/updated run.
 * This allows the AI Coach to adapt the plan based on actual progress.
 */
export async function reassessTrainingPlansWithRunData(
  userId: string,
  runId: string
): Promise<void> {
  try {
    // Get the completed run
    const runData = await db
      .select()
      .from(runs)
      .where(eq(runs.id, runId))
      .limit(1);

    if (!runData[0]) {
      console.warn(`[Plan Reassessment] Run ${runId} not found`);
      return;
    }

    const run = runData[0];

    // Get all active training plans for this user
    const activePlans = await db
      .select()
      .from(trainingPlans)
      .where(
        and(
          eq(trainingPlans.userId, userId),
          eq(trainingPlans.status, "active")
        )
      );

    if (activePlans.length === 0) {
      console.log(`[Plan Reassessment] No active plans for user ${userId}`);
      return;
    }

    // Get user profile for context
    const user = await db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    const userProfile = user[0];

    // Get current fitness metrics
    const fitness = await getCurrentFitness(userId);

    // Process each active plan
    for (const plan of activePlans) {
      try {
        console.log(`[Plan Reassessment] Reassessing plan ${plan.id} with run data`);

        // Get recent runs (last 10) to show progress
        const recentRuns = await db
          .select()
          .from(runs)
          .where(eq(runs.userId, userId))
          .orderBy(desc(runs.completedAt))
          .limit(10);

        // Get completed workouts for this plan
        const completedWorkouts = await db
          .select()
          .from(plannedWorkouts)
          .where(
            and(
              eq(plannedWorkouts.trainingPlanId, plan.id),
              eq(plannedWorkouts.isCompleted, true)
            )
          );

        // ── NEW: Fetch coaching events from this session to compute compliance ──
        // These events were logged by the live coaching engine during the run.
        // They tell us exactly how often the runner deviated from targets.
        let sessionEvents: any[] = [];
        try {
          sessionEvents = await db
            .select()
            .from(coachingSessionEvents)
            .where(eq(coachingSessionEvents.runId, runId));
        } catch (tableError: any) {
          // Table might not exist yet in this database - continue with empty events
          if (tableError.message?.includes('does not exist')) {
            console.warn(`[Plan Reassessment] coaching_session_events table not found - continuing without session coaching data`);
            sessionEvents = [];
          } else {
            throw tableError;
          }
        }

        // Compute session compliance from coaching events
        const hrZoneHighAlerts  = sessionEvents.filter(e => e.eventType === "hr_zone_high").length;
        const hrZoneLowAlerts   = sessionEvents.filter(e => e.eventType === "hr_zone_low").length;
        const paceTooFastAlerts = sessionEvents.filter(e => e.eventType === "pace_too_fast").length;
        const paceTooSlowAlerts = sessionEvents.filter(e => e.eventType === "pace_too_slow").length;
        const paceDeviationAlerts = paceTooFastAlerts + paceTooSlowAlerts;
        const intervalsCompleted = sessionEvents.filter(e => e.eventType === "rep_end").length;
        const repStarts = sessionEvents.filter(e => e.eventType === "rep_start").length;
        const intervalsFailed = Math.max(0, repStarts - intervalsCompleted);

        // Overall adherence: poor if many HR zone violations, moderate if some, good otherwise
        const totalDeviations = hrZoneHighAlerts + paceDeviationAlerts;
        const overallAdherence: "good" | "moderate" | "poor" =
          totalDeviations >= 6 ? "poor" :
          totalDeviations >= 3 ? "moderate" : "good";

        // Session compliance object (passed to adaptTrainingPlan if adjustment needed)
        const sessionCompliance = {
          sessionType: run.workoutType || undefined,
          hrZoneHighAlerts,
          hrZoneLowAlerts,
          paceDeviationAlerts,
          intervalsCompleted,
          intervalsFailed,
          overallAdherence,
        };

        // Determine if the runner has heart rate data — used to guard HR zone references in AI prompts.
        // Check current run AND last 10 runs: if none have HR data, treat as a non-HR user.
        const currentRunHasHR = !!(run.avgHeartRate && run.avgHeartRate > 0);
        const historicRunsHaveHR = recentRuns.some(r => r.avgHeartRate && r.avgHeartRate > 0);
        const hasHeartRateData = currentRunHasHR || historicRunsHaveHR;

        // Build session compliance string for the reassessment prompt
        const complianceText = sessionEvents.length > 0
          ? `
SESSION COACHING DATA (from live AI coaching during the run):
${hasHeartRateData ? `- HR above zone alerts: ${hrZoneHighAlerts} times${hrZoneHighAlerts > 3 ? " ⚠️ SIGNIFICANT — runner consistently above target zone" : ""}
- HR below zone alerts: ${hrZoneLowAlerts} times` : `- HR zone alerts: not applicable (runner has no heart rate device)`}
- Pace deviation alerts: ${paceDeviationAlerts} times
- Intervals completed: ${intervalsCompleted} (started: ${repStarts})
- Overall session adherence: ${overallAdherence.toUpperCase()}
- Total coaching cues delivered: ${sessionEvents.length}`
          : "\nNo in-session coaching data available for this run.";

        // Check if runner has prosthetic/AFO in injury history
        const hasProsthetic = userProfile?.injuryHistory && Array.isArray(userProfile.injuryHistory) && 
          userProfile.injuryHistory.some((i: any) => i.isProstheticOrAFO === true);
        const prostheticContext = hasProsthetic ? `
⚠️ PROSTHETIC/ORTHOTIC DEVICE CONTEXT: This athlete uses a prosthetic or orthotic device. 
When evaluating plan adjustments, remember:
• Prosthetic-specific fatigue may differ from standard aerobic fatigue
• Non-prosthetic limb compensation patterns inform progression decisions
• Terrain and surface considerations are important for prosthetic users
• Conservative progression may be more appropriate than standard plans` : '';

        // Check for new injuries added since plan creation
        // Match on id first (most accurate), fall back to bodyPart for legacy records without id
        const planInjuries: any[] = plan.injuriesAtCreation ? JSON.parse(plan.injuriesAtCreation) : [];
        const currentInjuries: any[] = userProfile?.injuryHistory || [];
        const planInjuryIds = new Set(planInjuries.map((i: any) => i.id).filter(Boolean));
        const planInjuryBodyParts = new Set(planInjuries.filter((i: any) => !i.id).map((i: any) => i.bodyPart));
        const newInjuries = currentInjuries.filter((current: any) => {
          // Skip healed injuries — they are not active constraints
          if (['healed','HEALED'].includes(current.status)) return false;
          if (current.id && planInjuryIds.has(current.id)) return false;
          if (!current.id && planInjuryBodyParts.has(current.bodyPart)) return false;
          return true;
        });
        const newInjuryContext = newInjuries.length > 0 ? `
⚠️ NEW INJURIES SINCE PLAN CREATION:
${newInjuries.map((i: any) => `• ${i.bodyPart}${i.isProstheticOrAFO ? ` (${i.prostheticType})` : ''} — ${i.status}`).join('\n')}
These are NEW constraints not present in the original plan. Prioritise managing these.` : '';

        // Check for session type preference
        const sessionTypeContext = userProfile?.defaultSessionType ? `
✓ ATHLETE PREFERENCE: This runner prefers ${userProfile.defaultSessionType} sessions. Maintain this preference in any plan adjustments.` : '';

        // Build AI prompt for plan reassessment
        const prompt = `As an expert running coach, reassess this training plan based on real session performance data including live coaching signals from the run.${prostheticContext}${newInjuryContext}${sessionTypeContext}

TRAINING PLAN DETAILS:
- Goal: ${plan.goalType}
- Current Week: ${plan.currentWeek}/${plan.totalWeeks}
- Experience Level: ${plan.experienceLevel}
- Days Per Week: ${plan.daysPerWeek}
- Target Distance: ${plan.targetDistance} km
- Target Date: ${plan.targetDate || 'Flexible'}

RUNNER PROFILE:
- Age: ${ageFromDob(userProfile?.dob) ?? 'Unknown'}
- Fitness Level: ${userProfile?.fitnessLevel || 'Not specified'}
- Current CTL (Fitness): ${fitness?.ctl || 'N/A'}
- Training Status: ${fitness?.status || 'N/A'}
${(() => {
  const activeInjuriesForPrompt = (userProfile?.injuryHistory || []).filter((i: any) =>
    !['healed','HEALED'].includes(i.status)
  );
  return activeInjuriesForPrompt.length > 0
    ? `- Active Injuries: ${activeInjuriesForPrompt.map((i: any) => `${i.bodyPart} (${i.status}${i.severity ? ', ' + i.severity : ''})`).join('; ')}`
    : '';
})()}

RECENT RUN (Just Completed):
- Workout Type: ${run.workoutType || 'general run'}
- Distance: ${(run.distance > 200 ? run.distance / 1000 : run.distance).toFixed(2)} km
- Duration: ${(run.duration > 86400 ? run.duration / 1000 : run.duration / 60).toFixed(0)} minutes
- Pace: ${run.avgPace || 'N/A'}
${hasHeartRateData
  ? `- Avg Heart Rate: ${run.avgHeartRate || 'N/A'} bpm\n- Max Heart Rate: ${run.maxHeartRate || 'N/A'} bpm`
  : `- Heart Rate: No heart rate device — do NOT reference HR zones or bpm values in any suggestions`}
- Elevation Gain: ${run.elevationGain || 0} m
${complianceText}

PLAN PROGRESS:
- Completed workouts in plan: ${completedWorkouts.length}
- Recent runs in last 10: ${recentRuns.length}

${!hasHeartRateData ? `⚠️ IMPORTANT: This runner has NO heart rate monitor. Never reference heart rate zones, BPM targets, or zone-based metrics in your reason, recommendation, or any workout descriptions. Use pace and perceived effort instead.\n\n` : ''}KEY QUESTIONS TO ANSWER:
1. Was the session completed as intended? (check distance vs target, pace deviation alerts)
${hasHeartRateData
  ? `2. Does the HR zone data suggest the runner is struggling (consistently above zone) or coasting (consistently below)?`
  : `2. Does the pace data suggest the runner went too hard or too easy? (use pace deviation alerts)`}
3. Are intervals being completed fully? (check intervalsCompleted vs repStarts)
4. Does the training load need to change based on this run?

Provide your assessment in JSON format:
{
  "needsAdjustment": true/false,
  "reason": "Specific explanation referencing the actual coaching data (e.g. pace alerts, interval completion)${hasHeartRateData ? ', HR alerts' : ''}",
  "adjustmentType": "none" | "volume_reduction" | "volume_increase" | "intensity_adjustment" | "recovery_addition",
  "recommendation": "Specific coaching recommendation for the runner"
}`;

        const aiRunnerProfileForReassess = (await getRunnerProfile(userId).catch(() => null))?.profile ?? null;

        const response = await planChat({
          task: "plan-reassessment",
          openaiModel: "gpt-4o",
          messages: [
            {
              role: "system",
              content: `You are an expert running coach providing training plan reassessments based on run data. Respond with JSON only. Be balanced - not every run requires plan changes.${runnerProfileBlock(aiRunnerProfileForReassess)}`,
            },
            {
              role: "user",
              content: prompt,
            },
          ],
          temperature: 0.7,
          maxTokens: 600,
        });

        const assessment = JSON.parse(
          response.choices[0].message.content || "{}"
        );

        console.log(
          `[Plan Reassessment] Assessment for plan ${plan.id}:`,
          JSON.stringify(assessment, null, 2)
        );

        // ── Persist the coaching insight to the run record ───────────────────
        // Store reason + recommendation on the run regardless of whether plan
        // adjustment is needed — these insights are shown in the post-run AI
        // summary (even for users without a plan, this path only runs for plan
        // users, but the insight is always valuable).
        try {
          await db.update(runs)
            .set({ coachingInsight: {
              reason:         assessment.reason         || null,
              recommendation: assessment.recommendation || null,
              adjustmentType: assessment.adjustmentType || 'none',
              needsAdjustment: !!assessment.needsAdjustment,
              generatedAt:    new Date().toISOString(),
            } } as any)
            .where(eq(runs.id, runId));
          console.log(`[Plan Reassessment] Coaching insight saved to run ${runId}`);
        } catch (insightErr: any) {
          console.warn(`[Plan Reassessment] Could not save coaching insight to run: ${insightErr?.message}`);
        }

        // If adjustments are needed, trigger plan adaptation
        // Pass session compliance + assessment context so the AI can generate specific, targeted changes
        if (assessment.needsAdjustment) {
          console.log(
            `[Plan Reassessment] Triggering adaptation for plan ${plan.id}: ${assessment.reason}`
          );
          await adaptTrainingPlan(
            plan.id,
            `run_data_feedback: ${assessment.reason}`,
            userId,
            {
              sessionCompliance,
              fullAssessment: {
                adjustmentType: assessment.adjustmentType,
                recommendation: assessment.recommendation,
              },
              hasHeartRateData,
            }
          );
        } else {
          console.log(
            `[Plan Reassessment] Plan ${plan.id} performing well, no adjustments needed`
          );
        }
      } catch (planError: any) {
        console.error(
          `[Plan Reassessment] Error reassessing plan ${plan.id}:`,
          planError.message
        );
        // Continue processing other plans if one fails
      }
    }

    console.log(
      `✅ Plan reassessment completed for user ${userId} with run ${runId}`
    );
  } catch (error) {
    console.error(
      "[Plan Reassessment] Error in reassessTrainingPlansWithRunData:",
      error
    );
    // Don't throw - this is a background process
  }
}
