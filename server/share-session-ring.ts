/**
 * "Session Ring" share image (2026-12-19, Daniel: "a specific image for interval and fartlek
 * sessions to highlight the intervals… get creative"; he likes Run Rings and the app's graphs).
 *
 * The whole session is one glowing ring, read clockwise from the top. Each rep bursts outward
 * from the ring, longer = faster; recoveries sit on the ring in green; warm-up and cool-down are
 * quiet grey arcs, compressed to a fixed share of the circle so the rep set gets the space.
 * The set is written large in the middle ("10 × 100 m"), and a Run Rings style row underneath
 * gives the fastest rep, a ring gauge of reps at or faster than target, and the average rep.
 *
 * Built from runs.session_phases only (no GPS needed). Rep consistency is deliberately not shown:
 * on short reps a one-second timing wobble is 10 s/km, so the score reads as "uneven" for a
 * well-run set, which is the wrong thing to post.
 */
import type { RunDataForImage, SessionPhase } from "./share-image-service";

const FONT = `'SF Pro Display', 'Inter', 'Helvetica Neue', Arial, sans-serif`;
const BG = "#0A0F1A", TXT = "#F1F5F9", TXT2 = "#94A3B8", TXT3 = "#64748B";
const LOGO_ZONE_H = 185;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const fmtPace = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, "0")}`;
const fmtDur = (sec: number) => {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.round(sec % 60);
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
};
const r1 = (n: number) => Math.round(n * 10) / 10;

function phasePace(p: SessionPhase): number | null {
  const secs = p.endSec - p.startSec, m = p.endM - p.startM;
  if (secs < 5 || m < 20) return null;
  const pace = secs / (m / 1000);
  return pace >= 120 && pace <= 1800 ? Math.round(pace) : null;
}

const TITLES: Record<string, string> = {
  intervals: "INTERVALS", interval: "INTERVALS", short_interval: "INTERVALS",
  hill_repeats: "HILL REPEATS", fartlek: "FARTLEK", walk_run: "WALK / RUN",
};

/** "10 × 100 m", "8 × 2 min", or "6 reps" when the reps aren't all the same. */
function setLabel(reps: SessionPhase[]): string {
  const n = reps.length;
  const metres = reps.map((p) => p.endM - p.startM);
  const secs = reps.map((p) => p.endSec - p.startSec);
  const similar = (xs: number[], tol: number) => Math.max(...xs) - Math.min(...xs) <= tol * (xs.reduce((a, b) => a + b, 0) / xs.length);
  // Distance reps end on whole planned distances, so their lengths agree closely.
  if (similar(metres, 0.12)) {
    const m = metres.reduce((a, b) => a + b, 0) / n;
    if (m >= 950) return `${n} × ${r1(Math.round(m / 100) / 10)} km`;
    return `${n} × ${Math.round(m / (m < 300 ? 50 : 100)) * (m < 300 ? 50 : 100)} m`;
  }
  if (similar(secs, 0.1)) {
    const s = secs.reduce((a, b) => a + b, 0) / n;
    return s >= 90 ? `${n} × ${Math.round(s / 30) / 2} min` : `${n} × ${Math.round(s / 5) * 5} s`;
  }
  return `${n} reps`;
}

function recoveryLabel(recs: SessionPhase[]): string | null {
  if (recs.length === 0) return null;
  const secs = recs.map((p) => p.endSec - p.startSec);
  const avg = secs.reduce((a, b) => a + b, 0) / secs.length;
  if (Math.max(...secs) - Math.min(...secs) > 0.15 * avg) return "with recoveries";
  return avg >= 90 ? `${Math.round(avg / 30) / 2} min recoveries` : `${Math.round(avg / 5) * 5} s recoveries`;
}

/** Point on the circle at angle a (radians, 0 = top, clockwise). */
const pt = (cx: number, cy: number, r: number, a: number) => [cx + r * Math.sin(a), cy - r * Math.cos(a)] as const;

/** Annular sector from a0 to a1 between radii r0 and r1. */
function sector(cx: number, cy: number, r0: number, r1v: number, a0: number, a1: number): string {
  const large = a1 - a0 > Math.PI ? 1 : 0;
  const [x0, y0] = pt(cx, cy, r1v, a0), [x1, y1] = pt(cx, cy, r1v, a1);
  const [x2, y2] = pt(cx, cy, r0, a1), [x3, y3] = pt(cx, cy, r0, a0);
  return `M${x0.toFixed(1)},${y0.toFixed(1)} A${r1v},${r1v} 0 ${large} 1 ${x1.toFixed(1)},${y1.toFixed(1)} L${x2.toFixed(1)},${y2.toFixed(1)} A${r0},${r0} 0 ${large} 0 ${x3.toFixed(1)},${y3.toFixed(1)} Z`;
}

function arc(cx: number, cy: number, r: number, a0: number, a1: number): string {
  const large = a1 - a0 > Math.PI ? 1 : 0;
  const [x0, y0] = pt(cx, cy, r, a0), [x1, y1] = pt(cx, cy, r, a1);
  return `M${x0.toFixed(1)},${y0.toFixed(1)} A${r},${r} 0 ${large} 1 ${x1.toFixed(1)},${y1.toFixed(1)}`;
}

/** Length of the animation; frames past it are the finished image. */
export const SESSION_RING_ANIM_SECONDS = 9.5;

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const easeInOut = (x: number) => 0.5 - 0.5 * Math.cos(Math.PI * clamp01(x));
const easeOut = (x: number) => 1 - Math.pow(1 - clamp01(x), 3);
/** Overshoots a little before settling: the rep "bursts" out. */
const easeOutBack = (x: number) => { const c = 1.9, u = clamp01(x) - 1; return 1 + (c + 1) * u * u * u + c * u * u; };

/**
 * @param t seconds into the animation (see the timeline below); undefined draws the finished image.
 *   0–0.6 s header and track fade in · 0.6–5.4 s a light sweeps the ring clockwise, drawing each
 *   phase, and every rep bursts out (and its column grows) as the light reaches it, the centre
 *   calling out "REP n" and its pace · 5.4–5.9 s the centre settles on the set · 5.6–7.2 s the stats
 *   and footer arrive, the gauge filling · then a hold with the fastest reps glowing.
 */
export function buildSessionRingSvg(w: number, h: number, run: RunDataForImage, userName?: string, dateLine?: string, t?: number): string {
  const still = t == null || t >= SESSION_RING_ANIM_SECONDS;
  const T = still ? SESSION_RING_ANIM_SECONDS : t!;
  /** 0→1 progress of a step starting at t0 lasting d seconds (1 for the still image). */
  const step = (t0: number, d: number) => still ? 1 : clamp01((T - t0) / d);
  const SWEEP_START = 0.6, SWEEP_DUR = 4.8;
  const phases = (run.sessionPhases || []).filter((p) => p.endSec > p.startSec).sort((a, b) => a.startSec - b.startSec);
  const reps = phases.filter((p) => p.kind === "work");
  const repPaces = reps.map(phasePace);
  const valid = repPaces.filter((p): p is number => p != null);
  const recs = phases.filter((p) => p.kind === "recovery");
  const cx = w / 2;
  const contentEnd = h - LOGO_ZONE_H;
  const compact = h <= 1100; // 1:1

  // ── Header ────────────────────────────────────────────────────────────
  let y = compact ? 50 : 70;
  let head = "";
  const title = TITLES[(run.workoutType || "").toLowerCase()] || "SESSION";
  head += `<text x="${cx}" y="${y}" font-family="${FONT}" font-size="${compact ? 20 : 24}" font-weight="800" fill="#00E5FF" text-anchor="middle" letter-spacing="6">${esc(title)}</text>`;
  y += compact ? 34 : 46;
  const who = [userName, dateLine].filter(Boolean).join("  ·  ");
  if (who) { head += `<text x="${cx}" y="${y}" font-family="${FONT}" font-size="${compact ? 20 : 24}" font-weight="500" fill="${TXT2}" text-anchor="middle">${esc(who)}</text>`; }
  const headerEnd = y + (compact ? 14 : 24);
  head = `<g opacity="${easeOut(step(0, 0.5)).toFixed(3)}">${head}</g>`;

  // ── Bottom stats row ──────────────────────────────────────────────────
  const statsH = compact ? 190 : 260;
  const footH = compact ? 44 : 64;
  const statsTop = contentEnd - footH - statsH;

  // ── Ring geometry ─────────────────────────────────────────────────────
  // The tall story format has room for a rep-by-rep strip between the ring and the stats.
  const tall = h >= 1500;
  const stripH = tall ? 300 : 0;
  const ringAreaTop = headerEnd + (tall ? 20 : 0), ringAreaH = statsTop - stripH - ringAreaTop - (compact ? 6 : 20);
  const outerR = Math.min(ringAreaH / 2, w / 2 - 60);
  const R = Math.round(outerR * 0.62);          // the base ring
  const spikeMin = Math.round(outerR * 0.10), spikeMax = Math.round(outerR * 0.30);
  const cy = Math.round(ringAreaTop + ringAreaH / 2);

  // Angles: warm-up and cool-down get a fixed, compressed share; the rep block gets the rest
  // in proportion to time, with a small gap at the top where the ring starts and ends.
  const total = phases.length ? phases[phases.length - 1].endSec - phases[0].startSec : 1;
  const GAP = 0.06;
  const ends = phases.filter((p) => p.kind === "warmup" || p.kind === "cooldown" || p.kind === "steady");
  const endShare = Math.min(0.24, ends.length * 0.12);
  const blockSecs = phases.filter((p) => !ends.includes(p)).reduce((a, p) => a + (p.endSec - p.startSec), 0) || total;
  const usable = 2 * Math.PI - GAP;
  let a = GAP / 2;
  const angles = phases.map((p) => {
    const share = ends.includes(p) ? (endShare / Math.max(1, ends.length)) : (1 - endShare) * (p.endSec - p.startSec) / blockSecs;
    const a0 = a; a += share * usable;
    return { p, a0, a1: a };
  });

  const fastest = valid.length ? Math.min(...valid) : null;
  const slowest = valid.length ? Math.max(...valid) : null;
  const spikeLen = (pace: number) => slowest === fastest ? (spikeMin + spikeMax) / 2
    : spikeMin + (spikeMax - spikeMin) * ((slowest! - pace) / (slowest! - fastest!));

  // The sweep: how far round the ring the light has got, and when it reaches a given angle.
  const sweep = still ? 2 * Math.PI : 2 * Math.PI * easeInOut((T - SWEEP_START) / SWEEP_DUR);
  const reachedAt = (ang: number) => SWEEP_START + SWEEP_DUR * Math.acos(1 - 2 * clamp01(ang / (2 * Math.PI))) / Math.PI;
  const BURST = 0.45; // seconds for a rep to burst out
  /** Each rep's burst progress (0→1, may overshoot), shared by the spike and its column. */
  const repBurst: number[] = [];

  let ring = "";
  const trackW = Math.max(6, Math.round(R * 0.05));
  const trackIn = easeOut(step(0.15, 0.5));
  // Soft halo behind the ring.
  ring += `<circle cx="${cx}" cy="${cy}" r="${R + spikeMax}" fill="url(#srHalo)" opacity="${trackIn.toFixed(3)}"/>`;
  // Base track.
  ring += `<circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="#1E293B" stroke-width="${trackW}" opacity="${trackIn.toFixed(3)}"/>`;
  let repIdx = 0;
  const labels: string[] = [];
  const glowPulse = still ? 0 : 0.5 + 0.5 * Math.sin((T - 7.2) * 2.4); // hold-phase shimmer on the fastest reps
  let lastRevealedRep = -1;
  for (const { p, a0, a1 } of angles) {
    const pad = Math.min(0.012, (a1 - a0) * 0.12);
    const drawTo = Math.min(a1 - pad, sweep);
    if (p.kind === "work") {
      const pace = repPaces[repIdx];
      const isFast = pace != null && pace === fastest;
      const len = pace != null ? spikeLen(pace) : spikeMin * 0.6;
      const grad = isFast ? "srGold" : "srRep";
      const k = still ? 1 : (T < reachedAt(a0 + pad) ? 0 : easeOutBack((T - reachedAt(a0 + pad)) / BURST));
      repBurst.push(k);
      if (k > 0) {
        lastRevealedRep = repIdx;
        const outer = R + trackW / 2 + len * k;
        ring += `<path d="${sector(cx, cy, R - trackW / 2, outer, a0 + pad, a1 - pad)}" fill="url(#${grad})" filter="url(#srGlow)" opacity="${pace != null ? 1 : 0.35}"/>`;
        if (isFast && T > 7.2 && !still) {
          ring += `<path d="${sector(cx, cy, R - trackW / 2, outer, a0 + pad, a1 - pad)}" fill="#FFD600" filter="url(#srBigGlow)" opacity="${(0.15 + 0.35 * glowPulse).toFixed(3)}"/>`;
        }
        // Rep number just beyond the tip.
        const mid = (a0 + a1) / 2;
        const [lx, ly] = pt(cx, cy, R + trackW / 2 + len * Math.min(1, k) + (compact ? 20 : 26), mid);
        labels.push(`<text x="${lx.toFixed(1)}" y="${(ly + (compact ? 6 : 8)).toFixed(1)}" font-family="${FONT}" font-size="${compact ? 16 : 20}" font-weight="700" fill="${isFast ? "#FFD600" : TXT2}" text-anchor="middle" opacity="${clamp01(k).toFixed(3)}">${repIdx + 1}</text>`);
      }
      repIdx++;
    } else if (drawTo > a0 + pad) {
      const stroke = p.kind === "recovery" ? "url(#srRec)" : "#475569";
      ring += `<path d="${arc(cx, cy, R, a0 + pad, drawTo)}" fill="none" stroke="${stroke}" stroke-width="${trackW}" stroke-linecap="round"/>`;
      if (p.kind !== "recovery") {
        const mid = (a0 + a1) / 2;
        const op = still ? 1 : easeOut((T - reachedAt(mid)) / 0.4);
        if (op > 0) {
          const [lx, ly] = pt(cx, cy, R + (compact ? 34 : 44), mid);
          const name = p.kind === "warmup" ? "WARM-UP" : p.kind === "cooldown" ? "COOL-DOWN" : (p.label || "").toUpperCase();
          labels.push(`<g opacity="${op.toFixed(3)}"><text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" font-family="${FONT}" font-size="${compact ? 13 : 16}" font-weight="700" fill="${TXT3}" text-anchor="middle" letter-spacing="2">${esc(name)}</text>`
            + `<text x="${lx.toFixed(1)}" y="${(ly + (compact ? 18 : 22)).toFixed(1)}" font-family="${FONT}" font-size="${compact ? 13 : 16}" font-weight="500" fill="${TXT3}" text-anchor="middle">${fmtDur(p.endSec - p.startSec)}</text></g>`);
        }
      }
    }
  }
  // Start marker at the top.
  const [sx, sy] = pt(cx, cy, R, 0);
  ring += `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="${Math.round(trackW * 0.7)}" fill="${TXT}" opacity="${trackIn.toFixed(3)}"/>`;
  // The light: a bright head on the ring while it sweeps.
  if (!still && T > SWEEP_START && T < SWEEP_START + SWEEP_DUR) {
    const [hx, hy] = pt(cx, cy, R, sweep);
    ring += `<circle cx="${hx.toFixed(1)}" cy="${hy.toFixed(1)}" r="${trackW * 2.2}" fill="#FFFFFF" opacity="0.35" filter="url(#srBigGlow)"/>`;
    ring += `<circle cx="${hx.toFixed(1)}" cy="${hy.toFixed(1)}" r="${trackW * 0.95}" fill="#FFFFFF"/>`;
  }

  // Centre: during the sweep it calls out each rep as it lands; then it settles on the set.
  const set = setLabel(reps);
  const setSize = Math.round(Math.min(R * 0.36, (R * 1.6) / Math.max(5, set.length * 0.55)));
  const settle = step(SWEEP_START + SWEEP_DUR, 0.7);
  // Out, then in: the rep call-out fades in the first half, the set arrives in the second.
  const calloutOut = easeInOut(settle * 2), setIn = easeOut(settle * 2 - 1);
  let centre = "";
  if (settle < 1) {
    let big = "", small = "", colour = TXT;
    const sweepAng = sweep;
    const here = angles.find(({ a0, a1 }) => sweepAng >= a0 && sweepAng < a1);
    if (lastRevealedRep >= 0 && (!here || here.p.kind === "work" || here.p.kind === "recovery")) {
      big = `REP ${lastRevealedRep + 1}`;
      const pace = repPaces[lastRevealedRep];
      small = pace != null ? `${fmtPace(pace)} /km` : "";
      colour = pace != null && pace === fastest ? "#FFD600" : "#00E5FF";
    } else if (here && here.p.kind !== "work" && here.p.kind !== "recovery") {
      big = here.p.kind === "warmup" ? "WARM-UP" : here.p.kind === "cooldown" ? "COOL-DOWN" : (here.p.label || "").toUpperCase();
      small = fmtDur(here.p.endSec - here.p.startSec);
      colour = TXT2;
    }
    if (here?.p.kind === "cooldown") { big = "COOL-DOWN"; small = fmtDur(here.p.endSec - here.p.startSec); colour = TXT2; }
    // A quick pop each time a new rep lands.
    const pop = lastRevealedRep >= 0 ? 1 + 0.08 * (1 - clamp01((repBurst[lastRevealedRep] ?? 1))) : 1;
    const op = (1 - calloutOut) * easeOut(step(SWEEP_START, 0.3));
    if (big) {
      centre += `<g opacity="${op.toFixed(3)}" transform="translate(${cx} ${cy}) scale(${pop.toFixed(3)}) translate(${-cx} ${-cy})">`;
      centre += `<text x="${cx}" y="${cy - R * 0.02}" font-family="${FONT}" font-size="${Math.round(R * 0.2)}" font-weight="800" fill="${TXT}" text-anchor="middle" letter-spacing="4">${esc(big)}</text>`;
      if (small) centre += `<text x="${cx}" y="${cy + R * 0.2}" font-family="${FONT}" font-size="${Math.round(R * 0.15)}" font-weight="800" fill="${colour}" text-anchor="middle">${esc(small)}</text>`;
      centre += `</g>`;
    }
  }
  if (setIn > 0) {
    const sc = 0.85 + 0.15 * easeOutBack(settle * 2 - 1);
    centre += `<g opacity="${setIn.toFixed(3)}" transform="translate(${cx} ${cy}) scale(${sc.toFixed(3)}) translate(${-cx} ${-cy})">`;
    centre += `<text x="${cx}" y="${cy + setSize * 0.18}" font-family="${FONT}" font-size="${setSize}" font-weight="800" fill="${TXT}" text-anchor="middle">${esc(set)}</text>`;
    const sub = recoveryLabel(recs);
    if (sub) centre += `<text x="${cx}" y="${cy + setSize * 0.18 + Math.round(R * 0.2)}" font-family="${FONT}" font-size="${Math.round(R * 0.1)}" font-weight="500" fill="${TXT2}" text-anchor="middle">${esc(sub)}</text>`;
    centre += `</g>`;
  }

  // ── Stats row: fastest rep · reps vs target (ring gauge) · average rep ─
  const tMax = reps.map((p) => p.targetPaceMaxSec).find((v) => v != null) ?? null;
  const beat = tMax != null ? valid.filter((p) => p <= tMax).length : null;
  const avg = valid.length ? Math.round(valid.reduce((s, v) => s + v, 0) / valid.length) : null;
  const colW = w / 3;
  const gaugeR = Math.round(statsH * 0.30);
  const gy = statsTop + statsH * 0.40;
  let stats = "";
  const statIn = (i: number) => easeOut(step(5.6 + i * 0.25, 0.6));
  const stat = (x: number, label: string, value: string, unit: string, colour: string, i: number) => {
    const k = statIn(i);
    if (k <= 0) return;
    stats += `<g opacity="${k.toFixed(3)}" transform="translate(0 ${(24 * (1 - k)).toFixed(1)})">`;
    stats += `<text x="${x}" y="${gy - gaugeR * 0.35}" font-family="${FONT}" font-size="${compact ? 14 : 17}" font-weight="700" fill="${TXT2}" text-anchor="middle" letter-spacing="2">${esc(label)}</text>`;
    stats += `<text x="${x}" y="${gy + gaugeR * 0.42}" font-family="${FONT}" font-size="${compact ? 46 : 60}" font-weight="800" fill="${colour}" text-anchor="middle">${esc(value)}</text>`;
    stats += `<text x="${x}" y="${gy + gaugeR * 0.42 + (compact ? 26 : 34)}" font-family="${FONT}" font-size="${compact ? 15 : 19}" font-weight="500" fill="${TXT3}" text-anchor="middle">${esc(unit)}</text>`;
    stats += `</g>`;
  };
  if (fastest != null) stat(colW * 0.5, "FASTEST REP", fmtPace(fastest), "/km", "#FFD600", 0);
  // Middle: a ring gauge, filled for the share of reps at or under target (or all reps done).
  if (statIn(1) > 0) {
    const x = colW * 1.5;
    const fill = easeInOut(step(5.85, 1.2));
    const frac = (beat != null && valid.length ? beat / valid.length : 1) * fill;
    stats += `<g opacity="${statIn(1).toFixed(3)}">`;
    const sw = Math.round(gaugeR * 0.2);
    stats += `<circle cx="${x}" cy="${gy}" r="${gaugeR}" fill="none" stroke="#1E293B" stroke-width="${sw}"/>`;
    if (frac > 0) {
      stats += frac >= 0.999
        ? `<circle cx="${x}" cy="${gy}" r="${gaugeR}" fill="none" stroke="url(#srGauge)" stroke-width="${sw}" filter="url(#srGlow)"/>`
        : `<path d="${arc(x, gy, gaugeR, 0, frac * 2 * Math.PI)}" fill="none" stroke="url(#srGauge)" stroke-width="${sw}" stroke-linecap="round" filter="url(#srGlow)"/>`;
    }
    const counted = (n: number) => Math.round(n * fill);
    const big = beat != null ? `${counted(beat)}/${valid.length}` : `${counted(reps.length)}`;
    stats += `<text x="${x}" y="${gy + gaugeR * 0.2}" font-family="${FONT}" font-size="${Math.round(gaugeR * 0.55)}" font-weight="800" fill="${TXT}" text-anchor="middle">${esc(big)}</text>`;
    stats += `<text x="${x}" y="${gy + gaugeR + (compact ? 30 : 40)}" font-family="${FONT}" font-size="${compact ? 14 : 17}" font-weight="700" fill="${TXT2}" text-anchor="middle" letter-spacing="2">${beat != null ? "AT OR UNDER TARGET" : "REPS DONE"}</text>`;
    stats += `</g>`;
  }
  if (avg != null) stat(colW * 2.5, "AVERAGE REP", fmtPace(avg), "/km", "#00E5FF", 2);

  // ── Rep by rep (story format): taller = faster, as the spikes ─────────
  let strip = "";
  if (tall && valid.length >= 2) {
    const top = statsTop - stripH + 10;
    strip += `<g opacity="${easeOut(step(0.4, 0.5)).toFixed(3)}">`;
    strip += `<text x="${cx}" y="${top + 18}" font-family="${FONT}" font-size="17" font-weight="700" fill="${TXT2}" text-anchor="middle" letter-spacing="3">REP BY REP</text>`;
    const left = 90, right = w - 90, n = reps.length;
    const slot = (right - left) / n, barW = Math.min(56, slot * 0.62);
    const base = top + 50 + 150;             // bars stand on this line
    const heightFor = (pace: number) => slowest === fastest ? 100 : 40 + 110 * ((slowest! - pace) / (slowest! - fastest!));
    strip += `<line x1="${left - 10}" y1="${base}" x2="${right + 10}" y2="${base}" stroke="#1E293B" stroke-width="2"/></g>`;
    reps.forEach((_, i) => {
      const pace = repPaces[i];
      const x = left + slot * (i + 0.5);
      if (pace == null) {
        strip += `<text x="${x}" y="${base - 10}" font-family="${FONT}" font-size="16" fill="${TXT3}" text-anchor="middle">–</text>`;
        return;
      }
      const k = repBurst[i] ?? 1;
      if (k <= 0) return;
      const bh = heightFor(pace) * k, isFast = pace === fastest;
      strip += `<rect x="${(x - barW / 2).toFixed(1)}" y="${(base - bh).toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="8" fill="url(#${isFast ? "srGoldV" : "srRepV"})"/>`;
      strip += `<g opacity="${clamp01(k).toFixed(3)}"><text x="${x}" y="${base + 30}" font-family="${FONT}" font-size="${n > 12 ? 15 : 19}" font-weight="700" fill="${isFast ? "#FFD600" : TXT}" text-anchor="middle">${fmtPace(pace)}</text>`;
      strip += `<text x="${x}" y="${base + 54}" font-family="${FONT}" font-size="15" font-weight="500" fill="${TXT3}" text-anchor="middle">${i + 1}</text></g>`;
    });
    // Target (its slow end) as a dashed line, when it falls inside the reps' range.
    const tSlow = reps.map((p) => p.targetPaceMaxSec).find((v) => v != null);
    if (tSlow != null && slowest !== fastest && tSlow <= slowest! && tSlow >= fastest!) {
      const ty = base - heightFor(tSlow);
      strip += `<g opacity="${easeOut(step(0.4, 0.5)).toFixed(3)}">`;
      strip += `<line x1="${left - 10}" y1="${ty.toFixed(1)}" x2="${right + 10}" y2="${ty.toFixed(1)}" stroke="#E2E8F0" stroke-opacity="0.55" stroke-width="2" stroke-dasharray="8 8"/>`;
      // Legend in the title row, clear of the columns.
      strip += `<line x1="${right - 122}" y1="${top + 12}" x2="${right - 92}" y2="${top + 12}" stroke="#E2E8F0" stroke-opacity="0.55" stroke-width="2" stroke-dasharray="8 8"/>`;
      strip += `<text x="${right + 10}" y="${top + 18}" font-family="${FONT}" font-size="16" font-weight="600" fill="${TXT2}" text-anchor="end">target ${fmtPace(tSlow)}</text></g>`;
    }
  }

  // ── Footer line ───────────────────────────────────────────────────────
  const foot = [`${(run.distance || 0).toFixed(2)} km`, fmtDur(run.duration || 0)];
  if (tMax != null) {
    const tMin = reps.map((p) => p.targetPaceMinSec).find((v) => v != null) ?? tMax;
    foot.push(`target ${fmtPace(tMin)}${tMin !== tMax ? `–${fmtPace(tMax)}` : ""} /km`);
  }
  if (run.avgHeartRate) foot.push(`avg ${run.avgHeartRate} bpm`);
  const footY = contentEnd - footH / 2 - (compact ? 0 : 6);
  const footer = `<text opacity="${easeOut(step(6.6, 0.6)).toFixed(3)}" x="${cx}" y="${footY}" font-family="${FONT}" font-size="${compact ? 18 : 22}" font-weight="500" fill="${TXT2}" text-anchor="middle" letter-spacing="0.5">${esc(foot.join("   ·   "))}</text>`;

  const defs = `<defs>
    <radialGradient id="srRep" cx="${cx}" cy="${cy}" r="${R + spikeMax}" gradientUnits="userSpaceOnUse">
      <stop offset="${(R / (R + spikeMax)).toFixed(3)}" stop-color="#00E5FF"/><stop offset="1" stop-color="#7C4DFF"/>
    </radialGradient>
    <radialGradient id="srGold" cx="${cx}" cy="${cy}" r="${R + spikeMax}" gradientUnits="userSpaceOnUse">
      <stop offset="${(R / (R + spikeMax)).toFixed(3)}" stop-color="#FFD600"/><stop offset="1" stop-color="#FF6B35"/>
    </radialGradient>
    <radialGradient id="srHalo" cx="${cx}" cy="${cy}" r="${R + spikeMax}" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#00E5FF" stop-opacity="0.10"/><stop offset="0.7" stop-color="#7C4DFF" stop-opacity="0.05"/><stop offset="1" stop-color="#0A0F1A" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="srRec" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#00E676"/><stop offset="1" stop-color="#00BFA5"/></linearGradient>
    <linearGradient id="srGauge" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#00E5FF"/><stop offset="1" stop-color="#00E676"/></linearGradient>
    <linearGradient id="srRepV" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#00E5FF"/><stop offset="1" stop-color="#7C4DFF"/></linearGradient>
    <linearGradient id="srGoldV" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#FFD600"/><stop offset="1" stop-color="#FF6B35"/></linearGradient>
    <filter id="srBigGlow" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="14"/></filter>
    <filter id="srGlow" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
  </defs>`;

  return `${defs}
    <rect width="${w}" height="${h}" fill="${BG}"/>
    ${head}
    ${ring}
    ${labels.join("")}
    ${centre}
    ${strip}
    ${stats}
    ${footer}`;
}
