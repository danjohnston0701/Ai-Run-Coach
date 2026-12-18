// Session and week text that names days, kept true to the schedule (2026-12-18).
//
// The AI writes its text for the days it picked: "Post-Parkrun Recovery: run this gently the day
// after parkrun", "establishing the Tuesday / Thursday / Sunday rhythm". Then the sessions move,
// when the runner's training days are fitted at generation or when they change their days later,
// and the text kept the old days. Daniel (Wed/Fri/Sun, Saturday parkrun) had a Friday session
// "the day after parkrun".
//
// Only text that mentions a weekday, a regular session, or the day before/after is sent, with the
// facts around it: its own day, what's the day before and after (rest, a plan session, a regular
// session). The model may change only what's untrue and must keep every number. Anything it
// returns that adds a number or names a day that isn't in the facts is refused; with no usable
// answer, sentences naming a day that's wrong are removed.
import { db } from "./db";
import { plannedWorkouts, weeklyPlans, trainingPlans, users } from "@shared/schema";
import { and, eq, gte } from "drizzle-orm";
import { planChat } from "./plan-ai";
import { localDay } from "./plan-pause";
import { readRegularSessions, type StoredRegularSession } from "./plan-regular-sessions";

const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const DAY_RE = /\b(mon|tues|wednes|thurs|fri|satur|sun)days?\b/gi;
const RELATIVE_RE = /\b(day|night|morning) (after|before)\b|\byesterday\b|\btomorrow\b|\bweekend\b|\b(after|before|following) (your |the |a )?(parkrun|club|group)/i;
const DAY_DAY = 86_400_000;

const off = (d: number) => ((((Number(d) || 0) % 7) || 7) - 1); // 1..7 (0 or 7 = Sun) → 0..6
const dayWord = (word: string) => DAY_NAMES.findIndex(n => n.toLowerCase().startsWith(word.toLowerCase().slice(0, 3)));
const words = (s: string) => (s.toLowerCase().match(/[a-z]{4,}/g) ?? []);

export interface ScheduleWeek { weekNumber: number; weekDescription?: string | null; workouts: any[] }

interface Item { id: string; kind: "description" | "instructions" | "week"; text: string; facts: string; allowedDays: Set<number>; apply: (t: string) => void }

function mentionsSchedule(text: string, regular: StoredRegularSession[]): boolean {
  if (!text) return false;
  DAY_RE.lastIndex = 0;
  if (DAY_RE.test(text) || RELATIVE_RE.test(text)) return true;
  const w = new Set(words(text));
  return regular.some(r => words(r.name).some(x => w.has(x)));
}

/** Days named in a text (0..6). */
function namedDays(text: string): number[] {
  return [...text.matchAll(DAY_RE)].map(m => dayWord(m[1])).filter(d => d >= 0);
}

const numbers = (s: string) => (s.match(/\d+(?:[.:]\d+)?/g) ?? []);

/** A rewrite is kept only if it adds no number and names no day outside the facts. */
function acceptable(oldText: string, newText: string, allowed: Set<number>): boolean {
  if (!newText || typeof newText !== "string") return false;
  if (newText.length > Math.max(oldText.length * 1.4, oldText.length + 140)) return false;
  const have = new Set(numbers(oldText));
  if (numbers(newText).some(n => !have.has(n))) return false;
  return namedDays(newText).every(d => allowed.has(d));
}

/** No usable rewrite: remove sentences that name a day that's wrong for this text. */
function dropWrongDaySentences(text: string, allowed: Set<number>): string {
  const sentences = text.match(/[^.!?]+[.!?]*\s*/g) ?? [text];
  const kept = sentences.filter(s => namedDays(s).every(d => allowed.has(d)));
  const out = kept.join("").trim();
  return out.length >= 20 ? out : text;
}

/**
 * Rewrite day references in a block's session and week text for the days the sessions are on now.
 * `weeks[].workouts[].dayOfWeek` is Monday-first 1–7 (0 = Sunday also accepted). Mutates.
 */
