/**
 * Effort score (0–100), worked out on the server so every app shows the same number (2026-12-19).
 *
 * The old score (Android calculateEffortScore, iOS ×2, web effortScore) rated the run's AVERAGE pace on a
 * fixed 3:00–7:00/km scale, plus duration, distance, climb and a flat 10 when there was no heart rate.
 * Wayne's 10 × 100 m at 3:10–4:20/km scored 32: the warm-up, recoveries and cool-down averaged the
 * reps away, and hill repeats did worse (climbing is slow). This score is relative to the runner:
 *
 *  1. Yardstick: threshold pace = the faster of (best recent effort projected to 5K × 1.07) and
 *     (typical recent pace − 45 s/km), from the 120 days before the run. Walks use a brisk-walk scale.
 *  2. Intensity every 10 s: speed over the surrounding 30 s (smooths GPS jitter), grade-adjusted
 *     (Minetti's cost of running on a slope, so a hard climb counts as hard), divided by threshold
 *     speed; or heart rate (% of max HR mapped so 90 % ≈ threshold), whichever is higher.
 *  3. Load = Σ intensity² × time (an hour at threshold = 100), scored 100 × (1 − e^(−load/80)).
 *  4. Hard work bonus: the reps (from session_phases, exact distance and time) or, without phases,
 *     the stretches at threshold or faster. A rep session or a run whose type is a quality session
 *     counts work from 0.85 × threshold; any other run only from threshold, so steady runs don't
 *     pick it up. The bonus fills up to 70 % of the gap to 100 as the work gets harder and longer
 *     (6 threshold-minutes' worth fills it).
 *
 * Checked on 41 production runs (2026-12-19): rep sessions 55–77, tempo 62–65, hill repeats 59,
 * easy runs 19–53 (Ravi's "easy" runs are quicker than his plan's easy band, so they read moderate),
 * long runs 57–69, walks 29–39. Bump EFFORT_SCORE_VERSION when the model changes.
 */
import { derivePaceAnchor } from "./plan-quality";
import { ageFromDob, estimateMaxHR } from "./heart-rate-zones";

export const EFFORT_SCORE_VERSION = 1;

export interface EffortScore {
  version: number;
  score: number;
  label: string;
  /** Shown under the gauge, in order: [label, value]. */
  factors: [string, string][];
}

interface TrackPoint { t: number; d: number; alt: number | null; hr: number | null }

const WALK_THRESHOLD_PACE = 7.2 * 60; // 8.3 km/h: a fast walk is the walking equivalent of threshold
const QUALITY_TYPES = new Set(["tempo", "threshold", "intervals", "interval", "short_interval", "hill_repeats", "fartlek", "race", "progression"]);

const fmtPace = (secPerKm: number) => `${Math.floor(secPerKm / 60)}:${String(Math.round(secPerKm % 60)).padStart(2, "0")}`;
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/** Minetti et al. (2002) energy cost of running on a slope, relative to the flat; downhill benefit capped. */
function slopeCost(grade: number): number {
  const g = Math.max(-0.3, Math.min(0.3, grade));
  const c = 155.4 * g ** 5 - 30.4 * g ** 4 - 43.3 * g ** 3 + 46.3 * g ** 2 + 19.5 * g + 3.6;
  return Math.max(0.75, c / 3.6);
}

