/**
 * Run Compare endpoints (computation in server/run-compare.ts).
 *
 *   POST /api/run-compare            { runIds: [2–3] } → { reference, stepM, runs[], analysis | null }
 *       Fast: the overlays, splits and factors. Returns the cached AI analysis when there is one.
 *   POST /api/run-compare/analysis   { runIds: [2–3] } → { analysis, cached }
 *       The AI explanation. A new one spends one post-run-analysis allowance; a cached one is free.
 *
 * Owner-only. Runs imported through the old Strava API are never sent to the AI (Strava API
 * Policy §5.3) — the overlays still work for them, the analysis says why it's missing.
 * Results are cached in run_comparisons (auto-migrated), keyed by the runs and their
 * distance/duration so an end-trim or a later edit gets a fresh analysis.
 */
import type { Express, Response } from "express";
import { and, desc, eq, gte, inArray, lt } from "drizzle-orm";
import { authMiddleware, type AuthenticatedRequest } from "./auth";
import { storage } from "./storage";
import { db, pool } from "./db";
import { runs, garminWellnessMetrics } from "@shared/schema";
import { checkAndEnforceLimit, recordUsage } from "./usage-service";
import { planChat } from "./plan-ai";
import { ageFromDob } from "./heart-rate-zones";
import { firstNameOf } from "./utils/first-name";
import {
  type CompareRun, assignRoles, buildGap, buildSeries, buildSplits, buildTrack, computeFactors,
  fmtDuration, fmtPace, kmOf, paceToSec, secOf, splitsFromStored, stepFor, trainingBefore, weatherOf,
} from "./run-compare";

/** Bump when the prompt or the numbers it's given change, to regenerate cached analyses. */
const COMPARE_ANALYSIS_VERSION = 4; // 4: Garmin Connect wellness no longer in the prompt

class CompareError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function parseIds(body: any): string[] {
  const ids = Array.isArray(body?.runIds) ? body.runIds.map(String) : [];
  const unique = [...new Set<string>(ids.filter((s: string) => s.length > 0))];
  if (unique.length < 2 || unique.length > 3) throw new CompareError(400, "Pick 2 or 3 runs to compare.");
  return unique;
}

function completedDate(run: any): Date | null {
  const c = run.completedAt;
  if (!c) return null;
  const d = c instanceof Date ? c : new Date(typeof c === "number" ? c : String(c));
  return Number.isFinite(d.getTime()) ? d : null;
}

