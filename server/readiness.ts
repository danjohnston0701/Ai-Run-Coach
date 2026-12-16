// Daily readiness check-in (2026-12-16). Recovery data the AI may use: the runner's own answers,
// not Garmin Connect (whose terms bar AI use) or any other third party. Before a plan session
// the apps ask three 1–5 questions — sleep, legs, energy — once a day, skippable. The answer:
//  - feeds the pre-run brief (readinessBriefingContext) and the plan reassessment (7-day trend);
//  - before a hard session on a low day, offers to swap in a shorter easy run (swapToEasy),
//    with the original kept on the check-in row so it can be undone (undoSwap).
// Android ui/components/ReadinessCheckIn.kt and iOS ReadinessCheckIn.swift mirror the wording
// and thresholds: change all three together.
import { db, pool } from "./db";
import { plannedWorkouts, trainingPlans, users } from "@shared/schema";
import { and, eq } from "drizzle-orm";
import { localDay } from "./plan-pause";

export type ReadinessLevel = "good" | "ok" | "low";

/** Sessions where a low day changes the advice: hard or long. */
const HARD_SESSION = /tempo|threshold|interval|fartlek|hill|long|race|progression|speed|vo2|time_trial/i;

export function isHardSession(workoutType: string | null | undefined): boolean {
  return !!workoutType && HARD_SESSION.test(workoutType);
}

/** 1–5 answers → level. Any single 1 or an average under 2.7 is a low day. */
export function readinessLevel(sleep: number, legs: number, energy: number): { score: number; level: ReadinessLevel } {
  const score = Math.round(((sleep + legs + energy) / 3) * 10) / 10;
  const min = Math.min(sleep, legs, energy);
  const level: ReadinessLevel = min <= 1 || score < 2.7 ? "low" : score >= 3.7 && min >= 3 ? "good" : "ok";
  return { score, level };
}

/** What the apps show after the check-in. */
export function readinessAdvice(level: ReadinessLevel, hard: boolean, answers: { sleep: number; legs: number; energy: number }) {
  const weakest = (["sleep", "legs", "energy"] as const).reduce((a, b) => (answers[b] < answers[a] ? b : a));
  const why = weakest === "sleep" ? "a poor night's sleep" : weakest === "legs" ? "tired legs" : "low energy";
  if (level === "good") {
    return { title: "Good to go", message: hard ? "You're ready for today's session. Run it as planned." : "You're ready. Enjoy today's run.", offerSwap: false };
  }
  if (level === "ok") {
    return {
      title: "Ease into it",
      message: hard
        ? `With ${why}, start the first part conservatively and build into the session. If it still feels hard after 10 minutes, it's fine to keep the effort easy.`
        : "Start gently and let your body warm up before settling into your pace.",
      offerSwap: false,
    };
  }
  return {
    title: "Take it easy today",
    message: hard
      ? `With ${why}, a hard session today is more likely to dig you into a hole than make you fitter. You can swap it for a shorter easy run, and your plan carries on as normal.`
      : `With ${why}, keep today's run gentle. Cut it short if you need to: an easy day done is better than a hard day forced.`,
    offerSwap: hard,
  };
}

let tableReady: Promise<void> | null = null;
export function ensureReadinessTable(): Promise<void> {
  if (tableReady) return tableReady;
  tableReady = pool.query(`
    CREATE TABLE IF NOT EXISTS readiness_checkins (
      id SERIAL PRIMARY KEY,
      user_id VARCHAR NOT NULL,
      checkin_date DATE NOT NULL,
      sleep SMALLINT NOT NULL,
      legs SMALLINT NOT NULL,
      energy SMALLINT NOT NULL,
      score REAL NOT NULL,
      level TEXT NOT NULL,
      planned_workout_id VARCHAR,
      action TEXT,
      original_workout JSONB,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
      UNIQUE (user_id, checkin_date)
    )`).then(() => undefined).catch((e: unknown) => { tableReady = null; throw e; });
  return tableReady as Promise<void>;
}

export class ReadinessError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

async function todayFor(userId: string): Promise<string> {
  const [u] = await db.select({ tz: users.timezone }).from(users).where(eq(users.id, userId)).limit(1);
  return new Date(localDay(new Date(), u?.tz)).toISOString().slice(0, 10);
}

function rowOut(r: any) {
  if (!r) return null;
  const hard = r.hard ?? false;
  const answers = { sleep: r.sleep, legs: r.legs, energy: r.energy };
  return {
    date: typeof r.checkin_date === "string" ? r.checkin_date.slice(0, 10) : new Date(r.checkin_date).toISOString().slice(0, 10),
    ...answers,
    score: r.score,
    level: r.level as ReadinessLevel,
    action: r.action ?? null,
    swappedWorkoutId: r.action === "swap_easy" ? r.planned_workout_id : null,
    ...readinessAdvice(r.level, hard, answers),
  };
}