function haversine(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371000, r = Math.PI / 180;
  const dLa = (bLat - aLat) * r, dLo = (bLng - aLng) * r;
  const x = Math.sin(dLa / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

const kmOf = (distance: unknown) => { const d = Number(distance) || 0; return d > 200 ? d / 1000 : d; };

function parseSeries(v: unknown): any[] {
  if (Array.isArray(v)) return v;
  if (typeof v === "string") { try { const p = JSON.parse(v); return Array.isArray(p) ? p : []; } catch { return []; } }
  return [];
}

/** Track as seconds-from-start, cumulative metres, altitude and heart rate. Handles epoch ms, watch-clock ms, ISO strings. */
function buildTrack(run: any, durationSec: number): TrackPoint[] | null {
  const raw = parseSeries(run.gpsTrack ?? run.gps_track);
  const pts = raw.map((p: any) => {
    let t: number = p.timestamp;
    if (typeof t === "string") t = Date.parse(t);
    if (!(Number(t) > 0) && typeof p.elapsedSeconds === "number") t = p.elapsedSeconds * 1000;
    const lat = p.lat ?? p.latitude, lng = p.lng ?? p.longitude;
    const alt = p.altitude ?? p.elevation ?? p.alt;
    return { t: Number(t) / 1000, lat, lng, alt: typeof alt === "number" ? alt : null, hr: p.heartRate > 30 && p.heartRate < 240 ? p.heartRate : null };
  }).filter((p: any) => typeof p.lat === "number" && typeof p.lng === "number" && p.lat !== 0 && Number.isFinite(p.t))
    .sort((a: any, b: any) => a.t - b.t);
  if (pts.length < 20) return null;
  const t0 = pts[0].t;
  let span = pts[pts.length - 1].t - t0;
  const scale = durationSec > 0 && span > durationSec * 5 ? 1000 : 1; // a track stamped in ms read as s
  let d = 0;
  return pts.map((p: any, i: number) => {
    if (i > 0) d += haversine(pts[i - 1].lat, pts[i - 1].lng, p.lat, p.lng);
    return { t: (p.t - t0) / scale, d, alt: p.alt, hr: p.hr };
  });
}

/** Altitude averaged over ±40 m of each point (two pointers, O(n)). */
function smoothedAltitude(track: TrackPoint[]): (number | null)[] {
  const out: (number | null)[] = new Array(track.length).fill(null);
  let lo = 0, hi = 0, sum = 0, n = 0;
  for (let i = 0; i < track.length; i++) {
    while (hi < track.length && track[hi].d <= track[i].d + 40) { if (track[hi].alt != null) { sum += track[hi].alt!; n++; } hi++; }
    while (track[lo].d < track[i].d - 40) { if (track[lo].alt != null) { sum -= track[lo].alt!; n--; } lo++; }
    out[i] = n > 0 ? sum / n : null;
  }
  return out;
}

/** Index of the last point at or before distance d (binary search). */
function indexAtDistance(track: TrackPoint[], d: number): number {
  let lo = 0, hi = track.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (track[m].d <= d) lo = m; else hi = m; }
  return lo;
}

export interface EffortInputs {
  run: any;
  /** Runs in the 120 days before this one (distance, duration, movingTime, completedAt, maxHeartRate, avgHeartRate). */
  history: any[];
  dob?: unknown;
}

export function computeEffortScore({ run, history, dob }: EffortInputs): EffortScore | null {
  const km = kmOf(run.distance);
  const durationSec = Number(run.duration) || 0;
  if (km <= 0.2 || durationSec < 60) return null;
  const ownPace = durationSec / km;
  const activity = String(run.activityType ?? run.activity_type ?? "").toLowerCase();
  const sessionKind = String(run.sessionType ?? run.session_type ?? "").toLowerCase();
  // A walk by its type, or (no activity type recorded) slower than 10:00/km.
  const walk = activity === "walk" || activity === "walking" || sessionKind === "walk" || (!activity && ownPace > 600);

  // 1. Yardstick
  const anchor = derivePaceAnchor(history.map((h) => ({ distance: kmOf(h.distance), duration: Number(h.duration) || 0, movingTime: h.movingTime, completedAt: h.completedAt })));
  const recentPaces = history.map((h) => { const k = kmOf(h.distance); return k >= 1 ? (Number(h.duration) || 0) / k : null; })
    .filter((p): p is number => p != null && p > 150 && p < 600).sort((a, b) => a - b);
  const typical = recentPaces.length >= 3 ? recentPaces[Math.floor(recentPaces.length / 2)] : null;
  const fiveK = anchor ? anchor.est5kSecs / 5 : Math.max(ownPace * 0.85, 240);
  const thresholdPace = walk ? WALK_THRESHOLD_PACE : Math.min(fiveK * 1.07, typical ? typical - 45 : Infinity);
  const thresholdSpeed = 1000 / thresholdPace;

  const age = ageFromDob(dob, run.completedAt ? new Date(run.completedAt) : new Date());
  const maxHr = estimateMaxHR([...history, run].map((r) => ({ maxHeartRate: r.maxHeartRate ?? null, avgHeartRate: null })), age).maxHR;

  const sessionType = String(run.workoutType ?? run.workout_type ?? "").toLowerCase();
  const phases = parseSeries(run.sessionPhases ?? run.session_phases).filter((p: any) => p && p.kind === "work" && p.endSec > p.startSec && p.endM > p.startM);

  const track = buildTrack(run, durationSec);
  let load: number, workSec = 0, workIfSum = 0, workEq = 0, fromPhases = false;

  if (track) {
    const alt = smoothedAltitude(track);
    const hasAlt = alt.filter((a) => a != null).length > track.length * 0.8;
    const gradeAt = (dMid: number, span: number) => {
      if (!hasAlt) return 0;
      const a0 = alt[indexAtDistance(track, dMid - span / 2)], a1 = alt[indexAtDistance(track, dMid + span / 2)];
      return a0 != null && a1 != null ? (a1 - a0) / span : 0;
    };
    // 2–3. Intensity every 10 s, speed over the surrounding 30 s
    load = 0;
    const end = track[track.length - 1].t;
    let i = 0, k0 = 0, k1 = 0;
    for (let ts = 0; ts < end; ts += 10) {
      let j = i;
      while (j < track.length - 1 && track[j].t < ts + 10) j++;
      const a = track[i], b = track[j];
      const dt = b.t - a.t;
      if (dt <= 0) { i = j; continue; }
      const mid = (a.t + b.t) / 2;
      while (k0 < track.length - 1 && track[k0 + 1].t <= mid - 15) k0++;
      while (k1 < track.length - 1 && track[k1].t < mid + 15) k1++;
      const speed = (track[k1].d - track[k0].d) / Math.max(1, track[k1].t - track[k0].t);
      const okSpeed = walk ? speed > 0.6 && speed < 2.6 : speed > 0.6 && speed < 7;
      const grade = gradeAt((a.d + b.d) / 2, Math.max(b.d - a.d, 60));
      const paceIf = okSpeed ? Math.min(walk ? 1.2 : 1.6, (speed * slopeCost(grade)) / thresholdSpeed) : 0;
      let hrSum = 0, hrN = 0;
      for (let q = i; q <= j; q++) if (track[q].hr) { hrSum += track[q].hr!; hrN++; }
      const hrIf = hrN ? Math.max(0, (hrSum / hrN / maxHr - 0.4) / 0.5) : 0;
      const intensity = Math.max(paceIf, hrIf);
      load += (intensity * intensity * dt) / 36;
      if (intensity >= 0.95) { workSec += dt; workIfSum += intensity * dt; workEq += (intensity * intensity * dt) / 60; }
      i = j;
    }
    // 4. Reps from the recorded phases: exact distance and time, grade from the track
    if (phases.length >= 2) {
      let T = 0, S = 0, E = 0;
      for (const p of phases) {
        const dt = p.endSec - p.startSec, dm = p.endM - p.startM;
        if (dt < 5 || dm < 20) continue;
        const intensity = ((dm / dt) * slopeCost(gradeAt((p.startM + p.endM) / 2, Math.max(dm, 60)))) / thresholdSpeed;
        T += dt; S += intensity * dt; E += (intensity * intensity * dt) / 60;
      }
      if (T > 0) { workSec = T; workIfSum = S; workEq = E; fromPhases = true; }
    }
  } else {
    // No usable track: the whole run at its average pace (and heart rate).
    const hr = Number(run.avgHeartRate ?? run.heartRate) || 0;
    const intensity = Math.max(Math.min(1.6, (1000 / ownPace) / thresholdSpeed), hr ? Math.max(0, (hr / maxHr - 0.4) / 0.5) : 0);
    load = (intensity * intensity * durationSec) / 36;
  }

  const workIf = workSec > 0 ? workIfSum / workSec : 0;
  const generous = fromPhases || QUALITY_TYPES.has(sessionType);
  const loadScore = 100 * (1 - Math.exp(-load / 80));
  const hardness = generous ? clamp01((workIf - 0.85) / 0.4) : clamp01((workIf - 1.0) / 0.35);
  const bonus = (100 - loadScore) * 0.7 * hardness * clamp01(workEq / 6);
  const score = Math.max(0, Math.min(100, Math.round(loadScore + bonus)));

  // Factors shown on the card
  const factors: [string, string][] = [];
  if (fromPhases) {
    const reps = phases.filter((p: any) => p.endSec - p.startSec >= 5 && p.endM - p.startM >= 20);
    const repM = reps.reduce((s: number, p: any) => s + (p.endM - p.startM), 0);
    const repS = reps.reduce((s: number, p: any) => s + (p.endSec - p.startSec), 0);
    factors.push(["Hardest part", `${reps.length} reps at ${fmtPace(repS / (repM / 1000))}/km`]);
  } else if (workSec >= 60) {
    factors.push(["Hardest part", `${Math.round(workSec / 60)} min at ${walk ? "a brisk walk" : "threshold"} or faster`]);
  } else {
    factors.push(["Hardest part", "Steady throughout"]);
  }
  factors.push([walk ? "Walking scale" : "Your threshold", walk ? `${fmtPace(WALK_THRESHOLD_PACE)}/km = brisk` : `${fmtPace(thresholdPace)}/km, from your recent runs`]);
  factors.push(["Duration", `${Math.round(durationSec / 60)} min`]);
  factors.push(["Distance", `${km.toFixed(1)} km`]);
  const range = run.maxElevation != null && run.minElevation != null ? Math.max(0, Number(run.maxElevation) - Number(run.minElevation)) : null;
  const climb = range && range >= 1 ? range : Number(run.elevationGain) || 0;
  if (climb >= 1) factors.push(["Elevation", `${Math.round(climb)} m`]);
  const avgHr = Number(run.avgHeartRate ?? run.heartRate) || 0;
  if (avgHr > 0) factors.push(["Avg heart rate", `${avgHr} bpm`]);

  return { version: EFFORT_SCORE_VERSION, score, label: effortLabel(score), factors };
}

/** Same bands the apps have always used. */
export function effortLabel(score: number): string {
  return score >= 80 ? "Maximum Effort" : score >= 60 ? "Hard" : score >= 40 ? "Moderate" : score >= 20 ? "Easy" : "Recovery";
}
