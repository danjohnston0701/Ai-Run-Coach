/*
 * Run Summary cards from the apps' "Round 1 revised" design (Daniel, 2026-11-22): rep lab,
 * effort trace, pulse, the km split bars and the session breakdown. Ports of Android
 * `ui/components/SessionSummaryCards.kt` + `SessionPhaseChart.kt` (iOS `SessionSummaryCards.swift`
 * and `SessionBreakdownCard`); change them together.
 *
 * Bar rules, everywhere a pace is a bar (reps, recoveries, km splits, the session strip):
 *  - the bar's size is the pace itself, so SHORT = FAST and TALL (or long) = SLOW;
 *  - reps and km splits are blue, and red only when more than 10% slower than the rep target's
 *    slow end (else the average rep); km splits against the average full km;
 *  - recoveries are green, warm-up / cool-down and a part-km grey.
 */
import { useMemo, type ReactNode } from "react";
import type { KmSplit, RoutePoint, Run, SessionPhaseRecord } from "@/lib/types";
import { haversine } from "@/lib/series";
import { planWorkoutName } from "@/lib/format";

export const SLOWER_FRACTION = 0.1;
const isNoticeablySlower = (pace: number, ref: number) => ref > 0 && pace > ref * (1 + SLOWER_FRACTION);

export const SC = {
  onPace: "#00D4FF",
  slower: "#FF5A6E",
  slowerText: "#FFC2CA",
  recovery: "#34D399",
  easy: "#7A8699",
  hr: "#FF5A6E",
  orange: "#FF9F43",
  track: "#141D30",
} as const;

/** Session types whose pace varies by design: km-split consistency isn't a fair score for them. */
export const VARIABLE_PACE_TYPES = new Set(["intervals", "interval", "short_interval", "hill_repeats", "fartlek", "walk_run"]);

const NO_DATA_GAP_SEC = 30;