/** The comparison data for these runs (no AI). */
async function buildComparison(userId: string, ids: string[]) {
  const rows = await db.select().from(runs).where(and(inArray(runs.id, ids), eq(runs.userId, userId)));
  if (rows.length !== ids.length) throw new CompareError(404, "One of those runs couldn't be found.");
  const ordered = ids.map(id => rows.find(r => r.id === id)!);

  const dates = ordered.map(completedDate).filter((d): d is Date => d != null);
  const earliest = dates.length ? new Date(Math.min(...dates.map(d => d.getTime()))) : new Date();
  const latest = dates.length ? new Date(Math.max(...dates.map(d => d.getTime()))) : new Date();
  const history = await db
    .select({ completedAt: runs.completedAt, distance: runs.distance, workoutType: runs.workoutType })
    .from(runs)
    .where(and(eq(runs.userId, userId), gte(runs.completedAt, new Date(earliest.getTime() - 43 * 86400000)), lt(runs.completedAt, latest)))
    .orderBy(desc(runs.completedAt));

  const maxKm = Math.max(...ordered.map(r => kmOf(r.distance)));
  const stepM = stepFor(maxKm);

  const result: CompareRun[] = [];
  for (const run of ordered as any[]) {
    const pts = buildTrack(run);
    const series = pts ? buildSeries(pts, stepM) : [];
    const splits = pts ? buildSplits(pts, series) : splitsFromStored(run);
    const date = completedDate(run);
    let wellness: CompareRun["wellness"] = null;
    if (run.runDate) {
      try {
        const w = await db.query.garminWellnessMetrics.findFirst({
          where: and(eq(garminWellnessMetrics.userId, userId), eq(garminWellnessMetrics.date, run.runDate)),
        });
        if (w) {
          wellness = {
            sleepHours: w.totalSleepSeconds ? Math.round((w.totalSleepSeconds / 3600) * 10) / 10 : null,
            sleepScore: w.sleepScore ?? null,
            stress: w.averageStressLevel ?? null,
            bodyBattery: w.bodyBatteryHigh ?? null,
            hrv: w.hrvLastNightAvg != null ? Math.round(w.hrvLastNightAvg) : null,
          };
          if (Object.values(wellness).every(v => v == null)) wellness = null;
        }
      } catch { /* wellness table/columns missing: carry on without */ }
    }
    const distanceKm = kmOf(run.distance);
    const durationSec = secOf(run.duration);
    const avgPaceSec = paceToSec(run.avgPace) ?? (distanceKm > 0 ? Math.round(durationSec / distanceKm) : null);
    result.push({
      id: run.id,
      name: run.name || "Run",
      date: date ? date.toISOString() : null,
      localDate: run.runDate ?? null,
      localTime: run.runTime ?? null,
      workoutType: run.workoutType ?? null,
      recordingSource: run.recordingSource ?? null,
      knownRouteId: run.knownRouteId ?? null,
      distanceKm: Math.round(distanceKm * 100) / 100,
      durationSec,
      avgPaceSec,
      avgHr: run.avgHeartRate ?? null,
      maxHr: run.maxHeartRate ?? null,
      avgCadence: run.cadence ?? null,
      elevationGainM: run.elevationGain != null ? Math.round(run.elevationGain) : null,
      weather: weatherOf(run),
      hasTrack: series.length > 0,
      hasHr: series.some(p => p.hr != null) || run.avgHeartRate != null,
      factors: computeFactors(run, pts, series, splits),
      training: date ? trainingBefore(date, history as any) : null,
      wellness,
      series,
      splits,
      gap: [],
      roles: [],
    });
  }

  const referenceId = assignRoles(result);
  const ref = result.find(r => r.id === referenceId)!;
  for (const r of result) if (r !== ref) r.gap = buildGap(r.series, ref.series);

  return { referenceId, stepM, runs: result, rows: ordered as any[] };
}

function cacheKey(rows: any[]): string {
  return [...rows]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(r => `${r.id}:${kmOf(r.distance).toFixed(2)}:${secOf(r.duration)}`)
    .join("|");
}

async function cachedAnalysis(userId: string, key: string): Promise<any | null> {
  try {
    const { rows } = await pool.query(
      `SELECT analysis FROM run_comparisons WHERE user_id = $1 AND run_key = $2 AND version = $3`,
      [userId, key, COMPARE_ANALYSIS_VERSION],
    );
    return rows[0]?.analysis ?? null;
  } catch {
    return null;
  }
}

// ── AI prompt ───────────────────────────────────────────────────────────────────

