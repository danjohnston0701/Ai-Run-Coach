import OpenAI from "openai";
import { HeartRateZones, ageFromDob, tanakaMaxHR } from "./heart-rate-zones";
import { runDistanceKm } from './utils/run-units';
import { db } from "./db";
import { sessionInstructions, plannedWorkouts, weeklyPlans, trainingPlans, users, runs } from "../shared/schema";
import { eq, and, desc, isNotNull } from "drizzle-orm";
import {
  generateSessionCoaching,
  type GenerateSessionCoachingParams,
  type SessionCoachingPlan,
} from "./ai-service";
import { getRunnerProfile, runnerProfileBlock } from "./runner-profile-service";
import { applyHrTriggerGuard } from "./session-hr-trigger-guard";
import { sanitizeSessionPlanForDelivery } from "./hr-led-coaching";
import { personalCadenceTarget } from "./cadence-target";

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

/**
 * Session coaching tone and style determination
 *
 * The AI determines the best tone for a specific training session based on:
 * - User's athletic grade and run history
 * - Session type and goal (intervals, zone 2, recovery, etc)
 * - Workout intensity and duration
 * - User's prior preferences but with permission to adapt
 *
 * This ensures coaching is DYNAMIC and SESSION-SPECIFIC, not generic.
 */

export interface SessionToneRequest {
  userId: string;
  plannedWorkoutId: string;
  workoutType: string; // "easy", "tempo", "intervals", "long_run", "hill_repeats", "recovery", etc
  intensity: string; // "z1", "z2", "z3", "z4", "z5"
  sessionGoal?: string; // "build_fitness", "develop_speed", "active_recovery", "endurance"
  sessionIntent?: string;
  intervalCount?: number;
  distance?: number;
  duration?: number;
}

export interface DeterminedTone {
  tone: string; // "light_fun", "direct", "motivational", "calm", "serious", "playful"
  intensity: "relaxed" | "moderate" | "intense";
  coachingStyle: {
    tone: string;
    encouragementLevel: "low" | "moderate" | "high";
    detailDepth: "minimal" | "moderate" | "detailed";
    technicalDepth: "simple" | "moderate" | "advanced";
  };
  insightFilters: {
    include: string[];
    exclude: string[];
  };
  toneReasoning: string;
}

/**
 * Determine the optimal tone and coaching style for a specific training session.
 * The AI considers the user's profile, session characteristics, and desired outcomes.
 */
export async function determineSessonCoachingTone(
  request: SessionToneRequest,
  lastRunInsight?: { reason: string; recommendation: string; adjustmentType: string; needsAdjustment: boolean } | null
): Promise<DeterminedTone> {
  // Fetch user profile
  const userRecord = await db
    .select()
    .from(users)
    .where(eq(users.id, request.userId))
    .then((rows) => rows[0]);

  if (!userRecord) {
    throw new Error(`User not found: ${request.userId}`);
  }

  // Fetch planned workout for context
  const workoutRecord = await db
    .select()
    .from(plannedWorkouts)
    .where(eq(plannedWorkouts.id, request.plannedWorkoutId))
    .then((rows) => rows[0]);

  // Build athletic profile summary for AI
  const athleticProfile = buildAthleticProfile(userRecord);

  // Build session characteristics summary
  const sessionCharacteristics = buildSessionCharacteristics(request);

  // Fetch AI runner profile for hyper-personalised tone selection
  const aiRunnerProfile = (await getRunnerProfile(request.userId).catch(() => null))?.profile ?? null;

  // Call OpenAI to determine optimal tone
  const response = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    messages: [
      {
        role: "system",
        content: `You are an expert running coach AI that determines the optimal coaching tone and style for specific training sessions.

Your task is to analyze a runner's profile, their training session characteristics, and recommend the BEST tone and coaching approach for THIS specific session.

Consider:
- The runner's athletic level and experience
- The session goal (speed development, endurance, recovery, etc)
- The intensity level (hard intervals vs easy zone 2 run)
- Whether they're a beginner who needs encouragement or an advanced athlete who wants direct instruction
- The session's purpose within their training plan

Your recommendation should sometimes OVERRIDE their stated preference if the session demands a different approach.
For example: An elite runner doing an easy recovery run should get a light, playful tone (not serious/direct).
A beginner doing their first tempo session might need more encouragement and detailed guidance.

You must respond with ONLY valid JSON (no markdown, no code blocks).${runnerProfileBlock(aiRunnerProfile)}`,
      },
      {
        role: "user",
        content: `
RUNNER PROFILE:
${athleticProfile}

SESSION CHARACTERISTICS:
${sessionCharacteristics}
${lastRunInsight ? `
LAST RUN COACHING ASSESSMENT (from plan coach — inform your tone decision):
- Assessment: ${lastRunInsight.reason}
- Recommendation: ${lastRunInsight.recommendation}
- Adjustment Type: ${lastRunInsight.adjustmentType}
- Action Needed: ${lastRunInsight.needsAdjustment ? 'Yes — consider this when setting session intensity and encouragement level' : 'No change needed — runner is on track'}
` : ''}
INSTRUCTION:
Determine the optimal coaching tone and style for this session. Consider how to make it engaging and effective for THIS specific runner doing THIS specific workout.

Return ONLY valid JSON in this exact format (no markdown, no extra text):
{
  "tone": "light_fun|direct|motivational|calm|serious|playful|instructive",
  "intensity": "relaxed|moderate|intense",
  "reasoning": "Brief explanation of why you chose this tone",
  "coachingStyle": {
    "encouragementLevel": "low|moderate|high",
    "detailDepth": "minimal|moderate|detailed",
    "technicalDepth": "simple|moderate|advanced"
  },
  "insightFilters": {
    "include": ["pace_deviation", "effort_level", "recovery_quality"],
    "exclude": ["km_splits", "500m_summary"]
  }
}`,
      },
    ],
    temperature: 0.7,
    max_tokens: 600,
  });

  const responseText =
    response.choices[0].message.content || '{"tone": "motivational"}';

  // Parse JSON response
  let parsed;
  try {
    // Remove markdown code blocks if present
    const cleaned = responseText
      .replace(/```json\n?/g, "")
      .replace(/```\n?/g, "")
      .trim();
    parsed = JSON.parse(cleaned);
  } catch (e) {
    console.error("Failed to parse AI response:", responseText);
    // Fallback to safe defaults
    parsed = {
      tone: "motivational",
      intensity: "moderate",
      reasoning: "Fallback due to parse error",
      coachingStyle: {
        encouragementLevel: "moderate",
        detailDepth: "moderate",
        technicalDepth: "moderate",
      },
      insightFilters: {
        include: ["pace_deviation", "effort_level"],
        exclude: ["500m_summary"],
      },
    };
  }

  return {
    tone: parsed.tone || "motivational",
    intensity: parsed.intensity || "moderate",
    coachingStyle: {
      tone: parsed.tone || "motivational",
      encouragementLevel: parsed.coachingStyle?.encouragementLevel || "moderate",
      detailDepth: parsed.coachingStyle?.detailDepth || "moderate",
      technicalDepth: parsed.coachingStyle?.technicalDepth || "moderate",
    },
    insightFilters: {
      include: parsed.insightFilters?.include || [
        "pace_deviation",
        "effort_level",
      ],
      exclude: parsed.insightFilters?.exclude || ["500m_summary"],
    },
    toneReasoning:
      parsed.reasoning || "AI-determined optimal tone for this session",
  };
}