export function fmtSec(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function hasReps(phases: SessionPhaseRecord[] | null | undefined): phases is SessionPhaseRecord[] {
  return Array.isArray(phases) && phases.some((p) => p.kind === "work");
}

/** Pace in sec/km over the phase, or null when it's too short to mean anything. */
export function phasePace(p: SessionPhaseRecord): number | null {
  const secs = p.endSec - p.startSec;
  const metres = p.endM - p.startM;
  if (secs < 5 || metres < 20) return null;
  const pace = Math.trunc(secs / (metres / 1000));
  return pace >= 120 && pace <= 1800 ? pace : null;
}

/* ── Track ──────────────────────────────────────────────────────────────── */

type TP = { t: number; lat: number; lng: number; hr: number | null; cad: number | null; alt: number | null };

/**
 * Track points with seconds from the run start. Garmin tracks store the watch's own clock
 * (milliseconds since it booted, e.g. 429530011), not epoch ms: time then counts from the first
 * point, as it does when the track is hours away from the run's start. It used to count from 0,
 * so the effort trace started at the watch's boot time (Daniel's Garmin run, 2026-12-18).
 * Mirrors Android `trackStartMs` and iOS `SummaryPoint.from`.
 */
export function trackOf(run: Run): TP[] {
  const pts = (run.routePoints ?? []).filter((p): p is RoutePoint & { timestamp: number } => !!p && Number(p.timestamp) > 0 && isFinite(p.latitude) && isFinite(p.longitude));
  if (pts.length < 10) return [];
  const sorted = [...pts].sort((a, b) => a.timestamp - b.timestamp);
  const first = sorted[0].timestamp;
  const runStart = Number(run.startTime) || 0;
  const startMs = first < 1e11 || !runStart || Math.abs(first - runStart) > 6 * 3600_000 ? first : runStart;
  return sorted.map((p) => ({
    t: (p.timestamp - startMs) / 1000,
    lat: p.latitude,
    lng: p.longitude,
    hr: p.heartRate != null && p.heartRate >= 40 && p.heartRate <= 230 ? p.heartRate : null,
    cad: p.cadence != null && p.cadence >= 60 && p.cadence <= 240 ? p.cadence : null,
    alt: p.altitude != null && isFinite(p.altitude) ? p.altitude : null,
  }));
}

const metres = (a: TP, b: TP) => haversine({ latitude: a.lat, longitude: a.lng }, { latitude: b.lat, longitude: b.lng });

/** Longest stretch, in seconds, with no track point inside [t0, t1] (the edges count). */
function longestGapSec(track: TP[], t0: number, t1: number): number {
  if (track.length < 10) return 0;
  let last = t0;
  let gap = 0;
  for (const p of track) {
    if (p.t < t0) continue;
    if (p.t > t1) break;
    gap = Math.max(gap, p.t - last);
    last = p.t;
  }
  return Math.max(gap, t1 - last);
}

type PhaseView = { phase: SessionPhaseRecord; pace: number | null; noData: boolean; gapSec: number };

function phaseViews(phases: SessionPhaseRecord[], track: TP[]): PhaseView[] {
  return phases
    .filter((p) => p.endSec > p.startSec)
    .map((p) => {
      const gap = longestGapSec(track, p.startSec, p.endSec);
      const noData = gap > NO_DATA_GAP_SEC;
      return { phase: p, pace: noData ? null : phasePace(p), noData, gapSec: Math.round(gap) };
    });
}

const targetOf = (reps: { phase: SessionPhaseRecord }[]) =>
  reps.map((r) => r.phase.targetPaceMaxSec ?? r.phase.targetPaceMinSec).find((v): v is number => v != null) ?? null;

function repReference(reps: PhaseView[]): number {
  const t = targetOf(reps);
  if (t != null) return t;
  const paces = reps.map((r) => r.pace).filter((v): v is number => v != null);
  return paces.length ? paces.reduce((a, b) => a + b, 0) / paces.length : 0;
}

/* ── Consistency (reps strict, recoveries loose) ────────────────────────── */

type PhaseConsistency = { score: number; label: string; detail: string };

export function phaseConsistency(phases: SessionPhaseRecord[], kind: string): PhaseConsistency | null {
  const paces = phases.filter((p) => p.kind === kind).map(phasePace).filter((v): v is number => v != null);
  if (paces.length < 2) return null;
  const mean = paces.reduce((a, b) => a + b, 0) / paces.length;
  const cv = (Math.sqrt(paces.reduce((a, p) => a + (p - mean) ** 2, 0) / paces.length) / mean) * 100;
  const strict = kind === "work";
  const score = Math.round(Math.min(100, Math.max(0, 100 - cv * (strict ? 6 : 2.5))));
  const spread = Math.trunc(Math.max(...paces) - Math.min(...paces));
  const noun = strict ? "reps" : "recoveries";
  const label = score >= 85 ? "Very even" : score >= 70 ? "Even" : score >= 50 ? "Some variation" : "Uneven";
  let detail = `${paces.length} ${noun} within ${spread} s/km of each other.`;
  if (strict) {
    const first = paces[0];
    const last = paces[paces.length - 1];
    const trend = last < first - 3 ? "You got quicker through the set" : last > first + 3 ? "You slowed through the set" : "You held the pace through the set";
    detail = `${trend}: ${detail}`;
  }
  return { score, label, detail };
}

/* ── Shared bits ────────────────────────────────────────────────────────── */

function Eyebrow({ children }: { children: ReactNode }) {
  return <div className="text-[11px] font-semibold uppercase tracking-[0.15em] text-ink-3">{children}</div>;
}

function Title({ children }: { children: ReactNode }) {
  return <h3 className="text-lg font-bold text-ink">{children}</h3>;
}

function Legend({ color, label, dashed }: { color: string; label: string; dashed?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-ink-2">
      {dashed ? (
        <svg width="14" height="8" aria-hidden>
          <line x1="0" y1="4" x2="14" y2="4" stroke={color} strokeWidth="2" strokeDasharray="4 3" />
        </svg>
      ) : (
        <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: color }} />
      )}
      {label}
    </span>
  );
}

function Section({ eyebrow, title, children }: { eyebrow: string; title?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <Eyebrow>{eyebrow}</Eyebrow>
      {title && <Title>{title}</Title>}
      {children}
    </section>
  );
}

/* ── Rep lab ────────────────────────────────────────────────────────────── */