/** "Thu 11 Dec" from the stored local date (the runner's timezone), else the UTC date. */
function dayLabel(r: CompareRun): string {
  const iso = r.localDate ?? r.date?.slice(0, 10);
  if (!iso) return "an unknown date";
  const d = new Date(`${iso}T12:00:00Z`);
  if (!Number.isFinite(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

function runLabel(r: CompareRun, all: CompareRun[]): string {
  const day = dayLabel(r);
  const sameDay = all.filter(o => dayLabel(o) === day).length > 1;
  return `${day}${sameDay && r.localTime ? ` ${r.localTime.slice(0, 5)}` : ""} "${r.name}"`;
}

function signed(sec: number): string {
  return `${sec > 0 ? "+" : sec < 0 ? "−" : "±"}${fmtDuration(Math.abs(Math.round(sec)))}`;
}

function describeRun(r: CompareRun, all: CompareRun[]): string {
  const f = r.factors;
  const lines: string[] = [];
  lines.push(`${runLabel(r, all)}${r.localTime ? ` started ${r.localTime.slice(0, 5)}` : ""}` +
    `${r.roles.length ? ` [${r.roles.join(", ")}]` : ""}`);
  lines.push(`  Session type: ${r.workoutType && r.workoutType !== "free" ? r.workoutType : "free run"}; recorded by ${r.recordingSource ?? "unknown"}`);
  lines.push(`  ${r.distanceKm} km in ${fmtDuration(r.durationSec)}, avg pace ${fmtPace(r.avgPaceSec)}/km` +
    `${r.avgHr ? `, avg HR ${r.avgHr}` : ", no heart-rate data"}${r.maxHr ? ` (max ${r.maxHr})` : ""}` +
    `${r.avgCadence ? `, cadence ${r.avgCadence} spm` : ""}`);
  lines.push(`  Pacing: first half ${fmtPace(f.firstHalfPaceSec)}/km, second half ${fmtPace(f.secondHalfPaceSec)}/km` +
    `${f.splitRatio != null ? ` (${f.splitRatio < 0.99 ? "negative split" : f.splitRatio > 1.03 ? `faded ${Math.round((f.splitRatio - 1) * 100)}%` : "even"})` : ""}` +
    `${f.kmPaceVariabilityPct != null ? `; km-to-km pace variation ${f.kmPaceVariabilityPct}%` : ""}` +
    `${f.stoppedSec >= 20 ? `; stopped or near-stopped for ${f.stoppedSec}s` : ""}`);
  if (f.metresPerBeat != null || f.firstHalfHr != null) {
    lines.push(`  Heart rate: ${f.metresPerBeat != null ? `efficiency ${f.metresPerBeat} m/min per beat` : ""}` +
      `${f.firstHalfHr != null ? `; first half ${f.firstHalfHr} bpm, second half ${f.secondHalfHr ?? "?"} bpm` : ""}` +
      `${f.hrDriftPct != null ? `; pace:HR decoupling ${f.hrDriftPct}%` : ""}`);
  }
  if (f.climbM != null) lines.push(`  Climb ${f.climbM} m, descent ${f.descentM ?? "?"} m`);
  if (r.weather) {
    const w = r.weather;
    lines.push(`  Weather: ${[w.temperature != null ? `${Math.round(w.temperature)}°C` : null, w.feelsLike != null ? `feels ${Math.round(w.feelsLike)}°C` : null,
      w.humidity != null ? `${Math.round(w.humidity)}% humidity` : null, w.windSpeed != null ? `wind ${Math.round(w.windSpeed)} km/h` : null, w.condition].filter(Boolean).join(", ")}`);
  } else {
    lines.push("  Weather: not recorded");
  }
  if (r.training) {
    const t = r.training;
    lines.push(`  Training before it: ${t.runs7d} runs / ${t.km7d} km in the 7 days before (${t.hardSessions7d} hard), ` +
      `${t.runs28d} runs / ${t.km28d} km in the 28 days before, ${t.avgWeeklyKm42d} km/week average over the 6 weeks before, longest ${t.longestKm28d} km in the 28 days before, ` +
      `${t.daysSinceLastRun != null ? `${t.daysSinceLastRun} days since the previous run` : "no earlier run on record"}`);
  }
  // Wellness (sleep, stress, body battery, HRV) comes from the Garmin Connect API, whose terms
  // bar it from AI processing: it's shown on the compare screen but never sent to the model
  // (same rule as the pre-run briefing, ai-service.ts "POLICY: Garmin Connect data excluded").
  if (r.splits.length) {
    lines.push("  Km splits (pace@HR, climb): " + r.splits.map(s =>
      `km${s.km}${s.distanceM < 950 ? `(${s.distanceM}m)` : ""} ${fmtPace(s.paceSec)}${s.hr ? `@${s.hr}` : ""}${s.climbM ? ` +${s.climbM}m` : ""}${s.descentM ? ` -${s.descentM}m` : ""}`,
    ).join(", "));
  }
  return lines.join("\n");
}

/** Pre-computed differences, so the model explains rather than does arithmetic. */
function describeDifferences(a: CompareRun, b: CompareRun, all: CompareRun[]): string {
  const lines: string[] = [`${runLabel(b, all)} compared with ${runLabel(a, all)}:`];
  // Total time is only fair at the same distance (within 1%); otherwise the time at the
  // distance both covered is the real difference (the app's headline uses the same rule).
  const similar = Math.abs(a.distanceKm - b.distanceKm) <= a.distanceKm * 0.01;
  if (similar) {
    lines.push(`  Total time ${signed(b.durationSec - a.durationSec)} (${b.durationSec < a.durationSec ? "faster" : "slower"})`);
  } else {
    const aT = new Map(a.series.map(p => [p.d, p.t]));
    const shared = [...b.series].reverse().find(p => aT.has(p.d));
    if (shared) {
      const diff = shared.t - aT.get(shared.d)!;
      lines.push(`  Distances differ (${b.distanceKm} vs ${a.distanceKm} km), so total times are NOT comparable. ` +
        `At the same ${(shared.d / 1000).toFixed(1)} km: ${signed(diff)} (${diff < 0 ? "faster" : diff > 0 ? "slower" : "level"}). Use this, not the totals.`);
    } else {
      lines.push(`  Distances differ (${b.distanceKm} vs ${a.distanceKm} km), so compare pace, not total time.`);
    }
  }
  if (a.avgPaceSec && b.avgPaceSec) lines.push(`  Avg pace ${signed(b.avgPaceSec - a.avgPaceSec)} per km`);
  const n = Math.min(a.splits.length, b.splits.length);
  const perKm: string[] = [];
  for (let i = 0; i < n; i++) {
    const sa = a.splits[i], sb = b.splits[i];
    if (sa.distanceM < 950 || sb.distanceM < 950) continue;
    const d = sb.timeSec - sa.timeSec;
    perKm.push(`km${i + 1} ${d === 0 ? "same" : d < 0 ? `${-d}s quicker` : `${d}s slower`}`);
  }
  if (perKm.length) lines.push(`  Per km: ${perKm.join(", ")}`);
  const fa = a.factors, fb = b.factors;
  if (fa.firstHalfPaceSec && fb.firstHalfPaceSec && fa.secondHalfPaceSec && fb.secondHalfPaceSec) {
    lines.push(`  First half ${signed(fb.firstHalfPaceSec - fa.firstHalfPaceSec)}/km, second half ${signed(fb.secondHalfPaceSec - fa.secondHalfPaceSec)}/km`);
  }
  if (fa.metresPerBeat && fb.metresPerBeat) {
    const pct = Math.round(((fb.metresPerBeat - fa.metresPerBeat) / fa.metresPerBeat) * 1000) / 10;
    lines.push(`  Heart-rate efficiency ${pct > 0 ? "+" : ""}${pct}% (${pct > 0 ? "more" : "less"} distance per heartbeat)`);
  }
  if (a.avgHr && b.avgHr) lines.push(`  Avg HR ${b.avgHr - a.avgHr >= 0 ? "+" : ""}${b.avgHr - a.avgHr} bpm`);
  if (fa.climbM != null && fb.climbM != null) lines.push(`  Climb ${fb.climbM - fa.climbM >= 0 ? "+" : ""}${fb.climbM - fa.climbM} m`);
  if (a.weather?.temperature != null && b.weather?.temperature != null) {
    lines.push(`  Temperature ${Math.round(b.weather.temperature - a.weather.temperature) >= 0 ? "+" : ""}${Math.round(b.weather.temperature - a.weather.temperature)}°C` +
      `${a.weather.humidity != null && b.weather.humidity != null ? `, humidity ${Math.round(b.weather.humidity - a.weather.humidity) >= 0 ? "+" : ""}${Math.round(b.weather.humidity - a.weather.humidity)} points` : ""}`);
  }
  if (a.training && b.training) {
    lines.push(`  Training in the 6 weeks before: ${b.training.avgWeeklyKm42d} vs ${a.training.avgWeeklyKm42d} km/week; ` +
      `28 days before: ${b.training.km28d} vs ${a.training.km28d} km; days since previous run: ${b.training.daysSinceLastRun ?? "?"} vs ${a.training.daysSinceLastRun ?? "?"}`);
  }
  return lines.join("\n");
}

function buildPrompt(user: any, data: { referenceId: string; runs: CompareRun[] }) {
  const name = firstNameOf(user?.name) ?? null;
  const age = ageFromDob(user?.dob);
  const chrono = [...data.runs].sort((a, b) => (a.date ?? "").localeCompare(b.date ?? ""));
  const sameRoute = chrono.every(r => r.knownRouteId && r.knownRouteId === chrono[0].knownRouteId);
  const kmSpread = Math.max(...chrono.map(r => r.distanceKm)) - Math.min(...chrono.map(r => r.distanceKm));
  const fastest = chrono.find(r => r.roles.includes("fastest"));
  const latest = chrono[chrono.length - 1];
  const system = `You are ${user?.coachName || "the runner's AI coach"}, an expert running coach and exercise physiologist. ` +
    `The runner wants to know WHY their performance changed between these sessions. Every other app just shows them numbers; ` +
    `your job is the explanation a great coach would give looking at the data with them. Be specific, honest and evidence-led, warm but not gushing.\n` +
    `How to reason:\n` +
    `- Lead with the biggest real cause, not a list. Weigh every factor against the numbers: fitness (heart-rate efficiency, HR at similar pace), ` +
    `pacing (first vs second half, which km the time was won or lost), terrain (climb), conditions (heat above ~15°C and high humidity raise HR and slow pace; wind), ` +
    `freshness and consistency (weekly km and days since the previous run in the weeks before each run), session intent.\n` +
    `- Use the pre-computed differences; don't redo the arithmetic. Quote real figures (paces, seconds, °C, km/week) as evidence.\n` +
    `- A difference under about 1% (a few seconds over 5 km) is level: call it even, not faster or slower, and explain what differed in how it was run instead.\n` +
    `- Use ONLY the data given. If something isn't recorded (sleep, HR, weather), don't mention or guess it.\n` +
    `- Say "likely" or "suggests" for causes the data supports but can't prove; be plain where the numbers are clear.\n` +
    `- Different session types or distances: say so and compare fairly. An easy run isn't a failed race.\n` +
    `- Name runs by their day and name exactly as labelled (e.g. 'Thu 11 Dec "cambridge Parkrun"' → "Thursday's parkrun" or "the 11 Dec parkrun"). Never "Run A".\n` +
    `- Paces as m:ss/km. Each text field 1–3 sentences. No emojis, no filler like "great job".\n` +
    (age != null && age < 18 ? "- The runner is under 18: no talk of weight or calories.\n" : "") +
    `Respond with a JSON object:\n` +
    `{\n` +
    `  "headline": "one sentence: the main story with the key number",\n` +
    `  "summary": "2–4 sentences: what changed and the most likely reasons, biggest first",\n` +
    `  "runVerdicts": [{"runId": "...", "verdict": "1–2 sentences on this run in context"}],\n` +
    `  "keyMoments": [{"fromKm": number, "toKm": number, "title": "short", "detail": "where time was gained or lost between the runs, with the evidence"}],\n` +
    `  "factors": [{"name": "Fitness|Pacing|Terrain|Conditions|Consistency|Freshness|Effort|Cadence|Session type", "impact": "major|moderate|minor", "direction": "helped|hurt|neutral", "detail": "which run it helped or hurt, and the evidence"}],\n` +
    `  "takeaways": ["2–4 concrete, specific things to repeat or change"],\n` +
    `  "nextSession": "one specific suggestion for their next run"\n` +
    `}\n` +
    `"direction" is from the point of view of the most recent run. keyMoments: 2–4, ordered by distance, each comparing the runs over that stretch. factors: 3–6, most important first.`;
  const diffs: string[] = [];
  for (let i = 1; i < chrono.length; i++) diffs.push(describeDifferences(chrono[i - 1], chrono[i], chrono));
  if (fastest && fastest !== latest && fastest !== chrono[chrono.length - 2]) diffs.push(describeDifferences(fastest, latest, chrono));
  const userMsg = [
    `Runner: ${name ?? "the runner"}${age != null ? `, ${age}` : ""}${user?.fitnessLevel ? `, ${user.fitnessLevel} level` : ""}.`,
    sameRoute ? "All these runs were on the same recognised route." : kmSpread > 0.5 ? `Distances differ by up to ${kmSpread.toFixed(1)} km — compare fairly.` : "Similar distances.",
    `Most recent: ${runLabel(latest, chrono)}.${fastest ? ` Fastest pace: ${runLabel(fastest, chrono)}.` : ""}`,
    "",
    "THE RUNS (oldest first)",
    ...chrono.map(r => describeRun(r, chrono)),
    "",
    "DIFFERENCES",
    ...diffs,
    "",
    `Run ids for runVerdicts: ${chrono.map(r => `${runLabel(r, chrono)} = ${r.id}`).join("; ")}`,
  ].join("\n");
  return { system, userMsg };
}

function cleanAnalysis(raw: any, runIds: string[]) {
  const str = (v: any) => (typeof v === "string" ? v.trim() : "");
  const arr = (v: any) => (Array.isArray(v) ? v : []);
  return {
    headline: str(raw?.headline),
    summary: str(raw?.summary),
    runVerdicts: arr(raw?.runVerdicts)
      .filter((v: any) => runIds.includes(String(v?.runId)))
      .map((v: any) => ({ runId: String(v.runId), verdict: str(v.verdict) })),
    keyMoments: arr(raw?.keyMoments)
      .map((m: any) => ({ fromKm: Number(m?.fromKm) || 0, toKm: Number(m?.toKm) || 0, title: str(m?.title), detail: str(m?.detail) }))
      .filter((m: any) => m.title || m.detail)
      .slice(0, 5),
    factors: arr(raw?.factors)
      .map((f: any) => ({
        name: str(f?.name) || "Factor",
        impact: ["major", "moderate", "minor"].includes(f?.impact) ? f.impact : "moderate",
        direction: ["helped", "hurt", "neutral"].includes(f?.direction) ? f.direction : "neutral",
        detail: str(f?.detail),
      }))
      .filter((f: any) => f.detail)
      .slice(0, 6),
    takeaways: arr(raw?.takeaways).map(str).filter(Boolean).slice(0, 5),
    nextSession: str(raw?.nextSession),
  };
}

export function registerRunCompareRoutes(app: Express) {
  app.post("/api/run-compare", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.userId;
      const ids = parseIds(req.body);
      const data = await buildComparison(userId, ids);
      const analysis = await cachedAnalysis(userId, cacheKey(data.rows));
      const stravaApi = data.rows.some(r => r.externalSource === "strava");
      res.json({
        referenceId: data.referenceId,
        stepM: data.stepM,
        runs: data.runs,
        analysis,
        analysisUnavailable: stravaApi ? "strava_api" : null,
      });
    } catch (err: any) {
      if (err instanceof CompareError) return res.status(err.status).json({ error: err.message });
      console.error("[RunCompare] compare failed:", err);
      res.status(500).json({ error: "Couldn't compare these runs." });
    }
  });

  app.post("/api/run-compare/analysis", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.userId;
      const ids = parseIds(req.body);
      const data = await buildComparison(userId, ids);
      if (data.rows.some(r => r.externalSource === "strava")) {
        return res.status(422).json({
          error: "One of these runs was imported from Strava, and Strava doesn't allow its data to be analysed by AI. The graphs still compare them.",
          code: "strava_api",
        });
      }
      const key = cacheKey(data.rows);
      const cached = await cachedAnalysis(userId, key);
      if (cached) return res.json({ analysis: cached, cached: true });

      const user = await storage.getUser(userId);
      const allowed = await checkAndEnforceLimit(res, userId, user?.subscriptionTier, "postRunAnalyses", 1,
        user?.trialExpiresAt ?? null, user?.createdAt ?? null, user?.aiPlansEnabled ?? true);
      if (!allowed) return;

      const { system, userMsg } = buildPrompt(user, data);
      const started = Date.now();
      const reply = await planChat({
        task: "run-compare",
        openaiModel: "gpt-4o",
        messages: [{ role: "system", content: system }, { role: "user", content: userMsg }],
        temperature: 0.4,
        maxTokens: 1800,
      });
      let parsed: any;
      const content = reply.choices[0]?.message?.content ?? "{}";
      try {
        parsed = JSON.parse(content);
      } catch (e: any) {
        console.warn(`[RunCompare] bad JSON from ${reply.provider}/${reply.model} (finish ${reply.choices[0]?.finish_reason}, ${content.length} chars): ${e?.message}\n--- start: ${content.slice(0, 300)}\n--- end: ${content.slice(-300)}`);
        throw new Error("AI reply wasn't valid JSON");
      }
      const analysis = { ...cleanAnalysis(parsed, ids), generatedAt: new Date().toISOString() };
      if (!analysis.headline && !analysis.summary) throw new Error("AI reply was empty");
      console.log(`[RunCompare] analysis for ${ids.length} runs by ${reply.provider}/${reply.model} in ${Date.now() - started} ms`);

      await pool.query(
        `INSERT INTO run_comparisons (user_id, run_key, version, analysis) VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, run_key, version) DO UPDATE SET analysis = EXCLUDED.analysis, created_at = NOW()`,
        [userId, key, COMPARE_ANALYSIS_VERSION, JSON.stringify(analysis)],
      ).catch((e: any) => console.warn("[RunCompare] cache write failed:", e?.message));
      recordUsage(userId, "postRunAnalyses");

      res.json({ analysis, cached: false });
    } catch (err: any) {
      if (err instanceof CompareError) return res.status(err.status).json({ error: err.message });
      console.error("[RunCompare] analysis failed:", err);
      res.status(500).json({ error: "The AI comparison didn't work this time. Please try again." });
    }
  });
}
