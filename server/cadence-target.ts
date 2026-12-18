// Personal cadence target for easy-run coaching (2026-12-18).
//
// Cadence falls with pace: Daniel runs 158–166 spm around 5:00/km, 156 at 5:34, ~148 when running
// at 7:20 on an easy day. The usual advice for slower runs is to keep the cadence up with shorter
// steps (roughly +5–8%), which lowers the load per stride and helps keep heart rate down on easy
// days and climbs. So the target is the runner's own normal cadence (median of recent runs, one per
// outing) minus a small easy-pace allowance. Checked on production 2026-12-18: the 8 runners with
// enough cadence data have medians of 158–178; Daniel's gives 155.
import { and, desc, eq, gte } from "drizzle-orm";
import { db } from "./db";
import { runs } from "@shared/schema";
import { DEFAULT_CADENCE_TARGET } from "./hr-led-coaching";
export { DEFAULT_CADENCE_TARGET };

const EASY_ALLOWANCE = 4;
const MIN_TARGET = 150;
const MAX_TARGET = 172;

export function cadenceTargetFrom(cadences: number[]): number {
  const xs = cadences.filter(c => c >= 140 && c <= 200).sort((a, b) => a - b);
  if (xs.length < 2) return DEFAULT_CADENCE_TARGET;
  const mid = Math.floor(xs.length / 2);
  const median = xs.length % 2 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2;
  return Math.max(MIN_TARGET, Math.min(MAX_TARGET, Math.round(median - EASY_ALLOWANCE)));
}

export async function personalCadenceTarget(userId: string | null | undefined): Promise<number> {
  if (!userId) return DEFAULT_CADENCE_TARGET;
  try {
    const rows = await db.select({ cadence: runs.cadence, completedAt: runs.completedAt,
      duration: runs.duration, workoutType: runs.workoutType, recordingSource: runs.recordingSource })
      .from(runs)
      .where(and(eq(runs.userId, userId), gte(runs.completedAt, new Date(Date.now() - 120 * 86_400_000))))
      .orderBy(desc(runs.completedAt)).limit(40);
    // One value per outing: a run recorded by phone and watch is stored more than once, with
    // slightly different distances, so copies are recognised by finishing within 20 minutes.
    const kept: number[] = [];
    const cadences: number[] = [];
    for (const r of rows) {
      if (!r.cadence || (r.duration ?? 0) < 600) continue;
      if (/walk/i.test(r.workoutType ?? "") || r.recordingSource === "health_import") continue;
      const t = r.completedAt ? new Date(r.completedAt).getTime() : 0;
      if (t && kept.some(k => Math.abs(k - t) < 20 * 60_000)) continue;
      if (t) kept.push(t);
      cadences.push(Number(r.cadence));
      if (cadences.length >= 10) break;
    }
    return cadenceTargetFrom(cadences);
  } catch {
    return DEFAULT_CADENCE_TARGET;
  }
}