/**
 * One column per rep with its recovery beside it. Bar height = pace (taller = slower), against
 * the slowest pace on the chart. Reps blue, red when noticeably slower; recoveries green with
 * their pace under the rep; a rep with a recording gap is a dashed "no data" outline.
 */
export function RepLabCard({ run }: { run: Run }) {
  const track = useMemo(() => trackOf(run), [run]);
  const views = useMemo(() => (hasReps(run.sessionPhases) ? phaseViews(run.sessionPhases, track) : []), [run, track]);
  const reps = views.filter((v) => v.phase.kind === "work");
  if (!reps.length) return null;
  const recs = views.filter((v) => v.phase.kind === "recovery");
  const recoveryFor = (i: number, rep: PhaseView) => recs.find((r) => rep.phase.rep != null && r.phase.rep === rep.phase.rep) ?? recs[i] ?? null;
  const ref = repReference(reps);
  const target = targetOf(reps);
  const all = [...reps, ...recs].map((v) => v.pace).filter((v): v is number => v != null);
  if (target != null) all.push(target);
  if (!all.length) return null;
  const scale = Math.max(...all) * 1.06;
  const usable = reps.filter((r) => r.pace != null);
  const onPace = usable.filter((r) => !isNoticeablySlower(r.pace!, ref)).length;
  const best = usable.reduce<PhaseView | null>((b, r) => (b == null || r.pace! < b.pace! ? r : b), null);
  const headline =
    usable.length === 0
      ? "Your reps"
      : onPace === usable.length
        ? "Every rep on pace"
        : onPace === 0
          ? `Every rep slower than ${target != null ? "target" : "your average"}`
          : `${onPace} of ${usable.length} reps on pace · best ${fmtSec(best!.pace!)}/km`;
  const plotH = 170;
  const trusted = views.filter((v) => !v.noData).map((v) => v.phase);
  const repC = phaseConsistency(trusted, "work");
  const recC = phaseConsistency(trusted, "recovery");
  const gap = reps.find((r) => r.noData);

  return (
    <Section eyebrow="Rep lab · shorter bar = faster" title={headline}>
      <div className="panel panel-pad">
        <div className="relative" style={{ height: plotH + 22 }}>
          {target != null && (
            <div className="absolute inset-x-0 border-t-[1.5px] border-dashed border-white/60" style={{ bottom: (target / scale) * plotH }} />
          )}
          <div className="absolute inset-0 flex items-end">
            {reps.map((rep, i) => {
              const rc = recoveryFor(i, rep);
              return (
                <div key={i} className="flex h-full flex-1 items-end justify-center gap-[3px]">
                  <PaceBar v={rep} scale={scale} plotH={plotH} width={22} color={!rep.noData && rep.pace != null && isNoticeablySlower(rep.pace, ref) ? SC.slower : SC.onPace} label />
                  {rc && <PaceBar v={rc} scale={scale} plotH={plotH} width={11} color={SC.recovery} />}
                </div>
              );
            })}
          </div>
        </div>
        <div className="mt-3 flex">
          {reps.map((rep, i) => {
            const rc = recoveryFor(i, rep);
            return (
              <div key={i} className="flex-1 text-center">
                <div className="text-[11px] text-ink-2">Rep {rep.phase.rep ?? i + 1}</div>
                <div className="num text-[11px] font-semibold" style={{ color: SC.recovery }}>
                  {rc == null ? "" : rc.pace == null ? "–" : fmtSec(rc.pace)}
                </div>
              </div>
            );
          })}
        </div>
        <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1.5">
          <Legend color={SC.onPace} label="On pace" />
          <Legend color={SC.slower} label="10%+ slower" />
          <Legend color={SC.recovery} label="Recovery" />
          {target != null && <Legend color="#fff" label="Target" dashed />}
        </div>
      </div>
      {(repC || recC) && (
        <div className="grid grid-cols-2 gap-3">
          {repC && <GaugeTile title="Rep consistency" c={repC} />}
          {recC && <GaugeTile title="Recovery consistency" c={recC} />}
        </div>
      )}
      {gap && (
        <div className="rounded-2xl border p-4" style={{ borderColor: `${SC.orange}4d`, background: `${SC.orange}12` }}>
          <div className="text-[11px] uppercase tracking-[0.15em]" style={{ color: SC.orange }}>
            Why {gap.phase.label} has no bar
          </div>
          <p className="mt-1.5 text-sm text-ink">
            Your watch stopped sending for {gap.gapSec} seconds during {gap.phase.label.toLowerCase()}, so its pace can’t be trusted and is left out.
          </p>
        </div>
      )}
    </Section>
  );
}

