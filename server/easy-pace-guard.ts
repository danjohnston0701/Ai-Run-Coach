// Easy sessions run at tempo pace (Wayne, 2026-12-12). He picked "Easy Run" on the setup screen,
// ran km 2–4 at 4:32–4:50 (his tempo run was 4:44, his easy runs 5:13–5:41) and the coach cheered
// "absolutely flying… a real cracker for an easy session". With no heart rate the coach can't
// judge effort, but the runner's own pace bands are known: the same anchor the plans use
// (derivePaceAnchor in plan-quality.ts — best effort of 3 km+ projected to a 5K), so live coaching
// and the plans agree on what "easy" and "tempo" mean for this runner.
//
// Daniel's call: flag it. When an easy/recovery/long session is at tempo pace or quicker (at or
// faster than the slow end of the runner's tempo band), the prompt tells the coach to say so and
// suggest settling to easy, instead of praising the speed. Free runs are untouched (the "never
// tell a free runner to slow down" rule stands), as are walks, walk-runs and orientations.
import { db } from "./db";
import { runs } from "@shared/schema";
import { and, eq, gte } from "drizzle-orm";
import { derivePaceAnchor, fmtPace, classifySession, type PaceAnchor } from "./plan-quality";

const ANCHOR_DAYS = 60;
const CACHE_MS = 10 * 60 * 1000;
const cache = new Map<string, { at: number; anchor: PaceAnchor | null }>();

async function paceAnchorFor(userId: string): Promise<PaceAnchor | null> {
  const hit = cache.get(userId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.anchor;
  let anchor: PaceAnchor | null = null;
  try {
    const recent = await db
      .select({ distance: runs.distance, duration: runs.duration, movingTime: runs.movingTime, completedAt: runs.completedAt })
      .from(runs)
      .where(and(eq(runs.userId, userId), gte(runs.completedAt, new Date(Date.now() - ANCHOR_DAYS * 86400_000))));
    anchor = derivePaceAnchor(recent as any);
  } catch (e: any) {
    console.warn("[EasyPaceGuard] anchor lookup failed:", e.message);
  }
  cache.set(userId, { at: Date.now(), anchor });
  return anchor;
}

const paceSecs = (p: unknown): number | null => {
  if (typeof p !== "string") return null;
  const m = p.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const s = Number(m[1]) * 60 + Number(m[2]);
  return s >= 150 && s <= 900 ? s : null;
};

/** True for the session types this applies to: easy, recovery and long runs (not walk-runs/orientations). */
export function isEasyRunType(workoutType?: string | null): boolean {
  if (!workoutType) return false;
  const c = classifySession(workoutType);
  return c === "easy" || c === "recovery" || c === "long";
}

/**
 * Prompt block for an easy session being run at tempo pace or quicker; '' otherwise.
 * `pace` is the figure being judged ("m:ss"): the split for km-split cues, else the current pace
 * with `confirmPace` (the average so far) as a check.
 */
export async function easyPaceGuardNote(opts: {
  userId?: string | null;
  workoutType?: string | null;
  activityType?: string | null;
  pace?: string | null;
  /** For instant readings: the average so far must also be quicker than easy, so one fast patch
   *  (a downhill, a GPS blip) doesn't trigger it. */
  confirmPace?: string | null;
}): Promise<string> {
  if (!opts.userId || !isEasyRunType(opts.workoutType)) return "";
  if (String(opts.activityType ?? "").toLowerCase().startsWith("walk")) return "";
  const secs = paceSecs(opts.pace);
  if (!secs) return "";
  const anchor = await paceAnchorFor(opts.userId);
  if (!anchor || secs > anchor.tempo.max) return "";
  if (opts.confirmPace !== undefined) {
    const avg = paceSecs(opts.confirmPace);
    if (!avg || avg > anchor.easy.min - 10) return "";
  }
  const kind = String(opts.workoutType).replace(/_/g, " ");
  return `\n\nEASY SESSION AT TEMPO PACE (overrides any encouragement to hold or push this pace): this is ${/^[aeiou]/i.test(kind) ? "an" : "a"} ${kind} session, but ${fmtPace(secs)}/km is tempo pace or quicker for this runner (their tempo is ${fmtPace(anchor.tempo.min)}–${fmtPace(anchor.tempo.max)}/km; easy for them is about ${fmtPace(anchor.easy.min)}/km or slower). Say so plainly but warmly, in your own words: this is quicker than easy for them, and settling back to around ${fmtPace(anchor.easy.min)} or slower lets the ${kind} do its job (aerobic base, recovery, fresh legs for the hard days). Do NOT praise the speed or call it a great, fast, flying or ripper split. Not a scolding — one clear suggestion.`;
}