export async function rewriteScheduleText(weeks: ScheduleWeek[], regular: StoredRegularSession[], tag: string): Promise<string[]> {
  const changes: string[] = [];
  if (!Array.isArray(weeks) || weeks.length === 0 || process.env.PLAN_SCHEDULE_TEXT === "0") return changes;
  const ordered = [...weeks].sort((a, b) => a.weekNumber - b.weekNumber);
  const extra = regular.filter(r => !r.countsTowardWeeklyTotal);

  // What happens on each absolute day of the block (week index × 7 + weekday).
  const byAbs = new Map<number, string>();
  ordered.forEach((w, wi) => {
    for (const r of extra) byAbs.set(wi * 7 + r.dayOfWeek - 1, `${r.name} (a regular run the athlete does on top of the plan)`);
    for (const wo of w.workouts ?? []) {
      if ((wo.workoutType ?? "") === "rest") continue;
      byAbs.set(wi * 7 + off(wo.dayOfWeek), `plan session: ${wo.description || wo.workoutType}`);
    }
  });
  const what = (abs: number) => byAbs.get(abs) ?? "rest day";
  const regularLine = regular.length
    ? `Regular sessions: ${regular.map(r => `${r.name} on ${DAY_NAMES[r.dayOfWeek - 1]}${r.countsTowardWeeklyTotal ? " (one of the plan's sessions)" : " (on top of the plan)"}`).join(", ")}.`
    : "No regular sessions.";
  const regularDays = regular.map(r => r.dayOfWeek - 1);

  const items: Item[] = [];
  ordered.forEach((w, wi) => {
    const sessions = (w.workouts ?? []).filter((wo: any) => (wo.workoutType ?? "") !== "rest");
    const weekDays = [...new Set(sessions.map((wo: any) => off(wo.dayOfWeek)))].sort((a, b) => a - b);
    if (w.weekDescription && mentionsSchedule(w.weekDescription, regular)) {
      items.push({
        id: `w${w.weekNumber}`, kind: "week", text: w.weekDescription,
        facts: `Week ${w.weekNumber}. Sessions on ${weekDays.map(d => DAY_NAMES[d]).join(", ") || "no days"}. ${regularLine}`,
        allowedDays: new Set([...weekDays, ...regularDays]),
        apply: t => { w.weekDescription = t; },
      });
    }
    sessions.forEach((wo: any, si: number) => {
      const d = off(wo.dayOfWeek);
      const abs = wi * 7 + d;
      const facts = `Week ${w.weekNumber}, ${DAY_NAMES[d]}. Day before (${DAY_NAMES[(d + 6) % 7]}): ${what(abs - 1)}. Day after (${DAY_NAMES[(d + 1) % 7]}): ${what(abs + 1)}. ${regularLine}`;
      const allowed = new Set([d, (d + 6) % 7, (d + 1) % 7, ...regularDays]);
      for (const kind of ["description", "instructions"] as const) {
        const text = String(wo[kind] ?? "");
        if (!mentionsSchedule(text, regular)) continue;
        items.push({ id: `s${w.weekNumber}_${si}_${kind[0]}`, kind, text, facts, allowedDays: allowed, apply: t => { wo[kind] = t; } });
      }
    });
  });
  if (items.length === 0) return changes;

  const system = `You are a running coach correcting a training plan's text after its sessions moved to different days. Distances, paces, zones and session types are final. You only fix what the text says about days and timing.`;
  const user = `For each item, the facts say which day it is on and what is on the days around it. If the text says something about days or timing that the facts contradict ("the day after parkrun" when parkrun is tomorrow, "Tuesday / Thursday / Sunday" when the sessions are on other days, a session title like "Post-Parkrun Recovery" when it isn't after parkrun), rewrite just that part so it is true. A session the day BEFORE a regular hard run like parkrun should read as a short easy run to stay fresh; a session the day AFTER it as an easy recovery or a relaxed long run on tired legs.
Keep everything else word for word. Never add or change a number. Don't name a day the facts don't give. Session titles ("description") stay under 90 characters. If an item is already true, leave it out.

ITEMS:
${JSON.stringify(items.map(i => ({ id: i.id, kind: i.kind === "description" ? "session title" : i.kind === "week" ? "week summary" : "session instructions", facts: i.facts, text: i.text })))}

Return JSON: {"items":[{"id":"<id>","text":"<corrected text>"}]}`;

  let answers = new Map<string, string>();
  try {
    const res = await planChat({
      task: "schedule-text",
      openaiModel: "gpt-4.1",
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
      temperature: 0.2,
      maxTokens: Math.min(8000, 400 + items.length * 250),
    });
    if (res.choices[0].finish_reason === "length") throw new Error("reply truncated");
    const parsed = JSON.parse(res.choices[0].message.content || "{}");
    answers = new Map((Array.isArray(parsed.items) ? parsed.items : []).map((x: any) => [String(x.id), String(x.text ?? "")]));
  } catch (err) {
    console.error(`[${tag}] Schedule text rewrite: AI unavailable, removing wrong-day sentences only:`, err);
  }

  for (const it of items) {
    const answer = answers.get(it.id);
    let next = it.text;
    if (answer != null && answer.trim() && acceptable(it.text, answer.trim(), it.allowedDays)) next = answer.trim();
    else if (it.kind !== "description") next = dropWrongDaySentences(it.text, it.allowedDays);
    if (it.kind === "description" && next.length > 90) continue;
    if (next !== it.text) {
      it.apply(next);
      changes.push(`${it.id}: "${it.text.slice(0, 70)}" → "${next.slice(0, 70)}"`);
    }
  }
  if (changes.length) console.log(`[${tag}] Schedule text: ${changes.length} rewritten\n  ${changes.join("\n  ")}`);
  return changes;
}