function PaceBar({ v, scale, plotH, width, color, label }: { v: PhaseView; scale: number; plotH: number; width: number; color: string; label?: boolean }) {
  if (v.pace == null) {
    return (
      <div className="grid place-items-center rounded-md border border-dashed border-line-strong text-center text-[9px] leading-[11px] text-ink-3" style={{ width, height: plotH * 0.55 }}>
        {label ? (
          <span>
            no
            <br />
            data
          </span>
        ) : null}
      </div>
    );
  }
  const h = plotH * Math.min(1, Math.max(0.05, v.pace / scale));
  return (
    <div className="flex flex-col items-center">
      {label && (
        <div className="num mb-[3px] text-xs font-bold" style={{ color: color === SC.slower ? SC.slowerText : "#fff" }}>
          {fmtSec(v.pace)}
        </div>
      )}
      <div style={{ width, height: h, borderRadius: "7px 7px 3px 3px", background: `linear-gradient(to bottom, ${color}, ${color}2e)` }} title={`${v.phase.label}: ${fmtSec(v.pace)}/km`} />
    </div>
  );
}

function GaugeTile({ title, c }: { title: string; c: PhaseConsistency }) {
  const color = c.score >= 70 ? SC.recovery : c.score >= 50 ? "#FFC107" : SC.orange;
  const r = 40;
  const len = Math.PI * r;
  return (
    <div className="panel flex flex-col items-center gap-1.5 p-4 text-center">
      <div className="relative h-[50px] w-[88px]">
        <svg viewBox="0 0 88 50" className="absolute inset-0 h-full w-full" aria-hidden>
          <path d="M 4 46 A 40 40 0 0 1 84 46" fill="none" stroke={SC.track} strokeWidth="8" strokeLinecap="round" />
          <path d="M 4 46 A 40 40 0 0 1 84 46" fill="none" stroke={color} strokeWidth="8" strokeLinecap="round" strokeDasharray={`${(len * c.score) / 100} ${len}`} />
        </svg>
        <div className="num absolute inset-x-0 bottom-0 text-xl font-bold text-ink">{c.score}</div>
      </div>
      <div className="text-[13px] font-semibold text-ink">{title}</div>
      <div className="text-[11px] leading-[15px] text-ink-2">
        {c.label}: {c.detail}
      </div>
    </div>
  );
}

/* ── Effort trace ───────────────────────────────────────────────────────── */

type TracePoint = { t: number; pace: number | null; hr: number | null };

function buildTrace(track: TP[]): TracePoint[] {
  if (track.length < 10) return [];
  const cum = [0];
  for (let i = 1; i < track.length; i++) cum.push(cum[i - 1] + metres(track[i - 1], track[i]));
  const out: TracePoint[] = [];
  let lo = 0;
  let hi = 0;
  for (let i = 0; i < track.length; i++) {
    const t = track[i].t;
    while (track[lo].t < t - 15) lo++;
    while (hi < track.length - 1 && track[hi + 1].t <= t + 15) hi++;
    const dt = track[hi].t - track[lo].t;
    const dd = cum[hi] - cum[lo];
    // No pace across a recording gap: the line breaks there instead of inventing one.
    let gap = false;
    for (let k = lo; k < hi; k++) if (track[k + 1].t - track[k].t > 20) gap = true;
    const pace = !gap && dt >= 10 && dd > 5 ? dt / (dd / 1000) : null;
    out.push({ t, pace: pace != null && pace >= 120 && pace <= 1500 ? pace : null, hr: track[i].hr });
  }
  return out;
}

