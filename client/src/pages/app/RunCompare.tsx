/*
 * Compare 2–3 runs (server/routes-run-compare.ts, computation in server/run-compare.ts).
 * Web port of Android `RunCompareScreen.kt` / iOS `RunCompareScreen.swift`: change them together.
 * Runs are shown oldest → newest and keep one colour everywhere (cyan, orange, violet).
 * Rules shared with the server prompt and both apps: same distance within 1% compares total
 * time, otherwise the time at the distance both covered; under 1% is "Level".
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useSearch } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2, Minus, Sparkles, TrendingDown, TrendingUp } from "lucide-react";
import { api, ApiError } from "@/lib/queryClient";
import { ErrorState, Loading, PageHeader, Panel } from "@/components/app/kit";
import { Button } from "@/components/ui/button";

/* ── API types (Android network/model/RunCompareModels.kt) ─────────────── */

type ComparePoint = { d: number; t: number; pace: number | null; hr: number | null; cad: number | null; alt: number | null };
type CompareSplit = { km: number; distanceM: number; timeSec: number; paceSec: number; hr: number | null; cadence: number | null; climbM: number | null; descentM: number | null };
type CompareRun = {
  id: string;
  name: string;
  date: string | null;
  localDate: string | null;
  localTime: string | null;
  workoutType: string | null;
  distanceKm: number;
  durationSec: number;
  avgPaceSec: number | null;
  avgHr: number | null;
  maxHr: number | null;
  avgCadence: number | null;
  elevationGainM: number | null;
  weather: { temperature: number | null; feelsLike: number | null; humidity: number | null; windSpeed: number | null; condition: string | null } | null;
  hasTrack: boolean;
  hasHr: boolean;
  factors: {
    firstHalfPaceSec: number | null;
    secondHalfPaceSec: number | null;
    splitRatio: number | null;
    kmPaceVariabilityPct: number | null;
    metresPerBeat: number | null;
    hrDriftPct: number | null;
    stoppedSec: number;
    climbM: number | null;
    descentM: number | null;
  };
  training: { runs7d: number; km7d: number; runs28d: number; km28d: number; avgWeeklyKm42d: number; longestKm28d: number; daysSinceLastRun: number | null; hardSessions7d: number } | null;
  wellness: { sleepHours: number | null; sleepScore: number | null; stress: number | null; bodyBattery: number | null; hrv: number | null } | null;
  series: ComparePoint[];
  splits: CompareSplit[];
  gap: { d: number; sec: number }[];
  roles: string[];
};
type Analysis = {
  headline?: string;
  summary?: string;
  runVerdicts?: { runId: string; verdict: string }[];
  keyMoments?: { fromKm: number; toKm: number; title: string; detail: string }[];
  factors?: { name: string; impact: string; direction: string; detail: string }[];
  takeaways?: string[];
  nextSession?: string;
};
type CompareResponse = { referenceId: string; stepM: number; runs: CompareRun[]; analysis: Analysis | null; analysisUnavailable: string | null };

const COLORS = ["#00D4FF", "#FF6B35", "#B388FF"];
type Shown = { run: CompareRun; color: string; label: string };

/* ── Formatting ─────────────────────────────────────────────────────────── */