async function workoutForUser(workoutId: string, userId: string) {
  const [w] = await db.select({ w: plannedWorkouts, planUser: trainingPlans.userId })
    .from(plannedWorkouts).innerJoin(trainingPlans, eq(plannedWorkouts.trainingPlanId, trainingPlans.id))
    .where(and(eq(plannedWorkouts.id, workoutId), eq(trainingPlans.userId, userId))).limit(1);
  return w?.w ?? null;
}

const valid = (n: any) => Number.isInteger(n) && n >= 1 && n <= 5;

export async function saveCheckin(userId: string, body: any) {
  await ensureReadinessTable();
  const sleep = Number(body?.sleep), legs = Number(body?.legs), energy = Number(body?.energy);
  if (![sleep, legs, energy].every(valid)) throw new ReadinessError("sleep, legs and energy must each be 1–5");
  const workoutId: string | null = typeof body?.workoutId === "string" ? body.workoutId : null;
  const workout = workoutId ? await workoutForUser(workoutId, userId) : null;
  const { score, level } = readinessLevel(sleep, legs, energy);
  const date = await todayFor(userId);
  const { rows } = await pool.query(
    `INSERT INTO readiness_checkins (user_id, checkin_date, sleep, legs, energy, score, level, planned_workout_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (user_id, checkin_date) DO UPDATE SET sleep=$3, legs=$4, energy=$5, score=$6, level=$7,
       planned_workout_id = CASE WHEN readiness_checkins.action = 'swap_easy' THEN readiness_checkins.planned_workout_id ELSE $8 END,
       updated_at = NOW()
     RETURNING *`,
    [userId, date, sleep, legs, energy, score, level, workout?.id ?? null],
  );
  console.log(`[Readiness] ${userId} ${date}: sleep ${sleep} legs ${legs} energy ${energy} → ${level}${workout ? ` before ${workout.workoutType}` : ""}`);
  return rowOut({ ...rows[0], hard: isHardSession(workout?.workoutType) });
}

export async function getToday(userId: string, workoutId?: string | null) {
  await ensureReadinessTable();
  const date = await todayFor(userId);
  const { rows } = await pool.query(`SELECT * FROM readiness_checkins WHERE user_id=$1 AND checkin_date=$2`, [userId, date]);
  if (!rows[0]) return null;
  const wid = workoutId ?? rows[0].planned_workout_id;
  const workout = wid ? await workoutForUser(wid, userId) : null;
  // A swapped session is easy now; the advice is about the session they checked in for.
  const hard = rows[0].action === "swap_easy" ? true : isHardSession(workout?.workoutType);
  return rowOut({ ...rows[0], hard });
}

/** Low day before a hard session: replace it with a shorter easy run, keeping the original to undo. */
export async function swapToEasy(userId: string, workoutId: string) {
  await ensureReadinessTable();
  const date = await todayFor(userId);
  const { rows } = await pool.query(`SELECT * FROM readiness_checkins WHERE user_id=$1 AND checkin_date=$2`, [userId, date]);
  const checkin = rows[0];
  if (!checkin) throw new ReadinessError("Do today's check-in first", 409);
  if (checkin.action === "swap_easy") return getToday(userId, workoutId);
  const w = await workoutForUser(workoutId, userId);
  if (!w) throw new ReadinessError("Session not found", 404);
  if (w.isCompleted) throw new ReadinessError("This session is already done", 409);
  if (!isHardSession(w.workoutType)) throw new ReadinessError("This session is already an easy one", 409);

  const km = w.distance && w.distance > 0 ? Math.max(3, Math.round(w.distance * 0.7 * 2) / 2) : null;
  const easyKm = km != null && w.distance ? Math.min(km, w.distance) : null;
  const easyDuration = w.duration && w.duration > 0 ? Math.round(w.duration * 0.7) : null;
  await db.update(plannedWorkouts).set({
    workoutType: "easy",
    distance: easyKm,
    duration: easyDuration,
    targetPace: null,
    intensity: "z2",
    hrZoneNumber: null, hrZoneMinBpm: null, hrZoneMaxBpm: null, hrZoneScenario: null,
    effortLabel: "Easy",
    effortDescription: "Conversational: you could talk in full sentences the whole way.",
    description: `Easy run, swapped in by your check-in (originally: ${w.description ?? w.workoutType}). Keep it relaxed so your body can recover; your plan carries on as normal.`,
    instructions: "Run at an easy, conversational effort the whole way. If you feel worse as you go, cut it short — that's the right call today.",
    intervalCount: null, intervalDistanceMeters: null, intervalDurationSeconds: null,
    restDistanceMeters: null, restDurationSeconds: null, intervalTargetPace: null, restTargetPace: null,
    intervalHeartRateMin: null, intervalHeartRateMax: null, restHeartRateMax: null,
    sessionGoal: "recovery",
    sessionIntent: "Recover from a low-readiness day while keeping the routine going.",
    sessionInstructionsId: null, // its coaching is rebuilt as an easy run when opened
  } as any).where(eq(plannedWorkouts.id, w.id));
  await pool.query(
    `UPDATE readiness_checkins SET action='swap_easy', planned_workout_id=$2, original_workout=$3, updated_at=NOW() WHERE id=$1`,
    [checkin.id, w.id, JSON.stringify(w)],
  );
  console.log(`[Readiness] ${userId}: swapped ${w.workoutType} ${w.id} for an easy run`);
  return getToday(userId, w.id);
}