/**
 * Build a text summary of the runner's athletic profile
 */
function buildAthleticProfile(userRecord: any): string {
  const athleticGrade = userRecord.athleticGrade || "unknown";
  const previousRuns = userRecord.previousRunsCount || 0;
  const weeklyMileage = userRecord.averageWeeklyMileage || 0;
  const raceExperience = userRecord.priorRaceExperience || "none";
  const fitnessLevel = userRecord.fitnessLevel || "intermediate";
  const userPreferenceTone = userRecord.coachTone || "energetic";
  const allowAdaptation = userRecord.allowAiToneAdaptation !== false;

  return `
- Athletic Grade: ${athleticGrade}
- Fitness Level: ${fitnessLevel}
- Prior Races: ${raceExperience}
- Previous Runs Completed: ${previousRuns}
- Average Weekly Mileage: ${weeklyMileage} km
- User's Preferred Coaching Tone: ${userPreferenceTone}
- Allow AI to Adapt Tone Per Session: ${allowAdaptation ? "Yes" : "No"}
- Injury History: ${userRecord.injuryHistory ? "Present" : "None recorded"}
  `;
}

/**
 * Build a text summary of the session characteristics
 */
function buildSessionCharacteristics(request: SessionToneRequest): string {
  const workoutType = request.workoutType;
  const intensity = request.intensity;
  const goal = request.sessionGoal || "general fitness";
  const duration = request.duration
    ? `${Math.round(request.duration / 60)} minutes`
    : "unknown duration";
  const distance = request.distance ? `${request.distance.toFixed(1)} km` : "unknown distance";

  let sessionDesc = `
- Workout Type: ${workoutType}
- Heart Rate Zone: ${intensity}
- Session Goal: ${goal}
- Expected Duration: ${duration}
- Expected Distance: ${distance}
  `;

  // Add interval-specific details
  if (request.intervalCount) {
    sessionDesc += `- Intervals: ${request.intervalCount} repetitions\n`;
  }

  // Add coaching context based on type
  if (workoutType === "intervals" || workoutType === "hill_repeats") {
    sessionDesc += `\nSESSION TYPE: Speed/Strength Development
This session builds speed, power, and anaerobic capacity.
Runner needs: Focus on effort, pacing cues, encouragement during hard work, form focus.`;
  } else if (intensity === "z2") {
    sessionDesc += `\nSESSION TYPE: Zone 2 / Aerobic Base Building
This is a CONDITIONING session at easy pace designed to build aerobic capacity.
Runner needs: Keep it light, fun, conversational. Let the easy pace be meditative.`;
  } else if (intensity === "z1") {
    sessionDesc += `\nSESSION TYPE: Recovery / Easy
This is a recovery session for active regeneration.
Runner needs: Relax, keep it easy, focus on enjoyment not performance.`;
  } else if (workoutType === "long_run") {
    sessionDesc += `\nSESSION TYPE: Long Run / Endurance
Building aerobic capacity and mental toughness over distance.
Runner needs: Steady pacing, mental game support, milestone celebrations.`;
  } else if (workoutType === "tempo") {
    sessionDesc += `\nSESSION TYPE: Tempo Run / Threshold Work
Pushing the aerobic threshold, building lactate tolerance.
Runner needs: Direct cues, effort encouragement, clear pacing targets.`;
  }

  return sessionDesc;
}

/**
 * Generate complete session instructions for a planned workout.
 * Runs tone determination and AI session design in parallel for speed.
 */
/**
 * Fetch the coaching insight from the user's most recent run that has one.
 * Returns null if no insight exists (new user, or no plan reassessment run yet).
 */
