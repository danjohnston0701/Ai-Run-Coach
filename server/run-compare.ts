/**
 * Run Compare — line up 2–3 of a runner's sessions by distance and work out WHY one was
 * faster than another (Daniel, 2026-12-13: "between 2 weeks I was 2 minutes faster and on all
 * apps it's just data and impossible to work out why — that is why I started this app").
 *
 * Pure computation, no DB/AI: routes-run-compare.ts loads the runs + context and calls the AI.
 *
 * Everything is measured against DISTANCE, not time, so the overlays line up point for point:
 *   - series[]: every `stepM` metres, the pace over the trailing 200 m, HR, cadence, altitude
 *     and the elapsed clock at that point.
 *   - gap[]: seconds ahead (+) / behind (−) the reference run at each distance — the line that
 *     shows exactly where the time was won or lost.
 *   - splits[]: per-km time, HR, cadence and climb from the same track.
 *   - factors: pacing (first/second half, km variability), heart-rate efficiency and drift,
 *     cadence, climbing, weather, and the training in the weeks before each run.
 *
 * Android `RunCompareScreen.kt` and iOS `RunCompareScreen.swift` render this; change all three
 * together.
 */

export interface ComparePoint {
  d: number;          // metres from the start
  t: number;          // elapsed seconds at this distance
  pace: number | null; // sec/km over the trailing 200 m (null while stopped / implausible)
  hr: number | null;
  cad: number | null;
  alt: number | null;
}

export interface CompareSplit {
  km: number;               // 1-based; last may be partial
  distanceM: number;
  timeSec: number;
  paceSec: number;          // sec/km
  hr: number | null;
  cadence: number | null;
  climbM: number | null;
  descentM: number | null;
}

export interface TrainingBefore {
  runs7d: number; km7d: number;
  runs28d: number; km28d: number;
  avgWeeklyKm42d: number;
  longestKm28d: number;
  daysSinceLastRun: number | null;
  hardSessions7d: number;
}

export interface RunFactors {
  firstHalfPaceSec: number | null;
  secondHalfPaceSec: number | null;
  splitRatio: number | null;          // second half / first half pace; < 1 = negative split
  kmPaceVariabilityPct: number | null; // coefficient of variation of full-km paces
  metresPerBeat: number | null;        // speed (m/min) ÷ avg HR — higher = fitter at that effort
  hrDriftPct: number | null;           // pace:HR decoupling second half vs first (>5% = fading)
  firstHalfHr: number | null;
  secondHalfHr: number | null;
  stoppedSec: number;                  // time spent stopped / near-stopped
  climbM: number | null;
  descentM: number | null;
}

export interface CompareRun {
  id: string;
  name: string;
  date: string | null;        // ISO
  localDate: string | null;   // run_date as stored (user's timezone)
  localTime: string | null;
  workoutType: string | null;
  recordingSource: string | null;
  knownRouteId: string | null;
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
  factors: RunFactors;
  training: TrainingBefore | null;
  wellness: { sleepHours: number | null; sleepScore: number | null; stress: number | null; bodyBattery: number | null; hrv: number | null } | null;
  series: ComparePoint[];
  splits: CompareSplit[];
  gap: Array<{ d: number; sec: number }>; // vs the reference run (empty for the reference itself)
  roles: Array<"latest" | "fastest" | "slowest" | "earliest">;
}

// ── parsing helpers ─────────────────────────────────────────────────────────────

