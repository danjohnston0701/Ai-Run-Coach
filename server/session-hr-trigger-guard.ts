/**
 * Heart-rate trigger guard for session coaching plans (2026-12-16, Ravi's fartlek).
 *
 * The AI writes reactive HR triggers with literal numbers and no phase: "hr < 150 AND
 * elapsed_min > 10 → push slightly above 150 bpm". Both apps evaluate a trigger in EVERY phase
 * (Android also falls back to the plan-wide band when a phase has none), so in Ravi's
 * 6 × (1 min surge, 2 min recovery) fartlek the "push above 150" cue could fire during
 * recoveries while the recovery phase was asking him to get under 130: contradictory prompts.
 * And heart rate lags effort by 30–60 s, so it can't settle into a band inside a short rep at all.
 *
 * Rules, applied whenever a plan is generated, read from cache or loaded, so cached plans and
 * installed apps get them with no regeneration or app update:
 *  1. Short reps (any repeated work phase ≤ 3 min, or ≤ 800 m when it ends on distance): no
 *     reactive HR triggers, and `coachingPolicy.heartRateTriggersAllowed = false` (silences the
 *     iOS native HR fallback, which compares against the whole workout's band; Android's HR timer
 *     is already off in interval sessions). Reps are coached on pace and effort.
 *  2. Otherwise each HR trigger is tied to its own phase(s): one copy per phase that has the
 *     matching bound (targetHRMax for "hr >", targetHRMin for "hr <"), conditioned on
 *     "phase == <name>" and the phase's own band token, with the literal number in its messages
 *     swapped for the token. No HR cues in recovery phases (HR lags the drop in effort), and
 *     "push your heart rate up" never fires in a warm-up or cool-down. Plans with no per-phase bands are left as they were (one band, no
 *     contradiction possible).
 * Effort-led sessions (walk-run, orientation, reintroduce running) are skipped: their HR
 * triggers are already a fixed safety ceiling (`relaxHrAlertsForEffortLedSessions`).
 *
 * Idempotent: scoped copies carry a phase clause and are never rewritten again.
 */
import type { SessionCoachingPlan, SessionCoachingPhase, SessionCoachingTrigger } from "./ai-service";

const SHORT_REP_MAX_MIN = 3;
const SHORT_REP_MAX_KM = 0.8;
const EFFORT_LED_TYPES = new Set(["walk_run", "orientation"]);
const EFFORT_LED_GOALS = new Set(["reintroduce_running"]);
const NOT_REACTIVE_TYPES = new Set([
  "phase_start", "phase_end", "rep_start", "rep_end", "recovery_start", "rep_midpoint",
  "session_complete", "session_end",
]);
const HR_CLAUSE = /^hr\s*([<>]=?)\s*(.+)$/i;

function isRecoveryName(name: string): boolean {
  const n = name.toLowerCase();
  return n.startsWith("recovery") || n.startsWith("walk") || n.startsWith("rest") || n.startsWith("float");
}

function isWarmCool(name: string): boolean {
  return /warm|cool/i.test(name);
}

function isWorkRepPhase(p: SessionCoachingPhase): boolean {
  return (p.repetitions ?? 1) > 1 && !isRecoveryName(p.name) && !isWarmCool(p.name);
}

/** A repeated work phase too short for heart rate to settle into a band. */
export function isShortRepPhase(p: SessionCoachingPhase): boolean {
  if (!isWorkRepPhase(p)) return false;
  if ((p.durationMinutes ?? 0) > 0) return (p.durationMinutes as number) <= SHORT_REP_MAX_MIN;
  if ((p.distanceKm ?? 0) > 0) return (p.distanceKm as number) <= SHORT_REP_MAX_KM;
  return false;
}

function splitClauses(condition: string): string[] {
  return (condition ?? "").split(/\s+AND\s+/i).map(c => c.trim()).filter(Boolean);
}

/** A reactive trigger whose condition has exactly one heart-rate comparison. */
function hrClauseOf(t: SessionCoachingTrigger): { idx: number; op: string; rhs: string } | null {
  if (NOT_REACTIVE_TYPES.has(t.type) || t.frequency === "once") return null;
  const clauses = splitClauses(t.condition);
  const hits = clauses.map((c, idx) => ({ idx, m: c.match(HR_CLAUSE) })).filter(h => h.m);
  if (hits.length !== 1) return null;
  return { idx: hits[0].idx, op: hits[0].m![1], rhs: hits[0].m![2].trim() };
}

function hasPhaseClause(condition: string): boolean {
  return splitClauses(condition).some(c => /^phase\s*(==|!=)/i.test(c));
}

function swapNumber(text: string | undefined, num: string | null, token: string): string | undefined {
  if (!text || !num) return text;
  return text.replace(new RegExp(`\\b${num}\\b`, "g"), token);
}

export function applyHrTriggerGuard(plan: SessionCoachingPlan): SessionCoachingPlan {
  if (!plan || !Array.isArray(plan.phases) || !Array.isArray(plan.triggers)) return plan;
  if (EFFORT_LED_TYPES.has(plan.sessionType) || EFFORT_LED_GOALS.has(plan.sessionGoal)) return plan;

  // Rule 1 — short reps: coach on pace and effort, not heart rate.
  if (plan.phases.some(isShortRepPhase)) {
    const triggers = plan.triggers.filter(t => !hrClauseOf(t));
    const policyOff = plan.coachingPolicy?.heartRateTriggersAllowed === false;
    if (triggers.length === plan.triggers.length && policyOff) return plan;
    return {
      ...plan,
      triggers,
      coachingPolicy: { ...(plan.coachingPolicy ?? ({} as any)), heartRateTriggersAllowed: false },
    };
  }

  // Rule 2 — tie each HR trigger to the phases that have its bound.
  const phasesWithBands = plan.phases.filter(p => p.targetHRMin != null || p.targetHRMax != null);
  if (phasesWithBands.length === 0) return plan;

  let changed = false;
  const out: SessionCoachingTrigger[] = [];
  for (const t of plan.triggers) {
    const hr = hrClauseOf(t);
    if (!hr || hasPhaseClause(t.condition)) { out.push(t); continue; }
    changed = true;
    const isHigh = hr.op.startsWith(">");
    const token = isHigh ? "targetHRMax" : "targetHRMin";
    const literal = /^\d+$/.test(hr.rhs) ? hr.rhs : null;
    const others = splitClauses(t.condition).filter((_, i) => i !== hr.idx);
    for (const p of plan.phases) {
      const bound = isHigh ? p.targetHRMax : p.targetHRMin;
      if (bound == null) continue;
      // Recoveries get no HR cues at all: heart rate lags the drop in effort by a minute or
      // more, so "ease back below 140" straight after a hard block is the contradiction Ravi
      // heard, and the recovery cue already says to ease off. Never ask for MORE heart rate in
      // a warm-up or cool-down.
      if (isRecoveryName(p.name)) continue;
      if (!isHigh && isWarmCool(p.name)) continue;
      out.push({
        ...t,
        id: `${t.id}__${p.name}`,
        condition: [`phase == ${p.name}`, ...others, `hr ${hr.op} ${token}`].join(" AND "),
        message: swapNumber(t.message, literal, `{${token}}`) ?? t.message,
        alternativeMessages: t.alternativeMessages?.map(m => swapNumber(m, literal, `{${token}}`) ?? m),
      });
    }
  }
  return changed ? { ...plan, triggers: out } : plan;
}