async function getLastRunCoachingInsight(userId: string): Promise<{
  reason: string;
  recommendation: string;
  adjustmentType: string;
  needsAdjustment: boolean;
} | null> {
  try {
    const [lastRun] = await db
      .select({ coachingInsight: runs.coachingInsight })
      .from(runs)
      .where(and(
        eq(runs.userId, userId),
        isNotNull(runs.coachingInsight),
      ))
      .orderBy(desc(runs.completedAt))
      .limit(1);
    return (lastRun?.coachingInsight as any) ?? null;
  } catch {
    return null;
  }
}

export async function generateSessionInstructions(
  userId: string,
  plannedWorkoutId: string,
  workoutData: SessionToneRequest
) {
  // Fetch AI runner profile and last-run coaching insight in parallel
  const [aiRunnerProfile, lastRunInsight, user] = await Promise.all([
    getRunnerProfile(userId).catch(() => null).then(r => r?.profile ?? null),
    getLastRunCoachingInsight(userId),
    db.select().from(users).where(eq(users.id, userId)).then(rows => rows[0]).catch(() => null),
  ]);

  const recentPaceSecPerKm = (user as any)?.recentPaceAvgSecPerKm;

  // Run tone determination and session design in parallel, both receive the last-run insight
  const [toneDecision, sessionDesign] = await Promise.all([
    determineSessonCoachingTone({ userId, plannedWorkoutId, ...workoutData }, lastRunInsight),
    generateAiSessionDesign(workoutData, aiRunnerProfile, recentPaceSecPerKm, lastRunInsight),
  ]);

  return {
    preRunBrief: sessionDesign.preRunBrief,
    sessionStructure: sessionDesign.sessionStructure,
    aiDeterminedTone: toneDecision.tone,
    aiDeterminedIntensity: toneDecision.intensity,
    coachingStyle: toneDecision.coachingStyle,
    insightFilters: toneDecision.insightFilters,
    toneReasoning: toneDecision.toneReasoning,
  };
}

/**
 * Use GPT-4o-mini to generate a personalised pre-run brief AND a detailed
 * session structure with phase-by-phase targets and coaching trigger messages.
 *
 * Returns both as a single AI call to keep latency and cost low.
 */
async function generateAiSessionDesign(
  workout: SessionToneRequest,
  aiRunnerProfile?: string | null,
  recentPaceSecPerKm?: number,
  lastRunInsight?: { reason: string; recommendation: string; adjustmentType: string; needsAdjustment: boolean } | null
): Promise<{ preRunBrief: string; sessionStructure: any }> {
  const sessionDesc = buildSessionCharacteristics(workout);

  const systemPrompt = `You are an elite AI running coach designing a personalised coaching plan for a specific training session. You have full creative authority over how this session is structured and coached.

Your job is to:
1. Write a specific, motivating pre-run briefing (2-4 sentences) that tells the athlete exactly what they are doing today, what to focus on, and why this session matters for their goal — reference the actual session targets, not generic running advice.
2. Design a session structure with phases, targets, and coaching trigger messages that genuinely fit this session type and this athlete.

Apply your coaching expertise — choose the phase structure, coaching approach, and trigger messages that you believe will give this athlete the best performance and experience in this session.

You must respond with ONLY valid JSON (no markdown, no code blocks).${runnerProfileBlock(aiRunnerProfile)}`;

  const lastRunContext = lastRunInsight
    ? `\nLAST RUN COACHING ASSESSMENT (use to inform pre-run brief and session design):\n- What happened: ${lastRunInsight.reason}\n- Coach recommendation: ${lastRunInsight.recommendation}\n- Action required: ${lastRunInsight.needsAdjustment ? `Yes (${lastRunInsight.adjustmentType}) — reflect this in the pre-run brief and any intensity guidance` : 'None — runner is on track'}\n`
    : '';

  const userPrompt = `SESSION TO DESIGN:
${sessionDesc}
${lastRunContext}
Return ONLY valid JSON in this exact format:
{
  "preRunBrief": "2-4 sentence motivating brief specific to this session",
  "sessionStructure": {
    "type": "${workout.workoutType}",
    "goal": "${workout.sessionGoal || "general fitness"}",
    "phases": [
      {
        "name": "warmup",
        "durationKm": 1.0,
        "durationSeconds": null,
        "targetIntensity": "z1-z2",
        "targetPaceNote": "Very easy, conversational",
        "description": "Description of this phase",
        "repetitions": null
      }
    ],
    "coachingTriggers": [
      {
        "phase": "phase_name",
        "trigger": "at_start|at_end|rep_start|rep_end|recovery_start|recovery_end|hr_alert|pace_deviation",
        "message": "Specific coaching message for this trigger (under 20 words, active voice, like a coach talking in your ear)"
      }
    ]
  }
}

PHASE DESIGN GUIDANCE:
Design the phase structure that genuinely fits this session type and athlete. You choose the number of phases, their structure, and their coaching approach based on what will deliver the best session experience.

Some principles that typically apply:
- Sessions generally benefit from a warmup and cooldown phase to bookend the main effort
- Interval/rep sessions work well with named work and recovery phases so each has its own targets and coaching — name recovery phases starting with "recovery_" so the runtime detects them correctly
- Continuous effort sessions can be a single phase or broken into logical blocks with milestone triggers
- Zone-based sessions benefit from reactive hr_alert triggers throughout to keep the athlete in the right zone
- durationKm should be the distance of that phase; for repeating intervals, set repetitions > 1 and durationKm = distance per rep

Always include at_start triggers for every phase so the athlete knows what each phase requires.
Coaching trigger messages: under 20 words, direct, active voice, spoken like a coach in your ear.
For hr_alert and pace_deviation triggers: messages must address the real-time situation the athlete is in.`;

  try {
    const response = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      temperature: 0.7,
      max_tokens: 1500,
    });

    const responseText = response.choices[0].message.content || "{}";
    const cleaned = responseText
      .replace(/```json\n?/g, "")
      .replace(/```\n?/g, "")
      .trim();

    const parsed = JSON.parse(cleaned);

    return {
      preRunBrief: parsed.preRunBrief || buildFallbackBrief(workout),
      sessionStructure: parsed.sessionStructure || buildFallbackStructure(workout, recentPaceSecPerKm),
    };
  } catch (e) {
    console.error("Failed to generate AI session design, using fallback:", e);
    return {
      preRunBrief: buildFallbackBrief(workout),
      sessionStructure: buildFallbackStructure(workout, recentPaceSecPerKm),
    };
  }
}