export function parseSeries(v: any): any[] | null {
  if (Array.isArray(v)) return v;
  if (typeof v === "string") {
    try {
      const parsed = JSON.parse(v);
      return Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

const num = (v: any): number | null => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};

export function kmOf(distance: any): number {
  const d = Number(distance) || 0;
  return d > 200 ? d / 1000 : d;
}
export function secOf(duration: any): number {
  const d = Number(duration) || 0;
  return d > 86400 ? Math.round(d / 1000) : d;
}

/** "5:23" / "5:23 /km" / seconds → sec/km. */
export function paceToSec(p: any): number | null {
  if (p == null) return null;
  if (typeof p === "number") return p > 0 ? p : null;
  const m = String(p).match(/(\d+):(\d{1,2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** Any of: epoch ms number, ISO string, or elapsed seconds (companion uploads). */
function tsSeconds(ts: any): { sec: number; absolute: boolean } | null {
  if (typeof ts === "number" && Number.isFinite(ts)) {
    return ts > 1e11 ? { sec: ts / 1000, absolute: true } : { sec: ts, absolute: false };
  }
  if (typeof ts === "string" && ts.length > 0) {
    if (/^\d+(\.\d+)?$/.test(ts)) return tsSeconds(Number(ts));
    const ms = Date.parse(ts);
    return Number.isFinite(ms) ? { sec: ms / 1000, absolute: true } : null;
  }
  return null;
}

function haversineM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (x: number) => (x * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

interface RawPt { t: number; d: number; hr: number | null; cad: number | null; alt: number | null }

/** Elapsed-seconds HR/cadence lookup from a {time|timestamp, value} series. */
function timeSeries(v: any, t0Abs: number | null, relScale = 1): Array<{ t: number; v: number }> {
  const arr = parseSeries(v);
  if (!arr) return [];
  const out: Array<{ t: number; v: number }> = [];
  for (const s of arr) {
    if (typeof s === "number") continue; // bare values have no time — unusable for alignment
    const ts = tsSeconds(s?.time ?? s?.timestamp ?? s?.t ?? s?.elapsed);
    const val = num(s?.value ?? s?.hr ?? s?.bpm ?? s?.v);
    if (!ts || val == null || val <= 0) continue;
    const t = ts.absolute ? (t0Abs != null ? ts.sec - t0Abs : null) : ts.sec * relScale;
    if (t == null || t < 0) continue;
    out.push({ t, v: val });
  }
  return out.sort((a, b) => a.t - b.t);
}

function lookup(series: Array<{ t: number; v: number }>, t: number): number | null {
  if (series.length === 0) return null;
  let lo = 0, hi = series.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (series[mid].t < t) lo = mid + 1; else hi = mid;
  }
  const best = series[lo];
  const prev = lo > 0 ? series[lo - 1] : null;
  const pick = prev && Math.abs(prev.t - t) < Math.abs(best.t - t) ? prev : best;
  return Math.abs(pick.t - t) <= 30 ? pick.v : null;
}

/** The run's track as (elapsed s, cumulative m, hr, cadence, altitude), monotonic in both. */
export function buildTrack(run: any): RawPt[] | null {
  const raw = parseSeries(run.gpsTrack);
  if (!raw || raw.length < 10) return null;
  const first = tsSeconds(raw[0]?.timestamp ?? raw[0]?.time);
  if (!first) return null;
  const t0 = first.sec;
  const t0Abs = first.absolute ? t0 : null;
  const hasCum = raw.every(p => typeof p?.distanceMeters === "number");

  // Relative timestamps are elapsed seconds on some uploads and elapsed MILLISECONDS on
  // others (watch companion runs). Decide by the saved duration: a track ending ~1000×
  // past it is in ms.
  let relScale = 1;
  if (!first.absolute) {
    const lastRel = tsSeconds(raw[raw.length - 1]?.timestamp ?? raw[raw.length - 1]?.time);
    const dur = secOf(run.duration);
    if (lastRel && !lastRel.absolute && dur > 0 && (lastRel.sec - t0) > dur * 50) relScale = 0.001;
  }
  const hrSeries = timeSeries(run.heartRateData, t0Abs, relScale);
  const cadSeries = timeSeries(run.cadenceData, t0Abs, relScale);

  const pts: RawPt[] = [];
  let d = 0;
  let prevLat: number | null = null, prevLng: number | null = null;
  let prevT = -Infinity;
  for (const p of raw) {
    const lat = num(p?.lat ?? p?.latitude), lng = num(p?.lng ?? p?.longitude ?? p?.lon);
    const ts = tsSeconds(p?.timestamp ?? p?.time);
    if (lat == null || lng == null || !ts) continue;
    const t = ts.absolute ? ts.sec - t0 : (ts.sec - t0) * relScale;
    if (t < prevT) continue;
    if (hasCum) {
      d = Math.max(d, p.distanceMeters);
    } else if (prevLat != null && prevLng != null) {
      const step = haversineM(prevLat, prevLng, lat, lng);
      // Drop GPS teleports (> 12 m/s between fixes).
      const dt = Math.max(t - prevT, 1);
      if (step / dt <= 12) d += step;
    }
    prevLat = lat; prevLng = lng; prevT = t;
    const hrIn = num(p?.heartRate ?? p?.hr);
    const cadIn = num(p?.cadence);
    const alt = num(p?.altitude ?? p?.alt ?? p?.elevation);
    pts.push({
      t, d,
      hr: hrIn && hrIn > 30 && hrIn < 240 ? hrIn : lookup(hrSeries, t),
      cad: cadIn && cadIn > 0 ? cadIn : lookup(cadSeries, t),
      alt: alt != null && alt > -500 && alt < 9000 ? alt : null,
    });
  }
  if (pts.length < 10 || pts[pts.length - 1].d < 300) return null;

  // Scale to the saved distance so overlays end where the runs' headline numbers do
  // (the server snaps/rounds runs.distance; phone tracks also differ by a few metres).
  const savedM = kmOf(run.distance) * 1000;
  const trackM = pts[pts.length - 1].d;
  if (savedM > 0 && Math.abs(savedM - trackM) / savedM < 0.15) {
    const k = savedM / trackM;
    for (const p of pts) p.d *= k;
  }
  // Same for time: the gap line should end on the headline time difference.
  const savedS = secOf(run.duration);
  const trackS = pts[pts.length - 1].t;
  if (savedS > 0 && trackS > 0 && Math.abs(savedS - trackS) / savedS < 0.1) {
    const k = savedS / trackS;
    for (const p of pts) p.t *= k;
  }
  return pts;
}

/** Elapsed time at distance `d` (linear between fixes). */
function timeAt(pts: RawPt[], d: number): number | null {
  if (d <= 0) return 0;
  if (d > pts[pts.length - 1].d) return null;
  let lo = 0, hi = pts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (pts[mid].d < d) lo = mid + 1; else hi = mid;
  }
  const b = pts[lo], a = pts[Math.max(0, lo - 1)];
  if (b.d === a.d) return b.t;
  return a.t + ((d - a.d) / (b.d - a.d)) * (b.t - a.t);
}

function avg(xs: Array<number | null>): number | null {
  const v = xs.filter((x): x is number => x != null);
  return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
}

function windowValues(pts: RawPt[], fromD: number, toD: number, key: "hr" | "cad"): Array<number | null> {
  const out: Array<number | null> = [];
  for (const p of pts) if (p.d > fromD && p.d <= toD) out.push(p[key]);
  return out;
}

function altAt(pts: RawPt[], d: number): number | null {
  // nearest point with altitude
  let best: RawPt | null = null;
  for (const p of pts) {
    if (p.alt == null) continue;
    if (!best || Math.abs(p.d - d) < Math.abs(best.d - d)) best = p;
    if (p.d > d + 200) break;
  }
  return best?.alt ?? null;
}

/** Smoothed altitude profile so climb totals don't count barometer/GPS noise. */
function climbBetween(series: ComparePoint[], fromD: number, toD: number): { up: number; down: number } | null {
  const alts = series.filter(p => p.d >= fromD && p.d <= toD && p.alt != null).map(p => p.alt!);
  if (alts.length < 2) return null;
  let up = 0, down = 0;
  let anchor = alts[0];
  for (const a of alts) {
    // 2 m hysteresis
    if (a - anchor >= 2) { up += a - anchor; anchor = a; }
    else if (anchor - a >= 2) { down += anchor - a; anchor = a; }
  }
  return { up, down };
}

export function stepFor(maxKm: number): number {
  if (maxKm <= 12) return 100;
  if (maxKm <= 25) return 200;
  return 400;
}

export function buildSeries(pts: RawPt[], stepM: number): ComparePoint[] {
  const total = pts[pts.length - 1].d;
  const out: ComparePoint[] = [];
  for (let d = stepM; d <= total + 1e-6; d += stepM) {
    const t = timeAt(pts, d);
    if (t == null) break;
    const back = Math.max(0, d - 200);
    const tBack = timeAt(pts, back) ?? 0;
    const span = d - back;
    let pace = span > 0 ? (t - tBack) / (span / 1000) : null;
    if (pace != null && (pace < 150 || pace > 1200)) pace = null;
    out.push({
      d: Math.round(d),
      t: Math.round(t),
      pace: pace != null ? Math.round(pace) : null,
      hr: (() => { const h = avg(windowValues(pts, d - stepM, d, "hr")); return h != null ? Math.round(h) : null; })(),
      cad: (() => { const c = avg(windowValues(pts, d - stepM, d, "cad")); return c != null ? Math.round(c) : null; })(),
      alt: (() => { const a = altAt(pts, d); return a != null ? Math.round(a * 10) / 10 : null; })(),
    });
  }
  return out;
}

export function buildSplits(pts: RawPt[], series: ComparePoint[]): CompareSplit[] {
  const total = pts[pts.length - 1].d;
  const out: CompareSplit[] = [];
  for (let km = 1; (km - 1) * 1000 < total - 50; km++) {
    const from = (km - 1) * 1000;
    const to = Math.min(km * 1000, total);
    const t1 = timeAt(pts, from) ?? 0;
    const t2 = timeAt(pts, to);
    if (t2 == null) break;
    const distanceM = to - from;
    const timeSec = t2 - t1;
    const hr = avg(windowValues(pts, from, to, "hr"));
    const cad = avg(windowValues(pts, from, to, "cad"));
    const climb = climbBetween(series, from, to);
    out.push({
      km, distanceM: Math.round(distanceM), timeSec: Math.round(timeSec),
      paceSec: Math.round(timeSec / (distanceM / 1000)),
      hr: hr != null ? Math.round(hr) : null,
      cadence: cad != null ? Math.round(cad) : null,
      climbM: climb ? Math.round(climb.up) : null,
      descentM: climb ? Math.round(climb.down) : null,
    });
  }
  return out;
}

/** Splits from the stored km_splits when there's no usable track (time in ms per split). */
export function splitsFromStored(run: any): CompareSplit[] {
  const arr = parseSeries(run.kmSplits);
  if (!arr) return [];
  const out: CompareSplit[] = [];
  arr.forEach((s: any, i: number) => {
    let timeSec = num(s?.time ?? s?.timeMs ?? s?.durationMs);
    if (timeSec == null) {
      const p = paceToSec(s?.pace);
      if (p != null) timeSec = p;
    } else if (timeSec > 3600) {
      timeSec = timeSec / 1000; // ms
    }
    if (timeSec == null || timeSec <= 0) return;
    const distanceM = num(s?.distance) != null ? (num(s.distance)! > 50 ? num(s.distance)! : num(s.distance)! * 1000) : 1000;
    out.push({
      km: num(s?.km) ?? i + 1, distanceM: Math.round(distanceM), timeSec: Math.round(timeSec),
      paceSec: Math.round(timeSec / (distanceM / 1000)),
      hr: num(s?.heartRate ?? s?.avgHeartRate ?? s?.hr), cadence: num(s?.cadence), climbM: null, descentM: null,
    });
  });
  return out;
}

export function computeFactors(run: any, pts: RawPt[] | null, series: ComparePoint[], splits: CompareSplit[]): RunFactors {
  const f: RunFactors = {
    firstHalfPaceSec: null, secondHalfPaceSec: null, splitRatio: null, kmPaceVariabilityPct: null,
    metresPerBeat: null, hrDriftPct: null, firstHalfHr: null, secondHalfHr: null, stoppedSec: 0,
    climbM: null, descentM: null,
  };
  const distM = kmOf(run.distance) * 1000;
  const durS = secOf(run.duration);
  const avgHr = num(run.avgHeartRate);
  if (avgHr && avgHr > 0 && distM > 0 && durS > 0) {
    f.metresPerBeat = Math.round(((distM / (durS / 60)) / avgHr) * 100) / 100;
  }
  const full = splits.filter(s => s.distanceM >= 950);
  if (full.length >= 3) {
    const paces = full.map(s => s.paceSec);
    const mean = paces.reduce((a, b) => a + b, 0) / paces.length;
    const sd = Math.sqrt(paces.reduce((a, b) => a + (b - mean) ** 2, 0) / paces.length);
    f.kmPaceVariabilityPct = Math.round((sd / mean) * 1000) / 10;
  }
  if (pts) {
    const total = pts[pts.length - 1].d;
    const half = total / 2;
    const tHalf = timeAt(pts, half);
    const tEnd = pts[pts.length - 1].t;
    if (tHalf != null) {
      f.firstHalfPaceSec = Math.round(tHalf / (half / 1000));
      f.secondHalfPaceSec = Math.round((tEnd - tHalf) / (half / 1000));
      f.splitRatio = Math.round((f.secondHalfPaceSec / f.firstHalfPaceSec) * 1000) / 1000;
    }
    const h1 = avg(windowValues(pts, 0, half, "hr"));
    const h2 = avg(windowValues(pts, half, total, "hr"));
    f.firstHalfHr = h1 != null ? Math.round(h1) : null;
    f.secondHalfHr = h2 != null ? Math.round(h2) : null;
    if (h1 && h2 && f.firstHalfPaceSec && f.secondHalfPaceSec) {
      // speed per beat, first half vs second half
      const e1 = (1000 / f.firstHalfPaceSec) / h1;
      const e2 = (1000 / f.secondHalfPaceSec) / h2;
      f.hrDriftPct = Math.round(((e1 - e2) / e1) * 1000) / 10;
    }
    let stopped = 0;
    for (let i = 1; i < pts.length; i++) {
      const dt = pts[i].t - pts[i - 1].t;
      const dd = pts[i].d - pts[i - 1].d;
      if (dt > 0 && dt < 600 && dd / dt < 0.5) stopped += dt;
    }
    f.stoppedSec = Math.round(stopped);
    const climb = climbBetween(series, 0, total);
    if (climb) { f.climbM = Math.round(climb.up); f.descentM = Math.round(climb.down); }
  }
  if (f.climbM == null && num(run.elevationGain) != null) f.climbM = Math.round(num(run.elevationGain)!);
  if (f.descentM == null && num(run.elevationLoss) != null) f.descentM = Math.round(num(run.elevationLoss)!);
  return f;
}

/** Seconds the run is ahead (+) or behind (−) the reference at each shared distance. */
export function buildGap(run: ComparePoint[], ref: ComparePoint[]): Array<{ d: number; sec: number }> {
  const refByD = new Map(ref.map(p => [p.d, p.t]));
  const out: Array<{ d: number; sec: number }> = [];
  for (const p of run) {
    const rt = refByD.get(p.d);
    if (rt == null) continue;
    out.push({ d: p.d, sec: rt - p.t });
  }
  return out;
}

const HARD_TYPES = new Set(["tempo", "threshold", "intervals", "hill_repeats", "fartlek", "race", "time_trial", "progression"]);

/** Training load in the weeks before `before` from the runner's other runs. */
export function trainingBefore(before: Date, history: Array<{ completedAt: Date | null; distance: any; workoutType: string | null }>): TrainingBefore {
  const ms = before.getTime();
  const DAY = 86400000;
  const prior = history
    .filter(r => r.completedAt && r.completedAt.getTime() < ms - 60000)
    .map(r => ({ t: r.completedAt!.getTime(), km: kmOf(r.distance), type: r.workoutType }));
  const within = (days: number) => prior.filter(r => r.t >= ms - days * DAY);
  const r7 = within(7), r28 = within(28), r42 = within(42);
  const last = prior.reduce<number | null>((m, r) => (m == null || r.t > m ? r.t : m), null);
  const sumKm = (rs: typeof prior) => Math.round(rs.reduce((s, r) => s + r.km, 0) * 10) / 10;
  return {
    runs7d: r7.length, km7d: sumKm(r7),
    runs28d: r28.length, km28d: sumKm(r28),
    avgWeeklyKm42d: Math.round((sumKm(r42) / 6) * 10) / 10,
    longestKm28d: Math.round(Math.max(0, ...r28.map(r => r.km)) * 10) / 10,
    daysSinceLastRun: last != null ? Math.round(((ms - last) / DAY) * 10) / 10 : null,
    hardSessions7d: r7.filter(r => r.type && HARD_TYPES.has(r.type)).length,
  };
}

export function weatherOf(run: any): CompareRun["weather"] {
  const w = run.weatherData ?? run.weatherAtStart;
  const o = typeof w === "string" ? (() => { try { return JSON.parse(w); } catch { return null; } })() : w;
  if (!o || typeof o !== "object") return null;
  const temperature = num(o.temperature ?? o.temp);
  const condition = (o.condition ?? o.description ?? null) as string | null;
  if (temperature == null && !condition) return null;
  return {
    temperature, feelsLike: num(o.feelsLike ?? o.feels_like), humidity: num(o.humidity),
    windSpeed: num(o.windSpeed ?? o.wind_speed), condition,
  };
}

export function fmtPace(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec) || sec <= 0) return "–";
  let m = Math.floor(sec / 60);
  let s = Math.round(sec - m * 60);
  if (s === 60) { m += 1; s = 0; }
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function fmtDuration(sec: number): string {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.round(sec % 60);
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * Which run each overlay is measured against: the earliest by date, so the gap line reads
 * "how much faster/slower than back then" for every later run.
 */
export function assignRoles(runs: CompareRun[]): string {
  const byDate = [...runs].sort((a, b) => (a.date ?? "").localeCompare(b.date ?? ""));
  const earliest = byDate[0];
  const latest = byDate[byDate.length - 1];
  const paced = runs.filter(r => r.avgPaceSec != null);
  const fastest = paced.reduce<CompareRun | null>((m, r) => (!m || r.avgPaceSec! < m.avgPaceSec! ? r : m), null);
  const slowest = paced.reduce<CompareRun | null>((m, r) => (!m || r.avgPaceSec! > m.avgPaceSec! ? r : m), null);
  latest.roles.push("latest");
  earliest.roles.push("earliest");
  if (fastest) fastest.roles.push("fastest");
  if (slowest && slowest !== fastest) slowest.roles.push("slowest");
  return earliest.id;
}
