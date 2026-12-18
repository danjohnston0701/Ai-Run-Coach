// Heart-rate-led coaching for steady sessions (2026-12-18, Daniel's Zone 2 run).
//
// An easy, recovery or long run with a heart-rate band is coached on heart rate alone. The plan
// still carries a pace band (6:15–6:45 for Daniel), and the live cue prompt used to present both
// as targets: when he was at 7:10/km with heart rate 148 the prompt said "ABOVE zone" AND
// "SLOWER than target, too slow", and gpt-4o-mini answered "ease back to 6:30" (faster). Every
// cue of that run asked for 6:30 whatever he was doing.
//
// Rules here:
//  - Heart rate decides. Pace is a result: it is never given as a number to aim for.
//  - Above the band: ease the effort (shorter steps, walk a climb). In the band: no directive.
//    Below the band: fine on an easy day; at most "lift a touch if it feels too gentle".
//  - Walking or slowing on a climb to stay in the band is right, and is said so.
//  - A reply that breaks these is replaced by a fixed line built from the live numbers.
//  - The end of the session is never a correction: final-stretch and session_complete lines are fixed.
//
// sanitizeSessionPlanForDelivery() also cleans every coaching plan as it is served (cached plans
// too, no regeneration): impossible conditions ("remaining_m <= 500 AND remaining_m > 500") and,
// for these sessions, the brief, the low-HR trigger, and templates that state a verdict
// ("right in the zone, pace is good") whatever the numbers are.
import { classifySession } from "./plan-quality";
import type { SessionCoachingPlan, SessionCoachingTrigger } from "./ai-service";

const STEADY = new Set(["easy", "recovery", "long"]);

/** easy / recovery / long (by type name, e.g. "easy", "long_run", "recovery"). */
export function isSteadySessionType(sessionType?: string | null): boolean {
  if (!sessionType) return false;
  return STEADY.has(classifySession(sessionType));
}

/**
 * A live cue belongs to a heart-rate-led session: a steady session type, a heart-rate ceiling,
 * and not inside a rep (strides at the end of an easy run are coached as reps).
 */
export function isHrLedCue(p: { sessionType?: string | null; phaseHRMax?: number | null; currentRepNumber?: number | null }): boolean {
  return isSteadySessionType(p.sessionType) && !!p.phaseHRMax && p.phaseHRMax > 0 && !p.currentRepNumber;
}

export type HrBandStatus = "above" | "in" | "below" | "unknown";

export function hrBandStatus(hr: number | null | undefined, min?: number | null, max?: number | null): HrBandStatus {
  if (!hr || hr <= 0 || !max) return "unknown";
  if (hr > max) return "above";
  if (min && hr < min) return "below";
  return "in";
}

/** Walking cadence, or a climb steep enough that slowing/walking is the right call. */
export function isWalkingOrClimbing(cadence?: number | null, grade?: number | null): boolean {
  return (!!cadence && cadence > 0 && cadence < 130) || (grade != null && grade >= 4);
}

const FINAL_TYPES = /^final_(500|250|100)m/;
const COMPLETE_TYPES = /session_complete|session_end/;
// Not plain "form": it matches perFORMance_summary, which turned halfway into a form tip.
const FORM_TYPES = /technique|(^|_)form|cadence|stride|posture/;
const BREATH_TYPES = /breath/;
const PROGRESS_TYPES = /progress_update|performance_summary|km_split|milestone|halfway/;

export const isFinalStretchType = (t: string) => FINAL_TYPES.test(t);
/** km splits and halfway: on a heart-rate-led session these are fixed lines, never the AI. */
export const isProgressMilestone = (t: string, id?: string | null) =>
  /progress_update|performance_summary|km_split|halfway|milestone/.test(`${t} ${id ?? ""}`);
export const isCompletionType = (t: string) => COMPLETE_TYPES.test(t);

