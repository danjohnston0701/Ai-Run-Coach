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
  triggerId?: string | null; splits?: SplitInfo[] | null; distanceKm?: number; targetDistanceKm?: number | null;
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
  const moment = momentBrief(p, status, walking);
  if (moment) lines.push("", moment);
  if (p.elapsedMin < 5 && status === "above") {
    lines.push(`- It's the first few minutes: heart rate often overshoots while it settles. Keep it light: "let it settle", not a warning.`);
  }
  return lines.join("\n");
}

const PACE_MENTION = /\b\d{1,2}:\d{2}\b|\bper (kilomet|km|mile)|\b(six|seven|eight|five|nine|four)\s+minutes?\s+(and\s+)?\w+(\s+seconds?)?\s+(per|a)\b|\bminutes?\s+(and\s+\w+\s+seconds?\s+)?per\b/i;
const FASTER = /\bpick (it|the pace|things) up\b|\bspeed up\b|\b(go|run|move|bit|little|slightly|get going) faster\b|\bpush\b|\bpick up (the|that|your) pace\b|\breel in\b|\blift the pace\b/i;
const SLOWER = /\bease (back|off|it back)\b|\bslow (down|it down|it)\b|\bdial (it )?back\b|\bpull back\b|\bback off\b|\bchill it down\b|\bbring it down\b/i;

/** Why a reply breaks the heart-rate-led rules, or null when it's fine. */
export function hrLedViolation(message: string, status: HrBandStatus, triggerType = ""): string | null {
  if (!message) return "empty";
  // A form/breathing filler that turns into heart-rate advice skips the 20 s / 3 min heart-rate
  // rules ("Your heart rate is at 146. Ease back" from a breathing cue, replay 2026-12-18).
  if ((FORM_TYPES.test(triggerType) || BREATH_TYPES.test(triggerType)) &&
      /heart ?rate (is |at |of )?\d|\bbpm\b|beats per minute|ease (back|off)/i.test(message)) return "filler gives heart-rate advice";
  if (PACE_MENTION.test(message)) return "pace number";
  if (status !== "below" && FASTER.test(message)) return "asks for more effort";
  if (status !== "above" && SLOWER.test(message)) return "asks to ease back while in the band";
  return null;
}

const firstName = (n?: string | null) => (n ?? "").trim().split(/\s+/)[0] || "";
const pick = <T,>(xs: T[], seed: number) => xs[Math.abs(Math.round(seed)) % xs.length];