/** Pace and heart rate over the session, reps shaded. Every run; hides itself without GPS. */
export function EffortTraceCard({ run }: { run: Run }) {
  const track = useMemo(() => trackOf(run), [run]);
  const trace = useMemo(() => buildTrace(track), [track]);
  if (trace.filter((p) => p.pace != null).length < 10) return null;
  const end = Math.max(1, trace[trace.length - 1].t);
  const paces = trace.map((p) => p.pace).filter((v): v is number => v != null).sort((a, b) => a - b);
  const fast = paces[Math.trunc(paces.length * 0.03)];
  const slow = Math.max(paces[Math.min(paces.length - 1, Math.trunc(paces.length * 0.97))], fast + 60);
  const hrs = trace.map((p) => p.hr).filter((v): v is number => v != null);
  const hrLo = Math.min(hrs.length ? Math.min(...hrs) : 100, 110) - 5;
  const hrHi = (hrs.length ? Math.max(...hrs) : 180) + 5;
  const reps = (run.sessionPhases ?? []).filter((p) => p.kind === "work");
  const W = 1000;
  const H = 150;
  const x = (t: number) => (t / end) * W;

  const pacePath: string[] = [];
  let open = false;
  for (const p of trace) {
    if (p.pace == null) {
      open = false;
      continue;
    }
    const y = ((Math.min(slow, Math.max(fast, p.pace)) - fast) / (slow - fast)) * H;
    pacePath.push(`${open ? "L" : "M"}${x(p.t).toFixed(1)},${y.toFixed(1)}`);
    open = true;
  }
  const hrPath: string[] = [];
  if (hrs.length > 10) {
    open = false;
    for (const p of trace) {
      if (p.hr == null) continue;
      const y = H - ((p.hr - hrLo) / (hrHi - hrLo)) * H;
      hrPath.push(`${open ? "L" : "M"}${x(p.t).toFixed(1)},${y.toFixed(1)}`);
      open = true;
    }
  }
  const gaps: [number, number][] = [];
  for (let i = 1; i < track.length; i++) if (track[i].t - track[i - 1].t > NO_DATA_GAP_SEC) gaps.push([track[i - 1].t, track[i].t]);

  return (
    <Section eyebrow="Effort trace">
      <div className="panel panel-pad">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-[150px] w-full" aria-label="Pace and heart rate over the session">
          {reps.map((r, i) => (
            <rect key={i} x={x(r.startSec)} y={0} width={Math.max(0, x(r.endSec) - x(r.startSec))} height={H} fill={SC.onPace} fillOpacity={0.08} />
          ))}
          {gaps.map(([a, b], i) => (
            <rect key={`g${i}`} x={x(a)} y={0} width={x(b) - x(a)} height={H} fill="#718096" fillOpacity={0.25} />
          ))}
          <path d={pacePath.join("")} fill="none" stroke={SC.onPace} strokeWidth={1.6} vectorEffect="non-scaling-stroke" />
          {hrPath.length > 0 && <path d={hrPath.join("")} fill="none" stroke={SC.hr} strokeOpacity={0.85} strokeWidth={1.4} vectorEffect="non-scaling-stroke" />}
        </svg>
        <div className="num mt-2 flex justify-between text-[10px] text-ink-3">
          <span>{fmtSec(0)}</span>
          <span>{fmtSec(end / 2)}</span>
          <span>{fmtSec(end)}</span>
        </div>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5">
          <Legend color={SC.onPace} label="Pace (higher = faster)" />
          {hrs.length > 10 && <Legend color={SC.hr} label="Heart rate" />}
          {reps.length > 0 && <Legend color={`${SC.onPace}4d`} label="Reps" />}
        </div>
      </div>
    </Section>
  );
}

/* ── Pulse ──────────────────────────────────────────────────────────────── */