/** The block added to the live prompt for a heart-rate-led cue. */
export function hrLedPromptBlock(p: {
  hr: number; hrMin?: number | null; hrMax: number; cadence?: number | null; grade?: number | null;
  triggerType: string; elapsedMin: number;
}): string {
  const status = hrBandStatus(p.hr, p.hrMin, p.hrMax);
  const band = `${p.hrMin ?? "?"}–${p.hrMax} bpm`;
  const walking = isWalkingOrClimbing(p.cadence, p.grade);
  const lines = [
    `━━ HEART-RATE-LED SESSION — THESE RULES OVERRIDE EVERYTHING ABOVE ━━`,
    `This session is coached on heart rate alone (band ${band}). Pace is a RESULT, not a target.`,
    `- NEVER say a pace number (no "6:30", no "minutes per kilometre") and never ask them to go faster or slower in pace terms.`,
    `- Heart rate is the only thing to correct, and only when it is ABOVE the band.`,
  ];
  if (status === "above") {
    lines.push(`- Right now heart rate ${p.hr} is ABOVE ${p.hrMax}. Ask them to ease the effort: shorter, lighter steps, relax, or walk a climb. Do not say a pace.`);
  } else if (status === "in") {
    lines.push(`- Right now heart rate ${p.hr} is IN the band. They are doing it right. Give NO instruction to change effort or pace — no "ease back", "pick it up", "dial it back".`);
  } else if (status === "below") {
    lines.push(`- Right now heart rate ${p.hr} is below ${p.hrMin}. That is fine on an easy day. At most: "you can lift the effort a touch if it feels too gentle". Never push.`);
  }
  if (walking) {
    lines.push(`- They are walking or on a climb${p.grade != null && p.grade >= 4 ? ` (${p.grade.toFixed(0)}% grade)` : ""}. Walking or slowing on climbs to keep heart rate down is exactly right on this session — say so if you mention it, never treat it as a problem.`);
  }
  if (FORM_TYPES.test(p.triggerType)) {
    lines.push(`- This cue is about FORM: talk about posture, relaxed shoulders, light quick steps or cadence. Not pace, not heart rate.${walking ? " They are walking: give a walking-form cue, no cadence number." : p.cadence ? ` Cadence is ${p.cadence} spm: at most nudge it by about 5 spm, never to a fixed 160+ on an easy run.` : ""}`);
  } else if (BREATH_TYPES.test(p.triggerType)) {
    lines.push(`- This cue is about BREATHING. Not pace.`);
  } else if (PROGRESS_TYPES.test(p.triggerType)) {
    lines.push(`- This is a progress check-in: say where they are (distance) and the heart rate honestly. Only call heart rate "in range" if it is.`);
  }
  if (p.elapsedMin < 5 && status === "above") {
    lines.push(`- It's the first few minutes: heart rate often overshoots while it settles. Keep it light: "let it settle", not a warning.`);
  }
  return lines.join("\n");
}

const PACE_MENTION = /\b\d{1,2}:\d{2}\b|\bper (kilomet|km|mile)|\b(six|seven|eight|five|nine|four)\s+minutes?\s+(and\s+)?\w+(\s+seconds?)?\s+(per|a)\b|\bminutes?\s+(and\s+\w+\s+seconds?\s+)?per\b/i;
const FASTER = /\bpick (it|the pace|things) up\b|\bspeed up\b|\bfaster\b|\bpush\b|\bpick up (the|that|your) pace\b|\breel in\b|\blift the pace\b/i;
const SLOWER = /\bease (back|off|it back)\b|\bslow (down|it down|it)\b|\bdial (it )?back\b|\bpull back\b|\bback off\b|\bchill it down\b|\bbring it down\b/i;

/** Why a reply breaks the heart-rate-led rules, or null when it's fine. */
export function hrLedViolation(message: string, status: HrBandStatus, triggerType = ""): string | null {
  if (!message) return "empty";
  // A form/breathing filler that turns into heart-rate advice skips the 20 s / 3 min heart-rate
  // rules ("Your heart rate is at 146. Ease back" from a breathing cue, replay 2026-12-18).
  if ((FORM_TYPES.test(triggerType) || BREATH_TYPES.test(triggerType)) &&
      /heart ?rate|\bbpm\b|beats per minute|ease (back|off)/i.test(message)) return "filler gives heart-rate advice";
  if (PACE_MENTION.test(message)) return "pace number";
  if (status !== "below" && FASTER.test(message)) return "asks for more effort";
  if (status !== "above" && SLOWER.test(message)) return "asks to ease back while in the band";
  return null;
}

const firstName = (n?: string | null) => (n ?? "").trim().split(/\s+/)[0] || "";
const pick = <T,>(xs: T[], seed: number) => xs[Math.abs(Math.round(seed)) % xs.length];