/** A fixed line from the live numbers — used when the AI reply breaks the rules or for the finish. */
export function hrLedFallback(p: {
  triggerType: string; triggerId?: string | null; splits?: SplitInfo[] | null; hr: number; hrMin?: number | null; hrMax: number; cadence?: number | null;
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
    const insight = !halfway && splitInsightLine(p.splits, p.hr, p.hrMax);
    if (insight) return insight;
    const where = halfway ? "Halfway." : km >= 1 ? `${km} kilometre${km === 1 ? "" : "s"} done.` : "Nice start.";
    const hrLine = status === "in" ? `Heart rate ${p.hr}, right in range.`
      : status === "above" ? (p.hr - p.hrMax <= 5
          ? `Heart rate ${p.hr}, just over ${p.hrMax}, so keep it gentle.`
          : `Heart rate ${p.hr}, over ${p.hrMax}${walkingOrClimb ? " on this climb, so walk it if you need to." : ". Ease right back until it settles, a walk is fine."}`)
      : status === "below" ? `Heart rate ${p.hr}, nice and easy.` : "";
    const tail = status === "above" && p.hr - p.hrMax > 5 ? ""
      : halfway ? "Same easy effort for the second half." : "Same easy effort from here.";
    return `${where} ${hrLine} ${tail}`.replace(/\s+/g, " ").trim();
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

export function sanitizeSessionPlanForDelivery(plan: SessionCoachingPlan, opts: { cadenceTarget?: number } = {}): SessionCoachingPlan {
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
      ? { ...t, frequencySeconds: FILLER_MIN_PERIOD_S } : t)
    // The generic "Cadence 122. Keep your steps light" / "two in, two out" fillers are replaced by
    // coaching tied to the moment (coachingTriggers). Re-applied on every read, so idempotent.
    .filter(t => !t.id.startsWith(COACH_PREFIX) &&
      !(t.frequency === "periodic" && (FORM_TYPES.test(t.type) || BREATH_TYPES.test(t.type) || /cadence/i.test(t.message ?? ""))));
  triggers = [...coachingTriggers(opts.cadenceTarget ?? DEFAULT_CADENCE_TARGET, hrMax, plan.targetMetrics?.totalDistanceKm), ...triggers];

  // A brief that quotes a pace band or a finishing time sets the wrong target for a heart-rate
  // session. Keep the AI's own brief and drop only those sentences; the fixed brief is the fallback
  // when nothing is left (Daniel: coaching is AI-written, never swapped for pre-written lines).
  const PACE_SENTENCE = /per kilomet|\/km|\bminutes?\b.*\bper\b|should take|around \d+ minutes|\d:\d\d/i;
  let preRunBrief = plan.preRunBrief;
  if (hrMax && preRunBrief && PACE_SENTENCE.test(preRunBrief)) {
    const kept = (preRunBrief.match(/[^.!?]+[.!?]+/g) ?? [preRunBrief]).filter(x => !PACE_SENTENCE.test(x)).join(" ").trim();
    preRunBrief = kept.split(/\s+/).length >= 6 ? kept : "";
  }
  if (hrMax && !preRunBrief) {
    const dist = km && km > 0 ? `${Number.isInteger(km) ? km : km.toFixed(1)} km ` : "";
    preRunBrief = `${dist ? `${dist}${what} today` : `A ${what} session today`}. Keep your heart rate between ${hrMin ?? "the bottom of your range"} and ${hrMax}. ` +
      `Pace doesn't matter, so slow down or walk the climbs whenever you need to.`;
  }
  return { ...plan, triggers, preRunBrief };
}


// ── Coaching for easy runs (2026-12-18) ────────────────────────────────────────────────────────
// Daniel, after the Zone 2 replay: "all just heart rate too high". Easy sessions now get coaching
// tied to the moment: climbs and descents as they happen, cadence against his own target, form
// late in the run, and one line on why easy matters. All are periodic triggers with a condition
// ("at most every N s, only while this holds"), which both apps already evaluate, so installed apps
// get them too. Lines are fixed and varied (the AI's versions broke the rules: a breathing tip
// became "ease back", halfway never said halfway). Climb/descent skip the apps' 3-minute quiet rule.
export const COACH_PREFIX = "coach_";
/** No usable cadence history: the middle of the runners with data (cadence-target.ts). */
export const DEFAULT_CADENCE_TARGET = 158;

export function coachingTriggers(cadenceTarget: number, hrMax?: number | null, totalKm?: number | null): SessionCoachingTrigger[] {
  const T = Math.round(cadenceTarget);
  const low = T - 4;
  const flat = "grade < 3 AND grade > -3";
  return [
    // Climbs: at most every 12 min (a hilly 5 km had 7 at every 5 min, crowding out the rest).
    // Type "terrain_*" lets it skip the apps' 3-quiet-minutes rule; descents wait like the others.
    { id: "coach_climb", type: "terrain_climb", frequency: "periodic", frequencySeconds: 720,
      condition: "grade >= 4 AND remaining_m > 800 AND elapsed_min > 2",
      message: climbLine(0, hrMax), alternativeMessages: [climbLine(1, hrMax), climbLine(2, hrMax)] },
    { id: "coach_descent", type: "downhill_technique", frequency: "periodic", frequencySeconds: 900,
      condition: "grade <= -4 AND remaining_m > 800 AND elapsed_min > 2",
      message: descentLine(0), alternativeMessages: [descentLine(1), descentLine(2)] },
    { id: `coach_cadence_low_${T}`, type: "cadence_coaching", frequency: "periodic", frequencySeconds: 420,
      condition: `cadence < ${low} AND cadence > 134 AND ${flat} AND elapsed_min > 6 AND remaining_m > 500`,
      message: cadenceLowLine("{cadence}", T, 0), alternativeMessages: [cadenceLowLine("{cadence}", T, 1), cadenceLowLine("{cadence}", T, 2)] },
    { id: `coach_cadence_good_${T}`, type: "cadence_praise", frequency: "periodic", frequencySeconds: 900,
      condition: `cadence >= ${T - 1} AND ${flat} AND elapsed_min > 8 AND remaining_m > 500`,
      message: cadenceGoodLine("{cadence}", 0), alternativeMessages: [cadenceGoodLine("{cadence}", 1)] },
    { id: "coach_why_easy", type: "education", frequency: "periodic", frequencySeconds: 3600,
      condition: "elapsed_min > 5 AND elapsed_min < 30 AND remaining_m > 800",
      message: whyEasyLine(hrMax), alternativeMessages: [] },
    { id: "coach_late_form", type: "late_form", frequency: "periodic", frequencySeconds: 3600,
      // Not distance_pct: both apps treat that as an on-time progress cue (a few seconds' window,
      // then dropped), which is what lost it in the 2026-12-18 replay.
      condition: totalKm && totalKm > 0
        ? `distance >= ${(Math.round(totalKm * 0.65 * 10) / 10).toFixed(1)} AND remaining_m > 600`
        : "elapsed_min > 25 AND remaining_m > 600",
      message: lateFormLine(0), alternativeMessages: [lateFormLine(1)] },
  ];
}

const climbLine = (i: number, hrMax?: number | null) => [
  "Here comes a climb. Shorten your steps, lean a little from the ankles and let the pace drop. Your heart rate is the guide, not your speed.",
  `You're going uphill, so shorten your stride, keep your feet quick and use your arms. ${hrMax ? `If your heart rate goes over ${hrMax}, walk it.` : "Walking it is fine."}`,
  "On this climb, take small quick steps and stay tall. Going slower here is exactly right.",
][i % 3];
const descentLine = (i: number) => [
  "You're heading downhill. Keep your feet light and quick under you, and try not to brake with your heels.",
  "On the way down, lean forward slightly, keep your steps short and your arms relaxed. Smooth, not fast.",
  "Take it easy on this downhill. Light, quick steps take the pounding off your knees and thighs.",
][i % 3];
const cadenceLowLine = (c: string | number, T: number, i: number) => [
  `Your cadence is ${c}. Try shorter, quicker steps, closer to ${T}. Same effort, less load on your legs.`,
  `You're running at ${c} steps a minute. Aim for about ${T}, with smaller steps landing under your hips. It helps keep your heart rate down too.`,
  `You're at ${c} steps a minute. See if you can get closer to ${T} without speeding up, just by shortening your stride.`,
][i % 3];
const cadenceGoodLine = (c: string | number, i: number) => [
  `Your cadence is ${c}, right on target. That quick, light stride is exactly what we want.`,
  `That's it, ${c} steps a minute. Short and quick, nice and efficient.`,
][i % 2];
const whyEasyLine = (hrMax?: number | null) => hrMax
  ? "If this feels easy, that's the point. At this heart rate you're building your aerobic base, more capillaries and better fuel use, without the fatigue. It's what makes your faster days faster."
  : "Why easy: this effort builds your aerobic base, more capillaries and better fuel use, without the fatigue. It's what makes your faster days faster.";
const lateFormLine = (i: number) => [
  "Your legs are getting tired now, so let's tidy up your form. Run tall, drop your shoulders and let your arms swing forward and back.",
  "Quick form check while you're tired. Lift your head, let your shoulders drop, loosen your hands, and keep your steps light.",
][i % 2];

/** Fixed line for one of the coaching triggers above, with the live numbers. */
export function coachLine(p: { triggerId: string; cadence?: number | null; hrMax?: number | null; seed: number }): string | null {
  const id = p.triggerId;
  if (!id.startsWith(COACH_PREFIX)) return null;
  const c = p.cadence && p.cadence > 0 ? Math.round(p.cadence) : null;
  if (id === "coach_climb") return climbLine(p.seed, p.hrMax);
  if (id === "coach_descent") return descentLine(p.seed);
  if (id.startsWith("coach_cadence_low_")) {
    const T = Number(id.split("_").pop()) || DEFAULT_CADENCE_TARGET;
    return c ? cadenceLowLine(c, T, p.seed) : `Try shorter, quicker steps, about ${T} a minute. Same effort, less load on your legs.`;
  }
  if (id.startsWith("coach_cadence_good_")) return c ? cadenceGoodLine(c, p.seed) : "Quick, light stride. Exactly what we want.";
  if (id === "coach_why_easy") return whyEasyLine(p.hrMax);
  if (id === "coach_late_form") return lateFormLine(p.seed);
  return null;
}

export interface SplitInfo { km: number; pace: string; avgHr?: number | null; climbM?: number | null }
const paceSec = (pace: string) => { const m = /^(\d+):(\d{2})$/.exec(pace ?? ""); return m ? +m[1] * 60 + +m[2] : null; };

/**
 * A km split that says something: this km against the first one (heart rate, time, climb). Needs
 * the per-km heart rate the apps send from 2026-12-18; without it, null (the plain line is used).
 * Pace is information, never a target: only "quicker at the same heart rate" is said.
 */
export function splitInsightLine(splits: SplitInfo[] | null | undefined, hr: number, hrMax: number): string | null {
  if (!splits || splits.length < 2) return null;
  const cur = splits[splits.length - 1], first = splits[0];
  if (!cur.avgHr || !first.avgHr) return null;
  const n = cur.km;
  const head = `${n} kilometre${n === 1 ? "" : "s"} done.`;
  const dHr = Math.round(cur.avgHr - first.avgHr);
  const ps = paceSec(cur.pace), pf = paceSec(first.pace);
  const quicker = ps != null && pf != null ? pf - ps : 0;
  if ((cur.climbM ?? 0) >= 15) {
    const c = Math.round(cur.climbM!), h = Math.round(cur.avgHr);
    return h <= hrMax
      ? [`${head} ${c} metres of climbing in that one and your heart rate averaged ${h}, still under ${hrMax}. That's how to run hills easy.`,
         `${head} That one had ${c} metres of climbing and your heart rate averaged ${h}. Slower on the hills is exactly right.`,
         `${head} ${c} metres up, heart rate ${h} on average. You let the hill set the pace, which is the job today.`][n % 3]
      : `${head} ${c} metres of climbing pushed your heart rate to an average of ${h}, over ${hrMax}. Walk the steeper bits next time. It costs you nothing today.`;
  }
  if (Math.abs(dHr) <= 3 && quicker >= 8 && cur.avgHr <= hrMax) {
    return `${head} Same heart rate as your first kilometre and ${quicker} seconds quicker. That's your aerobic engine warming up.`;
  }
  if (dHr >= 6 && n >= 3) {
    return `${head} Your heart rate is ${dHr} beats higher than in your first kilometre, at the same effort. That's normal drift. Keep it relaxed and stay under ${hrMax}.`;
  }
  if (dHr <= -4) {
    return `${head} Your heart rate averaged ${Math.round(cur.avgHr)}, lower than in your first kilometre. You've settled in nicely.`;
  }
  if (cur.avgHr > hrMax) {
    return `${head} Your heart rate averaged ${Math.round(cur.avgHr)} that kilometre, a bit over ${hrMax}. Keep the next one gentler and walk the climbs.`;
  }
  return `${head} Your heart rate averaged ${Math.round(cur.avgHr)} that kilometre, right where it should be.`;
}


// ── The moment, for the AI (2026-12-18) ─────────────────────────────────────────────────────────
// Daniel: the coaching is OpenAI's, written from the data and the insight, never recycled fixed
// lines. Each cue gets a brief of what is happening and what it means; the reply is then checked
// (hrLedViolation, hrLedMissing) and only a reply that fails is swapped for a fixed line.
const ordinalKm = (n: number) => `${n} kilometre${n === 1 ? "" : "s"}`;

function splitFacts(splits: SplitInfo[] | null | undefined, hrMax: number): string | null {
  if (!splits?.length) return null;
  const first = splits[0];
  const f0 = paceSec(first.pace);
  const rows = splits.map(sp => {
    const t = paceSec(sp.pace);
    const vsFirst = sp.km === first.km || t == null || f0 == null ? "" :
      t < f0 ? `, ${f0 - t} s quicker than km ${first.km}` : t > f0 ? `, ${t - f0} s slower than km ${first.km}` : ", same time as km 1";
    return `km ${sp.km}: average heart rate ${sp.avgHr ?? "unknown"}${sp.climbM != null ? `, ${sp.climbM} m of climbing` : ""}${vsFirst}`;
  });
  return `Splits so far (the last is the km just finished${hrMax ? `; heart-rate ceiling ${hrMax}` : ""}):\n  ${rows.join("\n  ")}`;
}

export function momentBrief(p: {
  hr: number; hrMin?: number | null; hrMax: number; cadence?: number | null; grade?: number | null;
  triggerType: string; triggerId?: string | null; splits?: SplitInfo[] | null; distanceKm?: number; targetDistanceKm?: number | null;
}, status: HrBandStatus, walking: boolean): string | null {
  const id = p.triggerId ?? "";
  const t = `${p.triggerType} ${id}`;
  const g = p.grade != null ? `${Math.abs(p.grade).toFixed(0)}%` : "steep";
  const head = "━━ THIS MOMENT — coach it in your own words, from these facts ━━";
  if (id === "coach_climb") return `${head}
They have just started a climb (${g} grade). Coach how to run a hill easy: shorter steps, lean a little from the ankles, quick feet, use the arms, and let the pace drop. Heart rate is the guide: if it goes over ${p.hrMax}, walking is the right call.`;
  if (id === "coach_descent") return `${head}
They are going downhill (${g} grade). Coach downhill technique: light, quick steps landing under the body, no braking with the heels, relaxed arms, smooth rather than fast.`;
  if (id.startsWith("coach_cadence_low_")) {
    const T = Number(id.split("_").pop());
    return `${head}
Cadence is ${p.cadence} steps a minute on flat ground. Their personal target for easy running is about ${T} (from their own recent runs). Encourage shorter, quicker steps towards ${T} at the same effort, not faster, and say why in a few words: less load on every stride, easier on the legs, a cheaper way to run. Say their cadence and the target. Do NOT mention their heart rate or a bpm number in this cue: heart rate has its own alerts. This one may be up to 30 words.`;
  }
  if (id.startsWith("coach_cadence_good_")) return `${head}
Cadence is ${p.cadence} steps a minute, at their easy-run target. Tell them, and what that quick, short stride is doing for them. No heart-rate numbers in this cue.`;
  if (id === "coach_why_easy") return `${head}
Explain why this easy heart-rate run matters, tied to what they are doing now (heart rate ${p.hr}, ${status === "in" ? "in" : status === "above" ? "above" : "below"} the band): it builds the aerobic base (more capillaries and mitochondria, better use of fat as fuel) without fatigue, so they recover fast and their hard days get faster. This one may be up to 35 words.`;
  if (id === "coach_late_form") {
    const pct = p.targetDistanceKm ? Math.round(((p.distanceKm ?? 0) / p.targetDistanceKm) * 100) : null;
    return `${head}
They are ${pct != null ? `${pct}% of the way through` : "well into the run"} and tiring, which is when form slips. Give one or two specific form cues (run tall, shoulders down and loose, arms swinging forward and back, light feet). No heart-rate numbers, no pace. This one may be up to 30 words.`;
  }
  const fin = /final_(\d+)m/.exec(t)?.[1];
  if (fin) return `${head}
${fin} metres to go. Start with "${fin} metres to go". This is an easy session: hold the same relaxed effort to the end, no sprint, no "push", no "dig deep". One short sentence after that at most.`;
  if (/hr_zone_high|hr_high|heart_rate_high/.test(t)) return `${head}
Heart rate is ${p.hr}, over the ${p.hrMax} ceiling. ${walking
    ? `They are ALREADY walking or slowing on a climb (${g} grade, cadence ${p.cadence ?? "unknown"}). Tell them that is exactly right and the heart rate will settle; keep walking until it is back under ${p.hrMax}. Do NOT tell them to ease off or slow down: they already have.`
    : `They are running (cadence ${p.cadence ?? "unknown"}, grade ${p.grade != null ? p.grade.toFixed(0) + "%" : "flat"}). Ask them to soften the effort: shorter, lighter steps, relax the shoulders, or a short walk, until it is back under ${p.hrMax}. No pace numbers.`}`;
  if (/recovery_ack|acknowledg/i.test(t)) return `${head}
Their heart rate was over ${p.hrMax} and is now back to ${p.hr}. Acknowledge it briefly and specifically. ${walking ? "They are walking or on a climb, so walking helped." : `They are running (cadence ${p.cadence ?? "unknown"}): do NOT say they walked.`} No exclamation-mark hype.`;
  if (/halfway|performance_summary/.test(t)) {
    const facts = splitFacts(p.splits, p.hrMax);
    return `${head}
They are halfway (${(p.distanceKm ?? 0).toFixed(1)} km of ${p.targetDistanceKm ?? "?"} km). Start the message with "Halfway". Then one honest observation about how the first half went, from the facts below, and the plan for the second half (same easy heart rate).${facts ? `\n${facts}` : ""}`;
  }
  if (/km_split|progress_update/.test(t)) {
    const n = Number(/km_split_(\d+)/.exec(id)?.[1] ?? Math.floor((p.distanceKm ?? 0) + 0.05));
    const facts = splitFacts(p.splits, p.hrMax);
    return `${head}
They have just finished kilometre ${n}. Start with "${ordinalKm(n)} done". Then tell them ONE thing the numbers below mean, like a coach reading their watch: e.g. same heart rate as km 1 but quicker = the aerobic engine warming up; a climb with heart rate still under ${p.hrMax} = running hills properly easy; heart rate creeping up at the same effort = normal drift; average over ${p.hrMax} = make the next one gentler. Never say a pace number. This one may be up to 30 words.${facts ? `\n${facts}` : ""}`;
  }
  if (/session_complete|session_end/.test(t)) {
    const facts = splitFacts(p.splits, p.hrMax);
    return `${head}
They have just finished the ${p.targetDistanceKm ?? (p.distanceKm ?? 0).toFixed(1)} km easy session. Say it's done, then one genuine observation from their session (facts below) and why a run like this counts. Up to 30 words.${facts ? `\n${facts}` : ""}`;
  }
  return null;
}

/** A reply that skips what this cue exists to say (halfway that never says halfway, …). */
export function hrLedMissing(message: string, triggerType: string, triggerId?: string | null, distanceKm = 0): string | null {
  const t = `${triggerType} ${triggerId ?? ""}`;
  const m = message.toLowerCase();
  if (/halfway|performance_summary/.test(t)) return /half/.test(m) ? null : "halfway not said";
  if (/km_split|progress_update/.test(t) && !/final_/.test(t)) {
    const n = Number(/km_split_(\d+)/.exec(triggerId ?? "")?.[1] ?? Math.floor(distanceKm + 0.05));
    const words = ["zero","one","two","three","four","five","six","seven","eight","nine","ten"];
    return /kilomet|\bk\b|\bkm\b/.test(m) && (m.includes(String(n)) || m.includes(words[n] ?? "#")) ? null : "km not said";
  }
  const fin = /final_(\d+)m/.exec(t)?.[1];
  if (fin) return m.includes(fin) || /hundred|fifty/.test(m) ? null : "distance to go not said";
  if (/cadence_coaching|cadence_praise/.test(t)) return /cadence|step/.test(m) ? null : "cadence not said";
  return null;
}