/** Time in 160+ / 140–159 / 120–139 / under 120 bpm. Hides itself under a minute of HR. */
export function PulseCard({ run }: { run: Run }) {
  const track = useMemo(() => trackOf(run), [run]);
  const bands = useMemo(() => {
    const secs = [0, 0, 0, 0];
    for (let i = 1; i < track.length; i++) {
      const hr = track[i - 1].hr;
      if (hr == null) continue;
      const dt = Math.min(10, Math.max(0, track[i].t - track[i - 1].t));
      secs[hr >= 160 ? 0 : hr >= 140 ? 1 : hr >= 120 ? 2 : 3] += dt;
    }
    return secs;
  }, [track]);
  const total = bands.reduce((a, b) => a + b, 0);
  if (total < 60) return null;
  const labels = ["160+ bpm", "140–159 bpm", "120–139 bpm", "Under 120"];
  const colors = [SC.slower, SC.orange, SC.onPace, SC.easy];
  const biggest = Math.max(1, ...bands);
  const avgHr = Number(run.heartRate) > 0 ? Number(run.heartRate) : null;
  const trackHrs = track.map((p) => p.hr).filter((v): v is number => v != null);
  const maxHr = trackHrs.length ? Math.max(...trackHrs) : null;
  return (
    <Section eyebrow="Pulse" title={bands[0] >= 60 ? `${fmtSec(bands[0])} above 160 bpm` : "Time in each heart-rate range"}>
      <div className="panel panel-pad space-y-3.5">
        {avgHr && (
          <div className="flex items-end gap-2.5">
            <span className="num text-4xl font-bold text-ink">{avgHr}</span>
            <span className="pb-1.5 text-[13px] text-ink-2">avg bpm{maxHr ? ` · max ${maxHr}` : ""}</span>
          </div>
        )}
        {bands.map((s, i) => (
          <div key={i} className="space-y-1.5">
            <div className="flex justify-between text-[13px]">
              <span className="text-ink-2">{labels[i]}</span>
              <span className="num font-semibold text-ink">
                {fmtSec(s)} · {Math.round((s / total) * 100)}%
              </span>
            </div>
            <div className="h-2.5 overflow-hidden rounded-full" style={{ background: SC.track }}>
              <div className="h-full rounded-full" style={{ width: `${Math.max(2, (s / biggest) * 100)}%`, background: colors[i] }} />
            </div>
          </div>
        ))}
      </div>
    </Section>
  );
}

/* ── Km split bars ──────────────────────────────────────────────────────── */

type KmExtras = { hr: number | null; cad: number | null; climb: number | null };

/** Average HR and cadence and the climb in each whole km of the track, by distance along it. */
function kmExtras(track: TP[]): KmExtras[] {
  if (track.length < 10) return [];
  const out: KmExtras[] = [];
  let cum = 0;
  let km = 0;
  let hr: number[] = [];
  let cad: number[] = [];
  let climb = 0;
  let lastAlt: number | null = null;
  let smooth: number | null = null;
  const mean = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
  const flush = () => {
    out.push({ hr: mean(hr), cad: mean(cad), climb: lastAlt != null ? Math.round(climb) : null });
    hr = [];
    cad = [];
    climb = 0;
  };
  for (let i = 0; i < track.length; i++) {
    const p = track[i];
    if (i > 0) cum += metres(track[i - 1], p);
    while (cum >= (km + 1) * 1000) {
      flush();
      km++;
    }
    if (p.hr != null) hr.push(p.hr);
    if (p.cad != null) cad.push(p.cad);
    if (p.alt != null) {
      smooth = smooth == null ? p.alt : smooth * 0.8 + p.alt * 0.2;
      if (lastAlt != null && smooth > lastAlt) climb += smooth - lastAlt;
      lastAlt = smooth;
    }
  }
  flush();
  return out;
}

function splitPace(p: string): number {
  const m = /^\s*(\d+)\s*:\s*(\d+)/.exec(String(p ?? "").split("/")[0]);
  if (!m) return 0;
  const v = Number(m[1]) * 60 + Number(m[2]);
  return v >= 60 && v <= 3600 ? v : 0;
}