/** Put the original session back. */
export async function undoSwap(userId: string) {
  await ensureReadinessTable();
  const date = await todayFor(userId);
  const { rows } = await pool.query(`SELECT * FROM readiness_checkins WHERE user_id=$1 AND checkin_date=$2`, [userId, date]);
  const checkin = rows[0];
  if (!checkin || checkin.action !== "swap_easy" || !checkin.original_workout) throw new ReadinessError("Nothing to undo", 409);
  const o = checkin.original_workout;
  const w = await workoutForUser(checkin.planned_workout_id, userId);
  if (!w) throw new ReadinessError("Session not found", 404);
  if (w.isCompleted) throw new ReadinessError("This session is already done", 409);
  const restore: Record<string, any> = {};
  for (const k of ["workoutType", "distance", "duration", "targetPace", "intensity", "hrZoneNumber", "hrZoneMinBpm", "hrZoneMaxBpm",
    "hrZoneScenario", "effortLabel", "effortDescription", "description", "instructions", "intervalCount", "intervalDistanceMeters",
    "intervalDurationSeconds", "restDistanceMeters", "restDurationSeconds", "intervalTargetPace", "restTargetPace",
    "intervalHeartRateMin", "intervalHeartRateMax", "restHeartRateMax", "sessionGoal", "sessionIntent", "sessionInstructionsId"]) {
    restore[k] = o[k] ?? null;
  }
  await db.update(plannedWorkouts).set(restore as any).where(eq(plannedWorkouts.id, w.id));
  await pool.query(`UPDATE readiness_checkins SET action='kept', original_workout=NULL, updated_at=NOW() WHERE id=$1`, [checkin.id]);
  return getToday(userId, w.id);
}

/** Today's answers, for the pre-run brief. Null when there's no check-in. */
export async function readinessBriefingContext(userId: string): Promise<string | null> {
  try {
    const t = await getToday(userId);
    if (!t) return null;
    const word = (n: number) => ["", "very poor", "poor", "average", "good", "great"][n];
    return `TODAY'S CHECK-IN (the runner's own answers, 1–5): sleep ${t.sleep} (${word(t.sleep)}), legs ${t.legs} (${word(t.legs)}), energy ${t.energy} (${word(t.energy)}) → ${t.level.toUpperCase()} readiness.${
      t.action === "swap_easy" ? " They swapped today's hard session for this easy run because of it." : ""
    } Acknowledge it briefly and coach to it: ${
      t.level === "low" ? "keep the effort easy and make cutting it short feel like a good decision, never push."
        : t.level === "ok" ? "start conservatively and build; no pressure on pace early on."
        : "they feel ready, so encourage running the session as planned."
    } Use only these answers for how they feel; there is no other wellness data.`;
  } catch {
    return null;
  }
}

/** The last 7 days of check-ins, for the plan reassessment. Empty when there are none. */
export async function readinessTrendForReassessment(userId: string): Promise<string> {
  try {
    await ensureReadinessTable();
    const { rows } = await pool.query(
      `SELECT checkin_date, sleep, legs, energy, level, action FROM readiness_checkins
       WHERE user_id=$1 AND checkin_date >= CURRENT_DATE - 7 ORDER BY checkin_date`, [userId]);
    if (!rows.length) return "";
    const lines = rows.map((r: any) =>
      `- ${new Date(r.checkin_date).toISOString().slice(0, 10)}: sleep ${r.sleep}, legs ${r.legs}, energy ${r.energy} (${r.level})${r.action === "swap_easy" ? ", swapped a hard session for easy" : ""}`);
    const lows = rows.filter((r: any) => r.level === "low").length;
    return `
DAILY READINESS CHECK-INS (runner's own answers, 1–5, last 7 days):
${lines.join("\n")}${lows >= 2 ? `\n⚠️ ${lows} low-readiness days this week: favour recovery — consider easing the next hard session or adding an easy day.` : ""}`;
  } catch {
    return "";
  }
}