/** A fixed line from the live numbers — used when the AI reply breaks the rules or for the finish. */
export function hrLedFallback(p: {
  triggerType: string; triggerId?: string | null; hr: number; hrMin?: number | null; hrMax: number; cadence?: number | null;
  grade?: number | null; distanceKm: number; targetDistanceKm?: number | null; runnerName?: string | null;
  isWalk?: boolean;
}): string {
  const status = hrBandStatus(p.hr, p.hrMin, p.hrMax);
  const walkingOrClimb = isWalkingOrClimbing(p.cadence, p.grade);
  const seed = Math.floor(p.distanceKm * 10) + p.hr;
  const t = p.triggerType;
  if (isFinalStretchType(t)) return finalStretchLine(t, seed);
  if (isCompletionType(t)) return completionLine(p.distanceKm, p.targetDistanceKm, p.runnerName, p.isWalk);
  if (FORM_TYPES.test(t)) {
    return walkingOrClimb
      ? pick(["Walking the climb is fine. Tall posture, relaxed arms, then ease back into a jog at the top.",
              "Good call walking here. Stand tall, relax your shoulders, and jog again when it flattens."], seed)
      : pick(["Relax your shoulders and keep your steps light and quick under you.",
              "Tall posture, loose arms, soft quick steps. Easy and smooth."], seed);
  }
  if (BREATH_TYPES.test(t)) {
    return pick(["Check your breathing: you should be able to talk in full sentences. That's the effort for today.",
                 "Breathe low and relaxed. If you can chat, you're at the right effort."], seed);
  }
  if (PROGRESS_TYPES.test(t) || /halfway|km_split/.test(p.triggerId ?? "")) {
    const km = Math.floor(p.distanceKm + 0.05);
    const halfway = /halfway|performance_summary/.test(`${t} ${p.triggerId ?? ""}`);
    const where = halfway ? "Halfway." : km >= 1 ? `${km} kilometre${km === 1 ? "" : "s"} done.` : "Nice start.";
    const hrLine = status === "in" ? `Heart rate ${p.hr}, right in range.`
      : status === "above" ? `Heart rate ${p.hr}, just over ${p.hrMax}, so keep it gentle.`
      : status === "below" ? `Heart rate ${p.hr}, nice and easy.` : "";
    return `${where} ${hrLine} ${halfway ? "Same easy effort for the second half." : "Same easy effort from here."}`.replace(/\s+/g, " ").trim();
  }
  if (status === "above") {
    return walkingOrClimb
      ? `Heart rate ${p.hr}, over ${p.hrMax} on this climb. Walk it if you need to, that's the right call today.`
      : pick([`Heart rate ${p.hr}, a little over ${p.hrMax}. Ease the effort: shorter, lighter steps.`,
              `Heart rate's ${p.hr}. Soften the effort until it's back under ${p.hrMax}. Walk a few steps if you need to.`], seed);
  }
  if (status === "below") return `Heart rate ${p.hr}, nice and easy. Lift the effort a touch only if it feels too gentle.`;
  return pick([`Heart rate ${p.hr}, right where it should be. Keep it this easy.`,
               `That's it, heart rate ${p.hr} and in range. Don't worry about the pace.`], seed);
}

export function finalStretchLine(triggerType: string, seed = 0): string {
  const m = triggerType.match(/final_(\d+)m/)?.[1] ?? "100";
  return pick([`Last ${m} metres. Stay relaxed and smooth, no need to push.`,
               `${m} metres to go. Same easy effort right to the end.`], seed);
}

export function completionLine(distanceKm: number, targetKm?: number | null, runnerName?: string | null, isWalk?: boolean): string {
  const name = firstName(runnerName);
  const km = targetKm && targetKm > 0 ? targetKm : distanceKm;
  const kmText = km >= 1 ? `${Number.isInteger(km) ? km : km.toFixed(1)} km` : "session";
  return `That's your ${kmText} done${name ? `, ${name}` : ""}. An easy ${isWalk ? "walk" : "run"} in the bank, which is exactly what today was for. Nice work.`;
}

// ── Serving a coaching plan ───────────────────────────────────────────────────

function clausesOf(condition: string): string[] {
  return (condition ?? "").split(/\s+AND\s+/i).map(c => c.trim()).filter(Boolean);
}

/** Drop lower-bound clauses that contradict an upper bound on the same metric ("x <= 500 AND x > 500"). */
export function fixImpossibleCondition(condition: string): string {
  const cl = clausesOf(condition);
  const num = (c: string) => c.match(/^(\w+)\s*(<=|<|>=|>)\s*(-?\d+(?:\.\d+)?)$/);
  const uppers = new Map<string, number>();
  for (const c of cl) { const m = num(c); if (m && m[2].startsWith("<")) uppers.set(m[1], Math.min(uppers.get(m[1]) ?? Infinity, +m[3])); }
  const kept = cl.filter(c => {
    const m = num(c);
    if (!m || !m[2].startsWith(">")) return true;
    const up = uppers.get(m[1]);
    return up == null || +m[3] < up;
  });
  return kept.length === cl.length ? condition : kept.join(" AND ");
}

const isHrLow = (t: SessionCoachingTrigger) =>
  /hr_zone_low|hr_low|heart_rate_low/.test(t.type) || clausesOf(t.condition).some(c => /^hr\s*<=?\s*/i.test(c));
const isHrHigh = (t: SessionCoachingTrigger) =>
  /hr_zone_high|hr_high|heart_rate_high/.test(t.type) || clausesOf(t.condition).some(c => /^hr\s*>=?\s*/i.test(c));