/** Bar length = pace (longer = slower), with HR / cadence / climb chips per km. */
export function KmSplitBarsCard({ run, distanceKm }: { run: Run; distanceKm: number }) {
  const splits: KmSplit[] = run.kmSplits ?? [];
  const track = useMemo(() => trackOf(run), [run]);
  const extras = useMemo(() => kmExtras(track), [track]);
  const paces = splits.map((s) => splitPace(s.pace));
  if (paces.filter((p) => p > 0).length < 2) return null;
  const wholeKm = Math.floor(distanceKm + 0.03);
  // A last split past the whole kilometres is a part-km: grey, and not part of the average.
  const isPart = (i: number) => i === splits.length - 1 && splits.length > wholeKm;
  const full = paces.filter((p, i) => p > 0 && !isPart(i));
  const pool = full.length ? full : paces.filter((p) => p > 0);
  const avg = pool.reduce((a, b) => a + b, 0) / pool.length;
  const fastest = full.length ? Math.min(...full) : null;
  const longest = Math.max(1, ...paces);
  const fastestIdx = fastest != null ? paces.findIndex((p, i) => p === fastest && !isPart(i)) : -1;

  return (
    <Section eyebrow="Km splits · shorter bar = faster" title={fastestIdx >= 0 ? `Km ${fastestIdx + 1} was your fastest at ${fmtSec(fastest!)}/km` : undefined}>
      <div className="panel panel-pad space-y-4">
        {splits.map((_, i) => {
          const pace = paces[i];
          const part = isPart(i);
          const slower = !part && pace > 0 && isNoticeablySlower(pace, avg);
          const color = part ? SC.easy : slower ? SC.slower : SC.onPace;
          const label = part ? `Last ${(distanceKm - wholeKm).toFixed(2)} km` : `Km ${i + 1}`;
          const e = extras[i];
          const chips = e ? [e.hr != null ? `${e.hr} bpm` : null, e.cad != null ? `${e.cad} spm` : null, e.climb != null ? (e.climb >= 2 ? `+${e.climb} m` : "flat") : null].filter(Boolean) : [];
          return (
            <div key={i} className="space-y-[7px]">
              <div className="flex items-end justify-between">
                <span className={`text-[13px] ${i === fastestIdx ? "font-semibold" : ""}`} style={{ color: i === fastestIdx ? SC.onPace : undefined }}>
                  <span className={i === fastestIdx ? "" : "text-ink-2"}>
                    {label}
                    {i === fastestIdx ? " · fastest" : ""}
                  </span>
                </span>
                <span className="num text-lg font-bold" style={{ color: part ? "#a0aec0" : slower ? SC.slowerText : "#fff" }}>
                  {pace > 0 ? fmtSec(pace) : "–"}
                </span>
              </div>
              <div className="h-3 overflow-hidden rounded-md" style={{ background: SC.track }}>
                {pace > 0 && (
                  <div className="h-full rounded-md" style={{ width: `${Math.min(100, Math.max(4, (pace / longest) * 100))}%`, background: `linear-gradient(to right, ${color}40, ${color})` }} />
                )}
              </div>
              {chips.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {chips.map((c) => (
                    <span key={c as string} className="num rounded-full px-2 py-[3px] text-[11px] text-ink-2" style={{ background: SC.track }}>
                      {c}
                    </span>
                  ))}
                </div>
              )}
            </div>
          );
        })}
        <div className="flex flex-wrap gap-x-4 gap-y-1.5 pt-1">
          <Legend color={SC.onPace} label="On pace" />
          <Legend color={SC.slower} label="10%+ slower than average" />
        </div>
      </div>
    </Section>
  );
}

/* ── Session breakdown (phased sessions) ────────────────────────────────── */