function fmtPace(sec: number | null | undefined) {
  if (sec == null || sec <= 0) return "–";
  let m = Math.floor(sec / 60);
  let s = Math.round(sec % 60);
  if (s === 60) {
    m += 1;
    s = 0;
  }
  return `${m}:${String(s).padStart(2, "0")}`;
}
function fmtDur(sec: number) {
  const s = Math.round(Math.abs(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}
const trimKm = (km: number) => (Math.abs(km - Math.round(km)) < 0.05 ? String(Math.round(km)) : km.toFixed(1));

/** "Sat 14 Dec" from the run's timestamp, else its local date. */
function shortDate(r: CompareRun) {
  const opts: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" };
  if (r.date) {
    const d = new Date(r.date);
    if (isFinite(d.getTime())) return d.toLocaleDateString(undefined, opts);
  }
  if (r.localDate) {
    const d = new Date(`${r.localDate}T12:00:00`);
    if (isFinite(d.getTime())) return d.toLocaleDateString(undefined, opts);
  }
  return r.name;
}
function shortTime(r: CompareRun) {
  if (r.date) {
    const d = new Date(r.date);
    if (isFinite(d.getTime())) return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  }
  return r.localTime?.slice(0, 5) ?? "";
}

/* ── Page ───────────────────────────────────────────────────────────────── */

export default function RunCompare() {
  const search = useSearch();
  const ids = useMemo(
    () =>
      Array.from(
        new Set(
          (new URLSearchParams(search).get("ids") ?? "")
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
        ),
      ),
    [search],
  );
  const valid = ids.length >= 2 && ids.length <= 3;
  const q = useQuery({
    queryKey: ["run-compare", ids.join(",")],
    queryFn: () => api<CompareResponse>("POST", "/api/run-compare", { runIds: ids }),
    enabled: valid,
    staleTime: 5 * 60_000,
  });

  const analysis = useMutation({
    mutationFn: () => api<{ analysis: Analysis; cached: boolean }>("POST", "/api/run-compare/analysis", { runIds: ids }),
  });
  // The graphs come back fast; the coach's "why" is a second call, started automatically when
  // there's no cached one, so the overlays are readable while it thinks.
  const started = useRef(false);
  useEffect(() => {
    const d = q.data;
    if (!d || started.current || d.analysis || d.analysisUnavailable) return;
    started.current = true;
    analysis.mutate();
  }, [q.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const header = <PageHeader title="Compare runs" subtitle="Where you gained or lost time, and why" back={{ href: "/runs", label: "Runs" }} />;

  if (!valid) {
    return (
      <div>
        {header}
        <Panel className="panel-pad text-sm text-ink-2">
          Pick 2 or 3 runs to compare from <Link href="/runs" className="text-brand hover:underline">your runs</Link>.
        </Panel>
      </div>
    );
  }
  if (q.isLoading) return <div>{header}<Loading label="Lining up your runs…" /></div>;
  if (q.isError || !q.data) return <div>{header}<ErrorState error={q.error} onRetry={() => q.refetch()} /></div>;

  const a: AnalysisState = q.data.analysis
    ? { kind: "ready", a: q.data.analysis }
    : q.data.analysisUnavailable === "strava_api"
      ? { kind: "failed", message: "One of these runs was imported from Strava, and Strava doesn’t allow its data to be analysed by AI. The graphs still compare them.", canRetry: false }
      : analysis.data
        ? { kind: "ready", a: analysis.data.analysis }
        : analysis.isError
          ? {
              kind: "failed",
              message: (analysis.error as Error)?.message || "The AI comparison didn’t work this time.",
              canRetry: ![403, 422, 429].includes((analysis.error as ApiError)?.status),
            }
          : { kind: "loading" };

  return (
    <div>
      {header}
      <CompareContent data={q.data} state={a} onRetry={() => analysis.mutate()} />
    </div>
  );
}

type AnalysisState = { kind: "loading" } | { kind: "ready"; a: Analysis } | { kind: "failed"; message: string; canRetry: boolean };

function CompareContent({ data, state, onRetry }: { data: CompareResponse; state: AnalysisState; onRetry: () => void }) {
  const shown: Shown[] = useMemo(() => {
    const sorted = [...data.runs].sort((x, y) => (x.date ?? "").localeCompare(y.date ?? ""));
    const dates = sorted.map(shortDate);
    return sorted.map((r, i) => ({
      run: r,
      color: COLORS[i % COLORS.length],
      // Two runs on the same day: add the time so the labels differ.
      label: dates.filter((d) => d === dates[i]).length > 1 ? `${dates[i]} ${shortTime(r)}`.trim() : dates[i],
    }));
  }, [data]);
  const reference = shown.find((s) => s.run.id === data.referenceId) ?? shown[0];
  const maxKm = Math.max(...shown.map((s) => s.run.distanceKm));
  const anyTrack = shown.some((s) => s.run.series.length > 0);
  const ready = state.kind === "ready" ? state.a : null;
  const withHr = shown.filter((s) => s.run.series.some((p) => p.hr != null));
  const withAlt = shown.filter((s) => s.run.series.filter((p) => p.alt != null).length > 5);

  return (
    <div className="space-y-4">
      <RunLegend shown={shown} />
      <div className="grid items-start gap-4 lg:grid-cols-[1fr_1.6fr]">
        <HeadlineDelta shown={shown} />
        <AnalysisCard state={state} shown={shown} onRetry={onRetry} />
      </div>

      {anyTrack ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <SeriesChart title="Pace" subtitle="Higher is faster · hover to compare at any point" shown={shown} maxKm={maxKm} value={(p) => p.pace} invertY format={(v) => `${fmtPace(Math.round(v))}/km`} />
          {shown.length >= 2 && shown.some((s) => s.run.gap.length > 0) && <GapChart shown={shown} reference={reference} maxKm={maxKm} />}
          {withHr.length > 0 && (
            <SeriesChart
              title="Heart rate"
              subtitle="Lower at the same pace = fitter"
              shown={withHr}
              maxKm={maxKm}
              value={(p) => p.hr}
              format={(v) => `${Math.round(v)} bpm`}
              note={withHr.length < shown.length ? `No heart rate was recorded on ${shown.filter((s) => !withHr.includes(s)).map((s) => s.label).join(" or ")}.` : undefined}
            />
          )}
          {withAlt.length > 0 && <SeriesChart title="Elevation" subtitle="Altitude along each run" shown={withAlt} maxKm={maxKm} value={(p) => p.alt} format={(v) => `${Math.round(v)} m`} />}
        </div>
      ) : (
        <p className="text-sm text-ink-3">These runs have no GPS track, so there are no overlays — the numbers below still compare them.</p>
      )}

      {ready && ((ready.keyMoments?.length ?? 0) > 0 || (ready.factors?.length ?? 0) > 0) && (
        <div className="grid gap-4 lg:grid-cols-2">
          {(ready.keyMoments?.length ?? 0) > 0 && <KeyMoments a={ready} />}
          {(ready.factors?.length ?? 0) > 0 && <Factors a={ready} />}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <MetricsTable shown={shown} />
        {shown.some((s) => s.run.splits.length > 0) && <SplitsTable shown={shown} />}
      </div>

      {ready && ((ready.takeaways?.length ?? 0) > 0 || ready.nextSession) && <Takeaways a={ready} />}
    </div>
  );
}

/* ── Legend + headline ──────────────────────────────────────────────────── */

function RunLegend({ shown }: { shown: Shown[] }) {
  return (
    <div className={`grid gap-3 ${shown.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
      {shown.map((s) => {
        const roles = s.run.roles.filter((r) => r === "fastest" || r === "latest");
        return (
          <Link key={s.run.id} href={`/runs/${s.run.id}`} className="panel group block p-4 transition-colors hover:border-line-strong">
            <div className="h-1 rounded-full" style={{ background: s.color }} />
            <div className="mt-2.5 truncate text-sm font-bold" style={{ color: s.color }}>
              {s.label}
            </div>
            <div className="truncate text-xs text-ink-2 group-hover:text-ink">{s.run.name}</div>
            <div className="num mt-2 text-2xl font-bold text-ink">{fmtDur(s.run.durationSec)}</div>
            <div className="num text-xs text-ink-3">
              {s.run.distanceKm.toFixed(2)} km · {fmtPace(s.run.avgPaceSec)}/km
            </div>
            {roles.length > 0 && (
              <div className={`mt-1.5 text-xs font-semibold ${roles.includes("fastest") ? "text-brand-green" : "text-ink-2"}`}>
                {roles.map((r) => r[0].toUpperCase() + r.slice(1)).join(" · ")}
              </div>
            )}
          </Link>
        );
      })}
    </div>
  );
}

/** Latest vs earliest: the number the runner came here for. */
function HeadlineDelta({ shown }: { shown: Shown[] }) {
  if (shown.length < 2) return null;
  const first = shown[0].run;
  const last = shown[shown.length - 1].run;
  const firstLabel = shown[0].label;
  const similar = Math.abs(first.distanceKm - last.distanceKm) <= first.distanceKm * 0.01;
  const sharedGap = last.gap[last.gap.length - 1];
  let delta: { sec: number; base: number; where: string } | null = null;
  if (similar) delta = { sec: last.durationSec - first.durationSec, base: first.durationSec, where: `than ${firstLabel}` };
  else if (sharedGap && sharedGap.d >= 1000) {
    const km = sharedGap.d / 1000;
    delta = { sec: -sharedGap.sec, base: (first.avgPaceSec ?? 360) * km, where: `over the same ${km.toFixed(1)} km` };
  }
  let big: string;
  let caption: string;
  let tone: 1 | 0 | -1;
  if (delta) {
    const level = Math.abs(delta.sec) < delta.base * 0.01;
    tone = level ? 0 : delta.sec < 0 ? 1 : -1;
    big = level ? "Level" : `${delta.sec < 0 ? "−" : "+"}${fmtDur(delta.sec)}`;
    caption = tone === 0 ? `within ${Math.abs(delta.sec)} s ${delta.where}` : tone === 1 ? `faster ${delta.where}` : `slower ${delta.where}`;
  } else {
    const pa = first.avgPaceSec;
    const pb = last.avgPaceSec;
    if (pa == null || pb == null) return null;
    const diff = pb - pa;
    tone = Math.abs(diff) < pa * 0.01 ? 0 : diff < 0 ? 1 : -1;
    big = tone === 0 ? "Level" : `${diff < 0 ? "−" : "+"}${Math.abs(diff)} s/km`;
    caption = `pace vs ${firstLabel} (different distances)`;
  }
  const color = tone === 1 ? "text-brand-green" : tone === -1 ? "text-orange" : "text-ink";
  const Icon = tone === 1 ? TrendingUp : tone === -1 ? TrendingDown : Minus;
  return (
    <Panel className="panel-pad flex items-center gap-4">
      <div className="min-w-0 flex-1">
        <div className="text-xs text-ink-3">
          {shown[shown.length - 1].label} vs {firstLabel}
        </div>
        <div className={`num mt-1 text-4xl font-bold ${color}`}>{big}</div>
        <div className="mt-1 text-sm text-ink-2">{caption}</div>
      </div>
      <Icon className={`h-10 w-10 shrink-0 ${color}`} />
    </Panel>
  );
}

/* ── AI analysis ────────────────────────────────────────────────────────── */

function AnalysisCard({ state, shown, onRetry }: { state: AnalysisState; shown: Shown[]; onRetry: () => void }) {
  return (
    <div className="panel panel-pad border-brand/35">
      <div className="mb-3 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-brand">
        <Sparkles className="h-4 w-4" /> Coach’s analysis
      </div>
      {state.kind === "loading" && (
        <div className="flex items-center gap-3 text-sm text-ink-2">
          <Loader2 className="h-5 w-5 shrink-0 animate-spin text-brand" />
          Your coach is comparing pacing, heart rate, terrain, conditions and your training before each run…
        </div>
      )}
      {state.kind === "failed" && (
        <div>
          <p className="text-sm text-ink-2">{state.message}</p>
          {state.canRetry && (
            <Button variant="secondary" size="sm" className="mt-3" onClick={onRetry}>
              Try again
            </Button>
          )}
        </div>
      )}
      {state.kind === "ready" && (
        <div>
          {state.a.headline && <h3 className="mb-2 text-lg font-bold text-ink">{state.a.headline}</h3>}
          {state.a.summary && <p className="text-sm leading-relaxed text-ink-2">{state.a.summary}</p>}
          {(state.a.runVerdicts ?? []).map((v) => {
            const s = shown.find((x) => x.run.id === v.runId);
            if (!s) return null;
            return (
              <div key={v.runId} className="mt-2.5 flex gap-2.5 text-sm text-ink-2">
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: s.color }} />
                <span>{v.verdict}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Panel className="panel-pad">
      <div className="mb-3 text-xs font-bold uppercase tracking-wide text-ink-3">{title}</div>
      {children}
    </Panel>
  );
}

function KeyMoments({ a }: { a: Analysis }) {
  return (
    <Section title="Where the time went">
      <div className="divide-y divide-line">
        {(a.keyMoments ?? []).map((m, i) => (
          <div key={i} className="flex gap-3 py-3 first:pt-0 last:pb-0">
            <span className="num h-fit shrink-0 whitespace-nowrap rounded-md bg-brand/12 px-1.5 py-0.5 text-xs font-bold text-brand">
              {trimKm(m.fromKm)}–{trimKm(m.toKm)} km
            </span>
            <div>
              <div className="font-semibold text-ink">{m.title}</div>
              <div className="text-sm text-ink-2">{m.detail}</div>
            </div>
          </div>
        ))}
      </div>
    </Section>
  );
}

function Factors({ a }: { a: Analysis }) {
  return (
    <Section title="Why">
      <div className="space-y-4">
        {(a.factors ?? []).map((f, i) => {
          const color = f.direction === "helped" ? "#00E676" : f.direction === "hurt" ? "#FF9F43" : "#718096";
          const Icon = f.direction === "helped" ? TrendingUp : f.direction === "hurt" ? TrendingDown : Minus;
          return (
            <div key={i} className="flex gap-2.5">
              <Icon className="mt-0.5 h-5 w-5 shrink-0" style={{ color }} aria-label={f.direction} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-ink">{f.name}</span>
                  <span className="rounded border px-1.5 py-px text-[10px] font-bold uppercase" style={{ color, borderColor: `${color}99` }}>
                    {f.impact}
                  </span>
                </div>
                <div className="text-sm text-ink-2">{f.detail}</div>
              </div>
            </div>
          );
        })}
      </div>
    </Section>
  );
}

function Takeaways({ a }: { a: Analysis }) {
  return (
    <Section title="Takeaways">
      <ul className="space-y-1.5">
        {(a.takeaways ?? []).map((t, i) => (
          <li key={i} className="flex gap-2.5 text-sm text-ink-2">
            <span className="text-brand">•</span>
            {t}
          </li>
        ))}
      </ul>
      {a.nextSession && (
        <div className="mt-4">
          <div className="text-xs font-bold uppercase tracking-wide text-brand-green">Next run</div>
          <div className="mt-1 text-ink">{a.nextSession}</div>
        </div>
      )}
    </Section>
  );
}

/* ── Overlay charts ─────────────────────────────────────────────────────── */

type Line = { color: string; label: string; pts: [number, number][] };

function nearest(pts: [number, number][], km: number): number | null {
  let best: [number, number] | null = null;
  for (const p of pts) if (!best || Math.abs(p[0] - km) < Math.abs(best[0] - km)) best = p;
  return best && Math.abs(best[0] - km) <= 0.3 ? best[1] : null;
}

/** A round step near `raw` from 1/2/5/10/15/30/60… (seconds and bpm both read well). */
function niceStep(raw: number) {
  const steps = [1, 2, 5, 10, 15, 20, 30, 60, 120, 300, 600, 1200];
  return steps.find((s) => s >= raw) ?? (Math.floor(raw / 600) + 1) * 600;
}

function SeriesChart({
  title,
  subtitle,
  shown,
  maxKm,
  value,
  invertY = false,
  format,
  note,
}: {
  title: string;
  subtitle: string;
  shown: Shown[];
  maxKm: number;
  value: (p: ComparePoint) => number | null;
  invertY?: boolean;
  format: (v: number) => string;
  note?: string;
}) {
  const lines: Line[] = shown
    .map((s) => ({ color: s.color, label: s.label, pts: s.run.series.map((p) => [p.d / 1000, value(p)] as [number, number | null]).filter((x): x is [number, number] => x[1] != null) }))
    .filter((l) => l.pts.length >= 2);
  if (!lines.length) return null;
  // Robust range: ignore the extreme 2% so one GPS spike can't flatten everything.
  const all = lines.flatMap((l) => l.pts.map((p) => p[1])).sort((a, b) => a - b);
  const lo = all[Math.min(all.length - 1, Math.trunc(all.length * 0.02))];
  const hi = all[Math.min(all.length - 1, Math.trunc(all.length * 0.98))];
  const pad = Math.max((hi - lo) * 0.1, 1);
  return (
    <OverlayChart
      title={title}
      subtitle={subtitle}
      note={note}
      maxKm={maxKm}
      yMin={lo - pad}
      yMax={hi + pad}
      invertY={invertY}
      lines={lines}
      readout={(km) => lines.map((l) => ({ color: l.color, label: l.label, text: (() => { const v = nearest(l.pts, km); return v == null ? "–" : format(v); })() }))}
      yLabel={format}
    />
  );
}

/** Elapsed seconds at `d` metres along a run, interpolated between its resampled points. */
function timeAtMetres(series: ComparePoint[], d: number): number | null {
  if (!series.length) return null;
  if (d <= 0) return 0;
  let prevD = 0;
  let prevT = 0;
  for (const p of series) {
    if (p.d >= d) {
      const span = p.d - prevD;
      return span <= 0 ? p.t : prevT + ((p.t - prevT) * (d - prevD)) / span;
    }
    prevD = p.d;
    prevT = p.t;
  }
  return null;
}

/** Par pace (s/km) and each run's [km, seconds ahead of par] line, over the distance all covered. */
function raceWorm(shown: Shown[]): { parSecPerKm: number; lines: Line[] } | null {
  const runs = shown.filter((s) => s.run.series.length >= 2);
  if (runs.length < 2) return null;
  const sharedM = Math.min(...runs.map((r) => Math.max(...r.run.series.map((p) => p.d))));
  if (sharedM < 400) return null;
  const ends = runs.map((r) => timeAtMetres(r.run.series, sharedM));
  if (ends.some((t) => t == null)) return null;
  const parPerM = (ends as number[]).reduce((a, b) => a + b, 0) / ends.length / sharedM;
  const lines: Line[] = runs.map((r) => ({
    color: r.color,
    label: r.label,
    pts: [[0, 0] as [number, number], ...r.run.series.filter((p) => p.d <= sharedM).map((p) => [p.d / 1000, p.d * parPerM - p.t] as [number, number])],
  }));
  return { parSecPerKm: parPerM * 1000, lines };
}

/**
 * The race "worm": one line per run, each its time ahead of (+) or behind (−) a steady par pace
 * at every point, par being the runs' average pace over the distance they all covered. A fast
 * start that fades begins high and sinks; an even run climbs; lines cross where one run overtakes
 * the other. Line-for-line with Android GapChartCard and iOS GapChartCard.
 */
function GapChart({ shown, maxKm }: { shown: Shown[]; reference?: Shown; maxKm: number }) {
  const worm = raceWorm(shown);
  if (!worm) return null;
  const { lines, parSecPerKm } = worm;
  const values = [...lines.flatMap((l) => l.pts.map((p) => p[1])), 0];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(max - min, 10);
  return (
    <OverlayChart
      title="Time ahead / behind"
      subtitle={`Against an even ${fmtPace(Math.round(parSecPerKm))}/km (the average of these runs). Where the lines cross, one run overtook the other.`}
      maxKm={maxKm}
      yMin={min - span * 0.1}
      yMax={max + span * 0.1}
      lines={lines}
      baseline={0}
      readout={(km) =>
        lines.map((l) => {
          const v = nearest(l.pts, km);
          const sec = v == null ? null : Math.round(v);
          return { color: l.color, label: l.label, text: sec == null ? "–" : sec >= 0 ? `${fmtDur(sec)} ahead` : `${fmtDur(-sec)} behind` };
        })
      }
      yLabel={(v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${fmtDur(Math.round(v))}`}
    />
  );
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(600);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(200, Math.round(e.contentRect.width))));
    ro.observe(el);
    setW(Math.max(200, Math.round(el.getBoundingClientRect().width)));
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** One overlay chart over distance. Hover (or touch) to read every run's value at that point. */
function OverlayChart({
  title,
  subtitle,
  maxKm,
  yMin,
  yMax,
  invertY = false,
  lines,
  baseline,
  readout,
  yLabel,
  baselineColor = "#718096",
  note,
}: {
  title: string;
  subtitle: string;
  maxKm: number;
  yMin: number;
  yMax: number;
  invertY?: boolean;
  lines: Line[];
  baseline?: number;
  readout: (km: number) => { color: string; label: string; text: string }[];
  yLabel: (v: number) => string;
  baselineColor?: string;
  note?: string;
}) {
  const [wrap, width] = useWidth<HTMLDivElement>();
  const [scrub, setScrub] = useState<number | null>(null);
  const H = 200;
  const left = 52;
  const bottom = H - 20;
  const w = width - left;
  const range = yMax - yMin > 0 ? yMax - yMin : 1;
  const x = (km: number) => left + (km / maxKm) * w;
  const y = (v: number) => {
    const f = (v - yMin) / range;
    return invertY ? f * bottom : bottom - f * bottom;
  };
  const tick = niceStep(range / 3);
  const ticks: number[] = [];
  for (let v = Math.ceil(yMin / tick) * tick; v <= yMax + 1e-9; v += tick) ticks.push(v);
  const step = maxKm <= 6 ? 1 : maxKm <= 15 ? 2 : maxKm <= 30 ? 5 : 10;
  const xt: number[] = [];
  for (let k = 0; k <= maxKm + 1e-6; k += step) xt.push(k);
  const kmAt = (clientX: number, el: SVGSVGElement) => {
    const r = el.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - r.left - left) / w)) * maxKm;
  };
  const values = scrub != null ? readout(scrub) : null;

  return (
    <Panel className="panel-pad min-w-0">
      <div className="text-xs font-bold uppercase tracking-wide text-ink-3">{title}</div>
      <div className="mt-0.5 text-xs text-ink-3">{subtitle}</div>
      {note && <div className="mt-0.5 text-xs text-ink-2">{note}</div>}
      <div className="mt-2 flex h-6 flex-wrap items-center gap-x-3 text-xs">
        {values && scrub != null ? (
          <>
            <span className="num font-bold text-ink">{scrub.toFixed(1)} km</span>
            {values.map((v) => (
              <span key={v.label} className="num inline-flex items-center gap-1 text-ink-2">
                <span className="h-2 w-2 rounded-full" style={{ background: v.color }} />
                {v.text}
              </span>
            ))}
          </>
        ) : (
          lines.map((l) => (
            <span key={l.label} className="inline-flex items-center gap-1 text-ink-3">
              <span className="h-2 w-2 rounded-full" style={{ background: l.color }} />
              {l.label}
            </span>
          ))
        )}
      </div>
      <div ref={wrap} className="mt-2 w-full min-w-0 overflow-hidden">
        <svg
          width={width}
          height={H}
          className="block touch-pan-y select-none"
          onMouseMove={(e) => setScrub(kmAt(e.clientX, e.currentTarget))}
          onMouseLeave={() => setScrub(null)}
          onTouchStart={(e) => setScrub(kmAt(e.touches[0].clientX, e.currentTarget))}
          onTouchMove={(e) => setScrub(kmAt(e.touches[0].clientX, e.currentTarget))}
        >
          {ticks.map((v) => (
            <g key={v}>
              <line x1={left} x2={width} y1={y(v)} y2={y(v)} stroke="#1e293b" />
              <text x={0} y={Math.min(bottom - 4, Math.max(10, y(v) + 4))} fill="#718096" fontSize={10} className="num">
                {yLabel(v)}
              </text>
            </g>
          ))}
          {xt.map((k) => (
            <text key={k} x={Math.min(width - 8, Math.max(left, x(k)))} y={H - 4} fill="#718096" fontSize={10} textAnchor="middle">
              {Math.round(k)}
            </text>
          ))}
          {baseline != null && <line x1={left} x2={width} y1={y(baseline)} y2={y(baseline)} stroke={baselineColor} strokeWidth={1.5} strokeDasharray="8 6" />}
          {lines.map((l) => {
            let d = "";
            let prev = -1;
            for (const [km, v] of l.pts) {
              const px = x(km).toFixed(1);
              const py = y(Math.min(yMax, Math.max(yMin, v))).toFixed(1);
              // Break the line across gaps in the data (pauses, no HR).
              d += `${!d || km - prev > 0.6 ? "M" : "L"}${px},${py}`;
              prev = km;
            }
            return <path key={l.label} d={d} fill="none" stroke={l.color} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />;
          })}
          {scrub != null && (
            <g>
              <line x1={x(scrub)} x2={x(scrub)} y1={0} y2={bottom} stroke="#ffffff" strokeOpacity={0.6} strokeWidth={1.5} />
              {lines.map((l) => {
                const v = nearest(l.pts, scrub);
                return v == null ? null : <circle key={l.label} cx={x(scrub)} cy={y(Math.min(yMax, Math.max(yMin, v)))} r={4} fill={l.color} />;
              })}
            </g>
          )}
        </svg>
      </div>
    </Panel>
  );
}

/* ── Tables ─────────────────────────────────────────────────────────────── */

function MetricsTable({ shown }: { shown: Shown[] }) {
  const runs = shown.map((s) => s.run);
  const bestOf = (vals: (number | null | undefined)[], lowerIsBetter: boolean): number | null => {
    const present = vals.map((v, i) => ({ v, i })).filter((x): x is { v: number; i: number } => x.v != null);
    if (present.length < 2) return null;
    const pick = present.reduce((b, x) => ((lowerIsBetter ? x.v < b.v : x.v > b.v) ? x : b));
    return present.every((x) => x.v === pick.v) ? null : pick.i;
  };
  const rows: { label: string; values: string[]; best?: number | null }[] = [];
  rows.push({ label: "Time", values: runs.map((r) => fmtDur(r.durationSec)) });
  rows.push({ label: "Avg pace", values: runs.map((r) => `${fmtPace(r.avgPaceSec)}/km`), best: bestOf(runs.map((r) => r.avgPaceSec), true) });
  rows.push({ label: "1st half", values: runs.map((r) => fmtPace(r.factors.firstHalfPaceSec)), best: bestOf(runs.map((r) => r.factors.firstHalfPaceSec), true) });
  rows.push({ label: "2nd half", values: runs.map((r) => fmtPace(r.factors.secondHalfPaceSec)), best: bestOf(runs.map((r) => r.factors.secondHalfPaceSec), true) });
  if (runs.some((r) => r.avgHr != null)) {
    rows.push({ label: "Avg HR", values: runs.map((r) => (r.avgHr != null ? String(r.avgHr) : "–")) });
    rows.push({ label: "Metres / beat", values: runs.map((r) => (r.factors.metresPerBeat != null ? r.factors.metresPerBeat.toFixed(2) : "–")), best: bestOf(runs.map((r) => r.factors.metresPerBeat), false) });
    rows.push({ label: "HR drift", values: runs.map((r) => (r.factors.hrDriftPct != null ? `${r.factors.hrDriftPct.toFixed(1)}%` : "–")), best: bestOf(runs.map((r) => (r.factors.hrDriftPct != null ? Math.abs(r.factors.hrDriftPct) : null)), true) });
  }
  if (runs.some((r) => r.avgCadence != null)) rows.push({ label: "Cadence", values: runs.map((r) => (r.avgCadence != null ? `${r.avgCadence} spm` : "–")) });
  rows.push({ label: "Climb", values: runs.map((r) => (r.factors.climbM != null ? `${r.factors.climbM} m` : "–")) });
  if (runs.some((r) => r.factors.stoppedSec >= 20)) rows.push({ label: "Stopped", values: runs.map((r) => fmtDur(r.factors.stoppedSec)) });
  if (runs.some((r) => r.weather?.temperature != null)) rows.push({ label: "Temp", values: runs.map((r) => (r.weather?.temperature != null ? `${Math.round(r.weather.temperature)}°C` : "–")) });
  if (runs.some((r) => r.weather?.windSpeed != null)) rows.push({ label: "Wind", values: runs.map((r) => (r.weather?.windSpeed != null ? `${Math.round(r.weather.windSpeed)} km/h` : "–")) });
  if (runs.some((r) => r.training != null)) {
    rows.push({ label: "Prev 7 days", values: runs.map((r) => (r.training ? `${r.training.runs7d} runs · ${Math.round(r.training.km7d)} km` : "–")) });
    rows.push({ label: "Prev 28 days", values: runs.map((r) => (r.training ? `${r.training.runs28d} runs · ${Math.round(r.training.km28d)} km` : "–")) });
    rows.push({ label: "Rest before", values: runs.map((r) => { const d = r.training?.daysSinceLastRun; return d == null ? "–" : d < 1 ? "<1 day" : `${Math.round(d)} d`; }) });
  }
  if (runs.some((r) => r.wellness?.sleepHours != null)) rows.push({ label: "Sleep", values: runs.map((r) => (r.wellness?.sleepHours != null ? `${r.wellness.sleepHours.toFixed(1)} h` : "–")) });

  return (
    <Section title="Side by side">
      <table className="w-full text-sm">
        <thead>
          <tr>
            <th className="w-[30%]" />
            {shown.map((s) => (
              <th key={s.run.id} className="truncate pb-2 text-left text-xs font-bold" style={{ color: s.color }}>
                {s.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label} className="border-t border-line">
              <td className="py-2 text-xs text-ink-3">{r.label}</td>
              {r.values.map((v, i) => (
                <td key={i} className={`num py-2 ${r.best === i ? "font-bold text-brand-green" : "text-ink"}`}>
                  {v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  );
}

function SplitsTable({ shown }: { shown: Shown[] }) {
  const n = Math.max(...shown.map((s) => s.run.splits.length));
  const anyPart = shown.some((s) => s.run.splits.some((sp) => sp.distanceM < 950));
  return (
    <Section title="Km splits">
      <table className="w-full text-sm">
        <thead>
          <tr>
            <th className="w-[14%] pb-2 text-left text-xs font-normal text-ink-3">Km</th>
            {shown.map((s) => (
              <th key={s.run.id} className="truncate pb-2 text-left text-xs font-bold" style={{ color: s.color }}>
                {s.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: n }).map((_, i) => {
            const splits = shown.map((s) => s.run.splits[i] ?? null);
            const full = splits.filter((sp): sp is CompareSplit => sp != null && sp.distanceM >= 950);
            const fastest = full.length >= 2 ? Math.min(...full.map((sp) => sp.paceSec)) : null;
            const partial = splits.find((sp) => sp != null)?.distanceM != null && (splits.find((sp) => sp != null) as CompareSplit).distanceM < 950;
            return (
              <tr key={i} className="border-t border-line align-top">
                <td className="py-1.5 text-ink-3">{partial ? `${i + 1}*` : i + 1}</td>
                {splits.map((sp, j) => {
                  if (!sp) return <td key={j} className="py-1.5 text-ink-3">–</td>;
                  const isBest = fastest != null && sp.paceSec === fastest && sp.distanceM >= 950;
                  const extra = [sp.hr != null ? `${sp.hr} bpm` : null, sp.climbM != null && sp.climbM >= 3 ? `+${sp.climbM} m` : null].filter(Boolean).join(" · ");
                  return (
                    <td key={j} className="py-1.5">
                      <div className={`num ${isBest ? "font-bold text-brand-green" : "text-ink"}`}>{fmtPace(sp.paceSec)}</div>
                      {extra && <div className="num text-[10px] text-ink-3">{extra}</div>}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      {anyPart && <div className="mt-1 text-[10px] text-ink-3">* part km, shown as pace</div>}
    </Section>
  );
}