/**
 * Fallback pre-run brief when AI call fails
 */
function buildFallbackBrief(workout: SessionToneRequest): string {
  const distStr = workout.distance ? `${workout.distance.toFixed(1)}km` : "today's";
  const typeStr = workout.workoutType.replace(/_/g, " ");
  if (workout.intervalCount) {
    return `Today is ${distStr} ${typeStr} with ${workout.intervalCount} repetitions. Hit each rep hard and recover well between them. This session builds your speed and fitness — trust the process.`;
  }
  return `Today's ${distStr} ${typeStr} session focuses on ${workout.sessionGoal?.replace(/_/g, " ") || "building your fitness"}. Run at a controlled effort and stay consistent throughout.`;
}

/**
 * Fallback session structure when AI call fails
 * Now pace-aware to generate appropriate cues for different runner speeds
 */
function buildFallbackStructure(workout: SessionToneRequest, recentPaceSecPerKm?: number): any {
  // Determine if runner is slower (>8:00/km) to adjust messaging
  const isSlowerRunner = !recentPaceSecPerKm || recentPaceSecPerKm > 480; // > 8:00/km
  
  if (workout.workoutType === "intervals" || workout.workoutType === "hill_repeats") {
    return {
      type: workout.workoutType,
      goal: workout.sessionGoal || "speed_development",
      phases: [
        { name: "warmup", durationKm: 1.0, durationSeconds: null, description: "Easy warm-up jog", repetitions: null },
        { name: "main_set", durationKm: workout.distance ? workout.distance * 0.1 : 0.4, durationSeconds: null, description: `${workout.intervalCount || 6} hard repetitions`, repetitions: workout.intervalCount || 6 },
        { name: "cooldown", durationKm: 0.5, durationSeconds: null, description: "Easy cool-down", repetitions: null },
      ],
      coachingTriggers: [
        { phase: "warmup", trigger: "at_end", message: "Warmup done. Get ready to push — first rep in 200m." },
        { phase: "main_set", trigger: "rep_start", 
          message: isSlowerRunner 
            ? "Rep starts. Find your effort zone. Steady controlled effort." 
            : "GO! Push hard, stay tall, drive those arms." },
        { phase: "main_set", trigger: "rep_end", 
          message: isSlowerRunner
            ? "Rep done. Recover with easy jogging." 
            : "Rep done. Shake it out, breathe, recover fully." },
        { phase: "cooldown", trigger: "at_start", message: "Strong work today. Easy jog to cool down now." },
      ],
    };
  } else if (workout.workoutType === "tempo") {
    return {
      type: "tempo",
      goal: workout.sessionGoal || "threshold_development",
      phases: [
        { name: "warmup", durationKm: 1.0, durationSeconds: null, description: "Easy warm-up jog", repetitions: null },
        { name: "tempo_block", durationKm: (workout.distance || 6) - 1.5, durationSeconds: null, description: "Sustained tempo effort at threshold pace", repetitions: null },
        { name: "cooldown", durationKm: 0.5, durationSeconds: null, description: "Easy cool-down jog", repetitions: null },
      ],
      coachingTriggers: [
        { phase: "warmup", trigger: "at_end", message: "Build into tempo pace now. Controlled, uncomfortable but manageable." },
        { phase: "tempo_block", trigger: "at_start", 
          message: isSlowerRunner
            ? "Tempo effort. Find a steady, challenging pace. Breathe steady."
            : "Tempo effort. Find your rhythm, breathe steady, hold the pace." },
        { phase: "tempo_block", trigger: "every_km", 
          message: isSlowerRunner
            ? "Maintaining effort. You're building your aerobic capacity."
            : "Stay locked in. This discomfort is building your engine." },
        { phase: "cooldown", trigger: "at_start", message: "Excellent tempo work. Easy jog to finish." },
      ],
    };
  } else if (workout.workoutType === "long_run") {
    return {
      type: "long_run",
      goal: workout.sessionGoal || "endurance",
      phases: [
        { name: "easy_run", durationKm: workout.distance || 15, durationSeconds: null, description: "Steady long run at easy conversational pace", repetitions: null },
      ],
      coachingTriggers: [
        { phase: "easy_run", trigger: "at_start", message: "Long run day. Start easy — the goal is time on feet, not speed." },
        { phase: "easy_run", trigger: "every_km", message: "Stay easy, stay steady. You're building your aerobic engine." },
      ],
    };
  } else {
    return {
      type: workout.workoutType,
      goal: workout.sessionGoal || "general_fitness",
      phases: [
        { name: "easy_run", durationKm: workout.distance || 5, durationSeconds: null, description: "Easy conversational run", repetitions: null },
      ],
      coachingTriggers: [
        { phase: "easy_run", trigger: "at_start", message: "Keep it easy and conversational. Enjoy the run." },
        { phase: "easy_run", trigger: "every_km", message: "Good rhythm. Stay relaxed and breathe steady." },
      ],
    };
  }

  return {
    type: workout.workoutType,
    goal: workout.sessionGoal || "general fitness",
    phases: [],
    coachingTriggers: [],
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// getOrGenerateSessionCoaching
//
// The main orchestration function for the new dynamic coaching system.
// Called when a user taps "Prepare Run" — generates and caches a bespoke
// SessionCoachingPlan for the specific workout.
//
// Caching: if a plan already exists for this workout, returns the cached
// version immediately (no extra AI cost). This handles the case where the
// user prepares, goes back, and prepares again.
//
// Returns the full SessionCoachingPlan including phases, triggers, tone,
// and cueingStrategy — ready for the live run engine to use.
// ─────────────────────────────────────────────────────────────────────────────

export interface SessionCoachingRequest {
  userId: string;
  plannedWorkoutId: string;
  forceRegenerate?: boolean;   // bypass cache and generate fresh
  // When the Android app knows for certain whether a Garmin watch is connected,
  // pass it here so OpenAI receives a definitive HR-monitor availability signal
  // rather than falling back to historical run inference.
  hasWatchConnected?: boolean;
  // Session activity type — whether this workout is a "run" or "walk"
  // Used for walk-specific pre-run briefing and coaching language (defaults to "run")
  sessionType?: string;
}

export async function getOrGenerateSessionCoaching(
  request: SessionCoachingRequest
): Promise<SessionCoachingPlan> {
  const { userId, plannedWorkoutId, forceRegenerate = false, hasWatchConnected, sessionType = "run" } = request;

  // Current plan schema version — bump this whenever the plan format changes in a way that
  // requires existing cached plans to be regenerated (e.g. new fields, prompt improvements).
  // Plans cached at an older version are silently regenerated on next access.
  // v2.3 — OpenAI designs all triggers using full metric vocabulary (hr, pace, cadence, elapsed_min, distance_pct);
  //         periodic trigger support; compound AND conditions; {template} variable substitution in messages
  // v2.4 — rep_start and recovery_start messages for walk_run sessions must include specific duration and
  //         activity type (e.g. "easy jog for 8 minutes" / "2 minute walk") so the athlete knows exactly
  //         what phase they are transitioning into.
  // v2.5 — Session intent, training week/total weeks, and last-session recovery context added to prompt.
  //         Terrain triggers (grade, elevation_gain) and remaining distance/time template vars added.
  //         Freerun/easy sessions now require HR zone triggers with actual BPM values.
  //         Age-adjusted HR zones use Tanaka formula throughout.
  // v2.6 — Language rule: "heart rate" always written in full (never "HR") for natural TTS speech.
  //         Walk-run sessions now REQUIRE mid-rep periodic triggers (jog_midpoint_checkin + walk_recovery_checkin)
  //         so the athlete hears real feedback during intervals, not just at phase transitions.
  //         rep_start messages must NOT include {repNum}/{totalReps} — the engine prepends "Rep N of M" automatically.
  // v2.7 — Mandatory session_complete trigger added to every plan (spoken end-of-session summary).
  //         Multi-phase effort sessions now require per-phase targetHRMin/targetHRMax so the live engine
  //         automatically adjusts HR zone alerts when the athlete transitions from (e.g.) Zone 2 to Zone 3.
  //         Phase_start triggers for higher-effort phases must state the new BPM target explicitly.
  //         HR zone names ("Zone 2", "Zone 3") without BPM numbers are prohibited in trigger messages
  //         and the preRunBrief — always specify actual bpm ranges.
  //         Android engine now applies a 2% buffer to all "hr > X" condition checks so brief spikes
  //         do not fire zone-high alerts — the athlete must genuinely sustain above the ceiling.
  // v2.8 — Richer coaching plans: km-split progress triggers (once, per km) now mandatory for
  //         distance-based sessions. Form/breathing periodic cues (2+) required in all plans.
  //         Cadence triggers now allowed for ALL session types (universal form coaching, not
  //         pace-led only). park_run and steady_state classified as pace-led session types.
  //         Trigger array ordering enforced: once (progress) → periodic → on_condition (reactive).
  //         Plan richness requirement: minimum 8 triggers per plan, ~13 for 5 km sessions.
  //         AI max_tokens increased to 8000 to prevent truncation of richer plans.
  //         Android engine fixed: 3-pass trigger evaluation prevents reactive triggers from blocking
  //         progress triggers — km splits and milestones now fire independently of HR alerts.
  // v3.0:  Gentle sessions (walk_run, orientation, recovery, easy, reintroduce_running goal) get
  //         calm final_100m / final_250m cues instead of "give it everything / sprint to the line".
  //         Walk-run / reintroduce_running: hr-high alerts only above the top of Zone 3, hr-low dropped.
  // v3.1:  finalizeTimedAndEffortLedPlan(): timed sessions end on elapsed time (no invented
  //         "5 km"), walk-runs get the prescribed warm-up/cool-down walks, effort-led cues and
  //         brief carry no pace/BPM targets, HR band = safety ceiling only.
  const CURRENT_PLAN_VERSION = "3.2"; // 3.2 (2026-12-03): new HR zone model (heart-rate-zones.ts ZONE_BOUNDS)

  // Semver-aware comparison: parse "major.minor" strings to numeric values for correct ordering.
  // String comparison fails for versions like "2.10" vs "2.4" ("2.10" < "2.4" lexicographically).
  function parseSemver(v: string): number {
    const parts = v.split(".").map(Number);
    return (parts[0] ?? 0) * 1000 + (parts[1] ?? 0);
  }

  // 1. Check cache — return existing plan if available, up-to-date, and not forced to regenerate
  if (!forceRegenerate) {
    const existing = await db
      .select()
      .from(sessionInstructions)
      .where(eq(sessionInstructions.plannedWorkoutId, plannedWorkoutId))
      .then((rows) => rows[0]);

    if (existing?.sessionStructure) {
      const structure = existing.sessionStructure as any;

      // Check if this is the new-format SessionCoachingPlan (has phases + triggers)
      if (structure?.phases && structure?.triggers && structure?.cueingStrategy) {
        const cachedVersion = (existing.generatedVersion as string | null) ?? "1.0";
        if (parseSemver(cachedVersion) >= parseSemver(CURRENT_PLAN_VERSION)) {
          console.log(`[getOrGenerateSessionCoaching] Cache hit v${cachedVersion} for workout ${plannedWorkoutId}`);
          // Applied on read too, so plans cached before the guard get it without regenerating.
          return sanitizeSessionPlanForDelivery(applyHrTriggerGuard(structure as SessionCoachingPlan),
            { cadenceTarget: await personalCadenceTarget(userId) });
        }
        // Plan exists but is an older version — fall through and regenerate silently
        console.log(`[getOrGenerateSessionCoaching] Cached plan v${cachedVersion} < v${CURRENT_PLAN_VERSION} — regenerating for workout ${plannedWorkoutId}`);
      }
    }
  }

  // 2. Load workout details, user profile, AI runner profile, and recent runs in parallel
  const [workout, user, aiRunnerProfileResult] = await Promise.all([
    db.select().from(plannedWorkouts).where(eq(plannedWorkouts.id, plannedWorkoutId)).then(r => r[0]),
    db.select().from(users).where(eq(users.id, userId)).then(r => r[0]),
    getRunnerProfile(userId).catch(() => null),
  ]);

  if (!workout) throw new Error(`Planned workout not found: ${plannedWorkoutId}`);
  if (!user) throw new Error(`User not found: ${userId}`);

  const aiRunnerProfile = aiRunnerProfileResult?.profile ?? null;

  // 2a. Load training plan progression context — week number and total weeks.
  //     Used to tell the AI whether this is Week 1 (conservative) or Week 14/16 (peak).
  let trainingWeekNumber: number | undefined;
  let trainingTotalWeeks: number | undefined;
  try {
    if (workout.weeklyPlanId) {
      const weeklyPlan = await db.select().from(weeklyPlans).where(eq(weeklyPlans.id, workout.weeklyPlanId)).then(r => r[0]);
      trainingWeekNumber = weeklyPlan?.weekNumber ?? undefined;
    }
    if (workout.trainingPlanId) {
      const trainingPlan = await db.select().from(trainingPlans).where(eq(trainingPlans.id, workout.trainingPlanId)).then(r => r[0]);
      trainingTotalWeeks = trainingPlan?.totalWeeks ?? undefined;
    }
  } catch (e) {
    console.warn("[getOrGenerateSessionCoaching] Could not fetch training plan week context:", e);
  }

  // Hard session types — these leave meaningful residual fatigue that affects the next session
  const HARD_SESSION_TYPES = new Set(["intervals", "tempo", "threshold", "hills", "hill_repeats", "speed", "race"]);

  // Fetch last 5 runs for recent context (non-blocking — if it fails we proceed without)
  let recentRuns: Array<{ distanceKm: number; durationMinutes: number; avgPaceSecPerKm: number; avgHR?: number; workoutType?: string; isHardSession?: boolean }> = [];
  try {
    const rawRuns = await db.select().from(runs).where(eq(runs.userId, userId)).orderBy(desc(runs.completedAt)).limit(5);
    recentRuns = rawRuns.map(r => {
      const distKm  = runDistanceKm(r.distance);   // km (legacy metre rows normalised)
      const durMin  = Math.round((r.duration ?? 0) / 60);
      const durSec  = r.duration ?? 0;
      const paceSecPerKm = distKm > 0 ? Math.round(durSec / distKm) : 0;
      const wType = (r as any).workoutType as string | undefined;
      return {
        distanceKm:        distKm,
        durationMinutes:   durMin,
        avgPaceSecPerKm:   paceSecPerKm,
        avgHR:             r.avgHeartRate ?? undefined,
        workoutType:       wType,
        isHardSession:     wType ? HARD_SESSION_TYPES.has(wType.toLowerCase()) : false,
      };
    }).filter(r => r.distanceKm > 0);
  } catch (e) {
    console.warn("[getOrGenerateSessionCoaching] Could not fetch recent runs:", e);
  }

  // 4. Parse target pace from "mm:ss" string to sec/km integer
  function paceStringToSecPerKm(paceStr?: string | null): number | undefined {
    if (!paceStr) return undefined;
    const parts = paceStr.split(":");
    if (parts.length !== 2) return undefined;
    return parseInt(parts[0]) * 60 + parseInt(parts[1]);
  }

  // 5a. Infer HR zone targets from workout type + user age when the workout has no explicit BPM values.
  //     This ensures the AI always has concrete targets to put in trigger conditions and messages.
  function inferHRZone(workoutType: string | null | undefined, age: number): { zoneNum: number; min: number; max: number } {
    // Same max HR and zone model as plan generation and enrichment (heart-rate-zones.ts).
    const estimatedMaxHR = tanakaMaxHR(age) ?? 190;
    const typeToZone: Record<string, number> = {
      easy:       2,
      recovery:   1,
      long_run:   2,
      aerobic:    2,
      walk_run:   2,
      tempo:      4, // tempo/threshold is Zone 4 (plan-quality normaliseIntensity)
      threshold:  4,
      interval:   4,
      speed:      5,
      hills:      4,
      race:       4,
    };
    const zoneNum = typeToZone[workoutType?.toLowerCase() ?? ""] ?? 2;
    return { zoneNum, ...HeartRateZones.getZoneRange(zoneNum, estimatedMaxHR) };
  }

  // users has no `age` column: this read 35 for every runner until 2026-12-03.
  const userAge = ageFromDob((user as any).dob) ?? 35;
  const hrZoneInferred = inferHRZone(workout.workoutType, userAge);
  const resolvedTargetHRMin = workout.hrZoneMinBpm ?? hrZoneInferred.min;
  const resolvedTargetHRMax = workout.hrZoneMaxBpm ?? hrZoneInferred.max;

  console.log(
    `[getOrGenerateSessionCoaching] HR targets: explicit=${workout.hrZoneMinBpm}–${workout.hrZoneMaxBpm}`,
    `inferred zone ${hrZoneInferred.zoneNum} (age ${userAge}, maxHR ${tanakaMaxHR(userAge) ?? 190}) = ${hrZoneInferred.min}–${hrZoneInferred.max}`,
    `→ using ${resolvedTargetHRMin}–${resolvedTargetHRMax}`,
  );

  const effortLed = workout.workoutType === "walk_run" || workout.workoutType === "orientation" ||
    workout.sessionGoal === "reintroduce_running";

  // 5. Build GenerateSessionCoachingParams from DB workout data
  const params: GenerateSessionCoachingParams = {
    sessionType:           workout.workoutType,
    activityType:          sessionType,  // "run" or "walk" passed by the Android app
    sessionGoal:           workout.sessionGoal ?? "general_fitness",
    targetDurationMinutes: (() => {
      if (workout.duration && workout.duration > 0) return Math.round(workout.duration / 60);
      // Compute from distance × pace if available (avoids the bogus 45-min hardcoded fallback)
      const paceSecPerKm = paceStringToSecPerKm(workout.targetPace);
      if (workout.distance && paceSecPerKm) return Math.round((workout.distance * paceSecPerKm) / 60);
      // Last resort: distance-only estimate at a moderate default (6 min/km)
      if (workout.distance) return Math.round(workout.distance * 6);
      return 30;
    })(),
    // No distance means a timed session — never invent one. The old "?? 5" turned Damion's
    // 25-minute walk-run into a "5 km" session whose finish cue ("That's 5 km done",
    // distance >= 5.0) never fired (2026-10-10).
    targetDistanceKm:      workout.distance ?? 0,
    // Effort-led sessions (walk-run, return to running) coach to feel, not pace — and their
    // enriched paces can be a walk+jog average that is no jog pace at all (8:59 for Damion).
    targetPaceMin:         effortLed ? undefined : paceStringToSecPerKm(workout.targetPace),
    targetPaceMax:         !effortLed && workout.targetPace
                             ? paceStringToSecPerKm(workout.targetPace)! + 30  // +30s/km tolerance
                             : undefined,
    targetHRMin:           resolvedTargetHRMin,
    targetHRMax:           resolvedTargetHRMax,
    sessionInstructions:   workout.instructions ?? workout.description ?? undefined,
    // Interval/walk-run rep structure
    intervalCount:             workout.intervalCount ?? undefined,
    intervalDistanceMeters:    workout.intervalDistanceMeters ?? undefined,
    intervalDurationSeconds:   workout.intervalDurationSeconds ?? undefined,
    // Recovery/walk phase duration — critical for walk_run and interval sessions
    recoveryDurationSeconds:   (workout as any).restDurationSeconds ?? undefined,
    // Per-phase HR targets — enables accurate phase-specific reactive coaching
    intervalHRMin:             (workout as any).intervalHeartRateMin ?? undefined,
    intervalHRMax:             (workout as any).intervalHeartRateMax ?? undefined,
    recoveryHRMax:             (workout as any).restHeartRateMax ?? undefined,
    // Per-phase pace targets
    intervalTargetPaceSecPerKm: effortLed ? undefined : paceStringToSecPerKm((workout as any).intervalTargetPace),
    recoveryTargetPaceSecPerKm: effortLed ? undefined : paceStringToSecPerKm((workout as any).restTargetPace),
    runnerProfile: {
      age:                  (user as any).age ?? undefined,
      gender:               (user as any).gender ?? undefined,
      fitnessLevel:         (user as any).fitnessLevel ?? "intermediate",
      recentPaceAvgSecPerKm: (user as any).recentPaceAvgSecPerKm ?? undefined,
      recentHRAvg:          (user as any).recentHRAvg ?? undefined,
      injuries:             (user as any).injuryHistory ? [(user as any).injuryHistory] : [],
      weeklyMileageKm:      (user as any).averageWeeklyMileage ?? undefined,
    },
    coachName:        (user as any).coachName  ?? "Coach",
    coachTone:        (user as any).coachTone  ?? "motivational",
    coachAccent:      (user as any).coachAccent ?? undefined,
    aiRunnerProfile,       // "What I know about you" personalisation block
    // HR monitor availability — inferred from recent runs. If none of the last 5 runs have avgHR,
    // the athlete likely doesn't have an HR monitor and OpenAI should design pace/effort triggers instead.
    // HR monitor availability:
    //   • If Android passed hasWatchConnected explicitly → use that (most accurate signal).
    //   • Otherwise fall back to historical inference: did any of the last 5 runs have avgHR?
    hasHeartRateMonitor: hasWatchConnected !== undefined
      ? hasWatchConnected
      : recentRuns.some(r => r.avgHR && r.avgHR > 0),
    // Primary session constraint — determines what the coaching plan is organised around.
    // Rule:
    //   • interval/walk_run with reps → "intervals" (rep-centric coaching)
    //   • explicit target distance set → "distance" (km-split / distance-milestone coaching)
    //   • no target distance but duration set → "duration" (time-milestone coaching)
    primaryConstraint: (workout.intervalCount && workout.intervalCount > 0)
      ? "intervals"
      : (workout.distance && workout.distance > 0)
        ? "distance"
        : "duration",
    sessionIntent:    workout.sessionIntent ?? undefined,  // What this session is designed to achieve
    trainingWeekNumber,    // Current week in plan (e.g. 3) — sets tone and progression expectations
    trainingTotalWeeks,    // Total weeks in plan (e.g. 16)
    recentRuns,            // Last 5 runs with type, pace, HR, and hard/easy classification
  };

  // 6. Generate the bespoke coaching plan
  console.log(
    `[getOrGenerateSessionCoaching] Generating plan for ${workout.workoutType} workout ${plannedWorkoutId}`,
    `intervals=${params.intervalCount} jogSec=${params.intervalDurationSeconds} walkSec=${params.recoveryDurationSeconds}`,
    `hrWork=${params.intervalHRMin}–${params.intervalHRMax} hrWalk<${params.recoveryHRMax}`,
  );
  const plan = sanitizeSessionPlanForDelivery(applyHrTriggerGuard(await generateSessionCoaching(params)),
    { cadenceTarget: await personalCadenceTarget(userId) });

  // 7. Persist to DB — upsert into sessionInstructions
  //    Store the full plan in sessionStructure (jsonb) alongside the existing fields
  //    for backward compatibility with any code reading the old format
  try {
    const existingRecord = await db
      .select({ id: sessionInstructions.id })
      .from(sessionInstructions)
      .where(eq(sessionInstructions.plannedWorkoutId, plannedWorkoutId))
      .then((rows) => rows[0]);

    const upsertData = {
      plannedWorkoutId,
      preRunBrief:            plan.preRunBrief,
      sessionStructure:       plan as any,  // full plan stored here
      aiDeterminedTone:       plan.coachingTone,
      aiDeterminedIntensity:  plan.targetMetrics.isRecovery ? "relaxed"
                                : plan.targetMetrics.isSpeedWork ? "intense"
                                : "moderate",
      toneReasoning:          `Dynamic coaching plan. CueingStrategy: ${plan.cueingStrategy}. Goal: ${plan.sessionGoal}.`,
      coachingStyle: {
        tone:               plan.coachingTone,
        encouragementLevel: plan.targetMetrics.isRecovery ? "low" : plan.targetMetrics.isSpeedWork ? "high" : "moderate",
        detailDepth:        plan.targetMetrics.isSpeedWork ? "detailed" : "moderate",
        technicalDepth:     plan.targetMetrics.isSpeedWork ? "advanced" : "moderate",
      },
      insightFilters: {
        include: plan.targetMetrics.primaryMetric === "heart_rate"
          ? ["hr_zone", "pace_deviation", "effort_level"]
          : ["pace_deviation", "effort_level", "split_time"],
        exclude: plan.targetMetrics.isRecovery ? ["pace_deviation"] : [],
      },
      generatedVersion: CURRENT_PLAN_VERSION,
      updatedAt: new Date(),
    };

    if (existingRecord) {
      await db
        .update(sessionInstructions)
        .set(upsertData)
        .where(eq(sessionInstructions.id, existingRecord.id));
    } else {
      await db.insert(sessionInstructions).values(upsertData);
    }

    console.log(`[getOrGenerateSessionCoaching] Persisted plan for workout ${plannedWorkoutId}`);
  } catch (dbError) {
    // Non-fatal — log but return plan anyway so the run isn't blocked
    console.error("[getOrGenerateSessionCoaching] Failed to persist coaching plan:", dbError);
  }

  return plan;
}

/**
 * Load a previously generated SessionCoachingPlan from DB.
 * Returns null if no plan exists yet (run hasn't been prepared).
 */
export async function loadSessionCoachingPlan(
  plannedWorkoutId: string,
  userId?: string,
): Promise<SessionCoachingPlan | null> {
  const record = await db
    .select()
    .from(sessionInstructions)
    .where(eq(sessionInstructions.plannedWorkoutId, plannedWorkoutId))
    .then((rows) => rows[0]);

  if (!record?.sessionStructure) return null;

  const structure = record.sessionStructure as any;

  // Ensure it's the new format (v2.0 with phases/triggers)
  if (structure?.phases && structure?.triggers && structure?.cueingStrategy) {
    return sanitizeSessionPlanForDelivery(applyHrTriggerGuard(structure as SessionCoachingPlan),
      { cadenceTarget: await personalCadenceTarget(userId) });
  }

  // Old format — return null, will be regenerated on next prepare
  return null;
}