function repDetail(r: SessionPhaseRecord) {
  const secs = r.endSec - r.startSec;
  const m = r.endM - r.startM;
  const time = secs >= 60 ? fmtSec(secs) : `${secs} s`;
  const dist = m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${m} m`;
  return `${dist} in ${time}`;
}

function targetVerdict(pace: number, tMin: number | null, tMax: number | null): [string, boolean] | null {
  if (tMin == null || tMax == null) return null;
  if (pace < tMin) return [`${tMin - pace} s fast`, true];
  if (pace > tMax) return [`${pace - tMax} s slow`, false];
  return ["On target", true];
}

/**
 * One bar per phase, its width the phase's share of the session and its height its pace
 * (slower = taller); the rep target as a dashed line; then a row per rep.
 */
export function SessionBreakdownCard({ run }: { run: Run }) {
  const phases = run.sessionPhases;
  if (!hasReps(phases)) return null;
  const usable = phases.filter((p) => p.endSec > p.startSec);
  const reps = usable.filter((p) => p.kind === "work");
  const repPaces = reps.map((r) => [r, phasePace(r)] as const).filter((x): x is readonly [SessionPhaseRecord, number] => x[1] != null);
  const tMin = reps.map((r) => r.targetPaceMinSec).find((v): v is number => v != null) ?? null;
  const tMax = reps.map((r) => r.targetPaceMaxSec).find((v): v is number => v != null) ?? tMin;
  const paces = usable.map(phasePace).filter((v): v is number => v != null);
  const title = planWorkoutName(run.workoutType) ?? "Session breakdown";
  const avgRep = repPaces.length ? repPaces.reduce((a, [, p]) => a + p, 0) / repPaces.length : 0;
  const ref = tMax ?? avgRep;

  let bars: ReactNode = null;
  if (paces.length) {
    const W = 1000;
    const H = 120;
    const totalSec = Math.max(1, usable.reduce((a, p) => a + (p.endSec - p.startSec), 0));
    const targets = [tMin, tMax].filter((v): v is number => v != null);
    const scale = Math.max(...paces, ...targets) * 1.06;
    const yFor = (pace: number) => H * Math.min(0.95, Math.max(0, 1 - pace / scale));
    let x = 0;
    bars = (
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-[120px] w-full" aria-label="Session phases">
        {usable.map((p, i) => {
          const w = (W * (p.endSec - p.startSec)) / totalSec;
          const pace = phasePace(p);
          const x0 = x;
          x += w;
          if (pace == null) return null;
          const top = yFor(pace);
          const color = p.kind === "work" ? (isNoticeablySlower(pace, ref) ? SC.slower : SC.onPace) : p.kind === "recovery" ? SC.recovery : SC.easy;
          return (
            <rect key={i} x={x0 + 2} y={top} width={Math.max(1, w - 4)} height={H - top} rx={3} fill={color}>
              <title>{`${p.label}: ${fmtSec(pace)}/km`}</title>
            </rect>
          );
        })}
        {Array.from(new Set(targets)).map((t) => (
          <line key={t} x1={0} x2={W} y1={yFor(t)} y2={yFor(t)} stroke="#fff" strokeOpacity={0.7} strokeWidth={1.5} strokeDasharray="8 6" vectorEffect="non-scaling-stroke" />
        ))}
      </svg>
    );
  }

  const best = repPaces.reduce<readonly [SessionPhaseRecord, number] | null>((b, r) => (b == null || r[1] < b[1] ? r : b), null);
  return (
    <section className="space-y-3">
      <Title>{title}</Title>
      <div className="panel panel-pad">
        {repPaces.length > 0 && best && (
          <div className="mb-4 grid grid-cols-3 gap-3">
            <MiniStat label="Avg rep" value={`${fmtSec(avgRep)}/km`} />
            <MiniStat label="Fastest" value={`${best[0].label} · ${fmtSec(best[1])}`} />
            <MiniStat label="Spread" value={`${Math.max(...repPaces.map((r) => r[1])) - Math.min(...repPaces.map((r) => r[1]))} s/km`} />
          </div>
        )}
        {bars}
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1.5">
          <Legend color={SC.onPace} label="Reps" />
          <Legend color={SC.slower} label="10%+ slower" />
          <Legend color={SC.recovery} label="Recovery" />
          <Legend color={SC.easy} label="Warm-up / cool-down" />
          {tMin != null && <Legend color="#fff" label="Target" dashed />}
        </div>
        {repPaces.length > 0 && (
          <div className="mt-3 divide-y divide-line">
            {repPaces.map(([r, pace], i) => {
              const verdict = targetVerdict(pace, tMin, tMax);
              return (
                <div key={i} className="flex items-center justify-between gap-3 py-2.5">
                  <span className="w-20 text-sm text-ink">{r.label}</span>
                  <span className="flex-1 text-[13px] text-ink-2">{repDetail(r)}</span>
                  <div className="text-right">
                    <div className="num font-bold" style={{ color: isNoticeablySlower(pace, ref) ? SC.slower : SC.onPace }}>
                      {fmtSec(pace)}/km
                    </div>
                    {verdict && (
                      <div className="text-[11px]" style={{ color: verdict[1] ? "#4CAF50" : "#a0aec0" }}>
                        {verdict[0]}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-[11px] text-ink-2">{label}</div>
      <div className="num text-sm font-bold text-ink">{value}</div>
    </div>
  );
}