/** A plan for a steady session coached on heart rate (no reps, an HR ceiling). */
export function isHrLedPlan(plan: SessionCoachingPlan): boolean {
  if (!plan || !isSteadySessionType(plan.sessionType)) return false;
  if ((plan.phases ?? []).some(p => (p.repetitions ?? 1) > 1)) return false;
  return (plan.phases ?? []).some(p => (p.targetHRMax ?? 0) > 0) || (plan.targetMetrics?.mainEffortHRMax ?? 0) > 0;
}

/** Shortest repeat for a periodic (form, breathing, check-in) cue on a heart-rate-led session. */
export const FILLER_MIN_PERIOD_S = 480;

export function sanitizeSessionPlanForDelivery(plan: SessionCoachingPlan): SessionCoachingPlan {
  if (!plan || !Array.isArray(plan.triggers)) return plan;
  let triggers = plan.triggers.map(t => {
    const condition = fixImpossibleCondition(t.condition);
    return condition === t.condition ? t : { ...t, condition };
  });
  if (!isHrLedPlan(plan)) return { ...plan, triggers };

  const hrMax = plan.targetMetrics?.mainEffortHRMax ?? plan.phases.find(p => p.targetHRMax)?.targetHRMax;
  const hrMin = plan.targetMetrics?.mainEffortHRMin ?? plan.phases.find(p => p.targetHRMin)?.targetHRMin;
  const km = plan.targetMetrics?.totalDistanceKm;
  const kind = classifySession(plan.sessionType);
  const what = kind === "recovery" ? "very easy" : kind === "long" ? "long and easy" : "easy";

  triggers = triggers
    // Below the band is fine on an easy day — "pick it up" while walking a hill was one of the contradictions.
    .filter(t => !isHrLow(t))
    .map(t => {
      if (isHrHigh(t) && t.frequency !== "once" && !/elapsed_min/.test(t.condition)) {
        // Heart rate overshoots while it settles in the first minutes; no warnings then.
        return { ...t, condition: `${t.condition} AND elapsed_min > 4` };
      }
      if (t.frequency === "once" && /^km_split_\d+$/.test(t.id)) {
        const n = t.id.split("_").pop();
        return { ...t, message: `${n} kilometre${n === "1" ? "" : "s"} done. Heart rate {hr}. Same easy effort.`,
          alternativeMessages: [`That's ${n} kilometre${n === "1" ? "" : "s"}. Heart rate {hr}. Keep it relaxed.`] };
      }
      if (t.frequency === "once" && /halfway|performance_summary/.test(`${t.id} ${t.type}`)) {
        return { ...t, message: "Halfway. Heart rate {hr}. Same easy effort for the second half.", alternativeMessages: [] };
      }
      const finalKey = [t.type, t.id].find(k => FINAL_TYPES.test(k));
      if (finalKey) {
        return { ...t, message: finalStretchLine(finalKey), alternativeMessages: [finalStretchLine(finalKey, 1)] };
      }
      if (COMPLETE_TYPES.test(t.type)) {
        return { ...t, message: completionLine(km ?? 0, km), alternativeMessages: [] };
      }
      if (/cadence/i.test(t.condition) || /cadence/i.test(t.message ?? "")) {
        return { ...t, message: "Cadence {cadence}. Keep your steps light and quick under you, no need to change the effort.",
          alternativeMessages: ["Light, quick steps. Cadence {cadence}, relaxed and smooth."] };
      }
      return t;
    })
    // Form/breathing fillers every 4–5 min plus splits and heart-rate cues made a cue every ~85 s
    // (the replay of Daniel's 18 Dec session): the same rate he called nagging. Each filler repeats
    // at most every 8 min; the apps also wait for 3 quiet minutes before one.
    .map(t => t.frequency === "periodic" && (t.frequencySeconds ?? 120) < FILLER_MIN_PERIOD_S
      ? { ...t, frequencySeconds: FILLER_MIN_PERIOD_S } : t);

  // A brief that quotes a pace band or a finishing time sets the wrong target for a heart-rate session.
  let preRunBrief = plan.preRunBrief;
  if (hrMax && (!preRunBrief || /per kilomet|\/km|\bminutes?\b.*\bper\b|should take|around \d+ minutes/i.test(preRunBrief))) {
    const dist = km && km > 0 ? `${Number.isInteger(km) ? km : km.toFixed(1)} km ` : "";
    preRunBrief = `${dist ? `${dist}${what} today` : `A ${what} session today`}. Keep your heart rate between ${hrMin ?? "the bottom of your range"} and ${hrMax}. ` +
      `Pace doesn't matter, so slow down or walk the climbs whenever you need to.`;
  }
  return { ...plan, triggers, preRunBrief };
}