/**
 * The stored plan's open sessions from this week on (and their weeks' summaries), rewritten for
 * the days they're on now. Used after the runner changes their training days.
 */
export async function syncScheduleTextForPlan(planId: string, now = new Date(), dryRun = false): Promise<string[]> {
  const [plan] = await db.select().from(trainingPlans).where(eq(trainingPlans.id, planId)).limit(1);
  if (!plan) return [];
  const [u] = await db.select({ tz: users.timezone }).from(users).where(eq(users.id, plan.userId)).limit(1);
  const today = localDay(now, u?.tz);
  const monday = today - ((new Date(today).getUTCDay() + 6) % 7) * DAY_DAY;
  const rows = await db.select({ w: plannedWorkouts, week: weeklyPlans })
    .from(plannedWorkouts).innerJoin(weeklyPlans, eq(plannedWorkouts.weeklyPlanId, weeklyPlans.id))
    .where(and(eq(plannedWorkouts.trainingPlanId, planId), gte(plannedWorkouts.scheduledDate, new Date(monday))));
  const weeks = new Map<number, { row: any; workouts: any[] }>();
  for (const r of rows) {
    if (!r.w.scheduledDate) continue;
    if (!weeks.has(r.week.weekNumber)) weeks.set(r.week.weekNumber, { row: r.week, workouts: [] });
    const sd = new Date(r.w.scheduledDate);
    weeks.get(r.week.weekNumber)!.workouts.push({ ...r.w, dayOfWeek: ((sd.getUTCDay() + 6) % 7) + 1, __before: { d: r.w.description, i: r.w.instructions } });
  }
  const block: ScheduleWeek[] = [...weeks.entries()].map(([weekNumber, w]) => ({ weekNumber, weekDescription: w.row.weekDescription, workouts: w.workouts, __row: w.row } as any));
  const changes = await rewriteScheduleText(block, readRegularSessions((plan as any).regularSessions), `ScheduleText ${planId}`);
  if (!changes.length || dryRun) return changes;
  await db.transaction(async tx => {
    for (const w of block as any[]) {
      if (w.weekDescription !== w.__row.weekDescription) await tx.update(weeklyPlans).set({ weekDescription: w.weekDescription }).where(eq(weeklyPlans.id, w.__row.id));
      for (const wo of w.workouts) {
        if (wo.isCompleted) continue;
        const set: Record<string, any> = {};
        if (wo.description !== wo.__before.d) set.description = wo.description;
        if (wo.instructions !== wo.__before.i) set.instructions = wo.instructions;
        if (Object.keys(set).length) await tx.update(plannedWorkouts).set(set).where(eq(plannedWorkouts.id, wo.id));
      }
    }
  });
  return changes;
}

