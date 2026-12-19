/**
 * "Hill Repeats" share image and video (2026-12-19, Daniel: "a share image and video design for hill
 * repeats").
 *
 * Every rep is a summit in a mountain range: the peak's height is the metres that rep climbed, its
 * slopes are coloured by grade in the coach's 3 / 6 / 10 % vocabulary, and the time it took sits on
 * a flag at the top (the fastest climb's flag is gold). Under the range: total climbed on the reps,
 * the steepest rep's grade, and the fastest climb. The tall story format adds a "climb by climb"
 * row of times. Animated: the peaks rise one after another while a light climbs each to its summit,
 * the flag pops up, then the stats count up.
 *
 * Built from runs.session_phases (each "work" phase is a climb) plus the GPS track's altitude for
 * how far each rep climbed. Without usable altitude the peaks are drawn at one height and the
 * grade/metres are left out; the times still tell the story.
 */
import type { RunDataForImage, SessionPhase } from "./share-image-service";

const FONT = `'SF Pro Display', 'Inter', 'Helvetica Neue', Arial, sans-serif`;
const BG = "#0A0F1A", TXT = "#F1F5F9", TXT2 = "#94A3B8", TXT3 = "#64748B";
const LOGO_ZONE_H = 185;

export const HILL_REPEATS_ANIM_SECONDS = 8.5;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const easeOut = (x: number) => 1 - Math.pow(1 - clamp01(x), 3);
const easeInOut = (x: number) => 0.5 - 0.5 * Math.cos(Math.PI * clamp01(x));
const easeOutBack = (x: number) => { const c = 1.7, u = clamp01(x) - 1; return 1 + (c + 1) * u * u * u + c * u * u; };
const fmtDur = (sec: number) => {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.round(sec % 60);
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
};

/** Grade colours, the coach's 3 / 6 / 10 % vocabulary (same as the Hill Profile template). */
function gradeColour(g: number): string {
  const a = Math.abs(g);
  return a < 3 ? "#00E676" : a < 6 ? "#FFD600" : a < 10 ? "#FF6B35" : "#FF5252";
}

export interface HillRep { n: number; secs: number; metres: number; climbM: number | null; grade: number | null }

/**
 * Cumulative distance, seconds from the first point and altitude along the track, altitude
 * smoothed over ±25 m. Timestamps may be epoch ms, a watch's own ms clock or ISO strings: only
 * differences are used, so all three work.
 */
function altitudeProfile(run: RunDataForImage): { d: number[]; s: number[]; alt: number[] } | null {
  const track = (run.gpsTrack || []).filter((p) => typeof p.lat === "number" && typeof p.lng === "number");
  const R = 6371000, rad = Math.PI / 180;
  const d: number[] = [], s: number[] = [], raw: (number | null)[] = [];
  let cum = 0;
  const ts = track.map((p: any) => typeof p.timestamp === "string" ? Date.parse(p.timestamp) : Number(p.timestamp));
  const t0 = ts.find((x) => Number.isFinite(x)) ?? NaN;
  for (let i = 0; i < track.length; i++) {
    const p = track[i];
    s.push(Number.isFinite(ts[i]) && Number.isFinite(t0) ? (ts[i] - t0) / 1000 : NaN);
    if (d.length) {
      const q = track[i - 1];
      const dLa = (p.lat - q.lat) * rad, dLo = (p.lng - q.lng) * rad;
      const x = Math.sin(dLa / 2) ** 2 + Math.cos(q.lat * rad) * Math.cos(p.lat * rad) * Math.sin(dLo / 2) ** 2;
      cum += 2 * R * Math.asin(Math.sqrt(x));
    }
    d.push(cum);
    const a = p.elevation ?? p.altitude ?? p.alt;
    raw.push(typeof a === "number" && Number.isFinite(a) ? a : null);
  }
  if (d.length < 20 || raw.filter((a) => a != null).length < d.length * 0.8) return null;
  const alt: number[] = new Array(d.length);
  let lo = 0, hi = 0, sum = 0, n = 0;
  for (let i = 0; i < d.length; i++) {
    while (hi < d.length && d[hi] <= d[i] + 25) { if (raw[hi] != null) { sum += raw[hi]!; n++; } hi++; }
    while (d[lo] < d[i] - 25) { if (raw[lo] != null) { sum -= raw[lo]!; n--; } lo++; }
    alt[i] = n ? sum / n : (i ? alt[i - 1] : 0);
  }
  // A track stamped in seconds rather than ms reads ~1000× short: rescale against the duration.
  const span = s[s.length - 1];
  if (Number.isFinite(span) && run.duration > 0 && span > 0 && span < run.duration / 100) for (let i = 0; i < s.length; i++) s[i] *= 1000;
  return { d, s, alt };
}

/** The climbs: one per rep, with how far it rose (track altitude over the rep's metres). */
export function hillReps(run: RunDataForImage): HillRep[] {
  const reps = (run.sessionPhases || []).filter((p: SessionPhase) => p.kind === "work" && p.endSec > p.startSec && p.endM > p.startM)
    .sort((a, b) => a.startSec - b.startSec);
  const prof = altitudeProfile(run);
  // Reps are found on the track by time (the phases' seconds and the track's clock agree; their
  // metres can drift apart over a session). Without usable timestamps, by distance.
  const byTime = !!prof && prof.s.every((x) => Number.isFinite(x)) && Math.abs(prof.s[prof.s.length - 1] / Math.max(1, run.duration) - 1) < 0.25;
  const altAt = (sec: number, m: number) => {
    if (!prof) return null;
    const xs = byTime ? prof.s : prof.d, x = byTime ? sec : m;
    let lo = 0, hi = xs.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (xs[mid] <= x) lo = mid; else hi = mid; }
    return prof.alt[lo];
  };
  return reps.map((p, i) => {
    const metres = p.endM - p.startM;
    const a0 = altAt(p.startSec, p.startM), a1 = altAt(p.endSec, p.endM);
    const climbM = a0 != null && a1 != null ? a1 - a0 : null;
    // Only a real climb gets a grade: GPS altitude noise on a short rep can read as a few metres down.
    const ok = climbM != null && metres >= 40 && climbM > 0.5;
    return { n: i + 1, secs: p.endSec - p.startSec, metres, climbM: ok ? climbM : null, grade: ok ? (climbM! / metres) * 100 : null };
  });
}

/**
 * @param t seconds into the animation; undefined draws the finished image.
 *   0–0.6 s header and ground · 0.6–5.6 s the peaks rise in turn, a light climbing each to its
 *   summit, then its flag pops up with the time · 5.4–7 s stats count up · hold, fastest flag glowing.
 */
export function buildHillRepeatsSvg(w: number, h: number, run: RunDataForImage, userName?: string, dateLine?: string, t?: number): string {
  const still = t == null || t >= HILL_REPEATS_ANIM_SECONDS;
  const T = still ? HILL_REPEATS_ANIM_SECONDS : t!;
  const step = (t0: number, d: number) => still ? 1 : clamp01((T - t0) / d);
  const reps = hillReps(run);
  const n = Math.max(1, reps.length);
  const cx = w / 2;
  const contentEnd = h - LOGO_ZONE_H;
  const compact = h <= 1100;
  const tall = h >= 1500;

  // ── Header ────────────────────────────────────────────────────────────
  let y = compact ? 50 : 70;
  let head = `<text x="${cx}" y="${y}" font-family="${FONT}" font-size="${compact ? 20 : 24}" font-weight="800" fill="#FF6B35" text-anchor="middle" letter-spacing="6">HILL REPEATS</text>`;
  y += compact ? 34 : 46;
  const who = [userName, dateLine].filter(Boolean).join("  ·  ");
  if (who) head += `<text x="${cx}" y="${y}" font-family="${FONT}" font-size="${compact ? 20 : 24}" font-weight="500" fill="${TXT2}" text-anchor="middle">${esc(who)}</text>`;
  const headerEnd = y + (compact ? 20 : 34);
  head = `<g opacity="${easeOut(step(0, 0.5)).toFixed(3)}">${head}</g>`;

  // The set, large: "6 hills" / "6 × 90 s" etc.
  const secsAll = reps.map((r) => r.secs);
  const avgSecs = secsAll.reduce((a, b) => a + b, 0) / n;
  const sameTime = reps.length > 1 && Math.max(...secsAll) - Math.min(...secsAll) <= 0.12 * avgSecs;
  const metresAll = reps.map((r) => r.metres);
  const avgM = metresAll.reduce((a, b) => a + b, 0) / n;
  const sameDist = reps.length > 1 && Math.max(...metresAll) - Math.min(...metresAll) <= 0.1 * avgM;
  const setText = `${reps.length} × ${sameDist && !sameTime ? `${Math.round(avgM / 10) * 10} m` : avgSecs >= 90 ? `${Math.round(avgSecs / 30) / 2} min` : `${Math.round(avgSecs / 5) * 5} s`}`;
  const setSize = compact ? 54 : 72;
  const setY = headerEnd + setSize * 0.85;
  const setSvg = `<text x="${cx}" y="${setY}" font-family="${FONT}" font-size="${setSize}" font-weight="800" fill="${TXT}" text-anchor="middle" opacity="${easeOut(step(0.3, 0.5)).toFixed(3)}">${esc(setText)}</text>`;

  // ── Layout below the range ────────────────────────────────────────────
  const statsH = compact ? 170 : 230;
  const footH = compact ? 44 : 64;
  const statsTop = contentEnd - footH - statsH;
  const stripH = tall ? 210 : 0;
  const rangeTop = setY + (compact ? 70 : 130);
  const ground = statsTop - stripH - (compact ? 56 : 80);
  // Peaks no taller than ~1.3× their base, so they read as hills, not spikes.
  const maxPeakH = Math.min(ground - rangeTop, w * 0.62);

  // ── The range ─────────────────────────────────────────────────────────
  const climbs = reps.map((r) => r.climbM);
  const hasClimb = climbs.every((c) => c != null) && reps.length > 0;
  const maxClimb = hasClimb ? Math.max(...(climbs as number[])) : 1;
  const fastest = reps.length ? Math.min(...reps.map((r) => r.secs)) : 0;
  const left = 70, right = w - 70;
  const slot = (right - left) / n;
  const halfBase = Math.min(slot * 0.78, slot / 2 + 60);   // peaks overlap a little, like a ridge
  const RISE_START = 0.6, RISE_EACH = Math.min(1.0, 5.0 / n);
  const riseAt = (i: number) => RISE_START + i * RISE_EACH;
  const RISE = Math.min(0.9, RISE_EACH * 1.6);

  let range = "", flags = "", glow = "";
  // Ground line.
  const groundIn = easeOut(step(0.15, 0.5));
  range += `<line x1="${left - 40}" y1="${ground}" x2="${right + 40}" y2="${ground}" stroke="#1E293B" stroke-width="3" opacity="${groundIn.toFixed(3)}"/>`;
  const defsPeaks: string[] = [];
  reps.forEach((r, i) => {
    const k = still ? 1 : easeInOut((T - riseAt(i)) / RISE);
    if (k <= 0) return;
    const peakH = hasClimb ? maxPeakH * (0.35 + 0.65 * (r.climbM! / maxClimb)) : maxPeakH * 0.75;
    const px = left + slot * (i + 0.5);
    const top = ground - peakH;
    const isFast = r.secs === fastest;
    const col = r.grade != null ? gradeColour(r.grade) : isFast ? "#FFD600" : "#00E5FF";
    const gid = `hrPk${i}`;
    defsPeaks.push(`<linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${col}" stop-opacity="0.95"/><stop offset="0.55" stop-color="${col}" stop-opacity="0.35"/><stop offset="1" stop-color="${col}" stop-opacity="0.04"/></linearGradient>`);
    // A gently curved peak: the slopes bow inward a little near the top.
    const xl = px - halfBase, xr = px + halfBase;
    const d = `M${xl.toFixed(1)},${ground} C${(px - halfBase * 0.45).toFixed(1)},${ground} ${(px - halfBase * 0.18).toFixed(1)},${top.toFixed(1)} ${px.toFixed(1)},${top.toFixed(1)} C${(px + halfBase * 0.18).toFixed(1)},${top.toFixed(1)} ${(px + halfBase * 0.45).toFixed(1)},${ground} ${xr.toFixed(1)},${ground} Z`;
    // Rising: the peak grows up out of the ground.
    const sy = Math.max(0.001, k);
    range += `<g transform="translate(0 ${ground}) scale(1 ${sy.toFixed(4)}) translate(0 ${-ground})">`;
    range += `<path d="${d}" fill="url(#${gid})"/>`;
    range += `<path d="${d.replace(/ Z$/, "")}" fill="none" stroke="${isFast ? "#FFD600" : col}" stroke-width="${compact ? 3 : 4}" stroke-linejoin="round" filter="url(#hrGlow)"/>`;
    range += `</g>`;
    // The climber: a light running up the left slope while the peak finishes rising.
    const climbK = still ? 1 : clamp01((T - riseAt(i) - RISE * 0.35) / (RISE * 0.65));
    if (!still && climbK > 0 && climbK < 1) {
      // Bezier for the left slope, at parameter u.
      const u = climbK;
      const bx = (1 - u) ** 3 * xl + 3 * (1 - u) ** 2 * u * (px - halfBase * 0.45) + 3 * (1 - u) * u * u * (px - halfBase * 0.18) + u ** 3 * px;
      const topNow = ground - peakH * sy;
      const by = (1 - u) ** 3 * ground + 3 * (1 - u) ** 2 * u * ground + 3 * (1 - u) * u * u * topNow + u ** 3 * topNow;
      glow += `<circle cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" r="${compact ? 14 : 18}" fill="#FFFFFF" opacity="0.35" filter="url(#hrBigGlow)"/>`;
      glow += `<circle cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" r="${compact ? 6 : 8}" fill="#FFFFFF"/>`;
    }
    // Summit flag with the time, popping up once the climber reaches the top.
    const f = still ? 1 : easeOutBack((T - riseAt(i) - RISE) / 0.4);
    if (f > 0) {
      const poleH = (compact ? 44 : 60) * Math.min(1, f);
      const fc = isFast ? "#FFD600" : TXT;
      flags += `<line x1="${px}" y1="${top}" x2="${px}" y2="${(top - poleH).toFixed(1)}" stroke="${fc}" stroke-width="3" stroke-linecap="round"/>`;
      const fw = compact ? 24 : 30, fh = compact ? 16 : 20;
      flags += `<path d="M${px},${(top - poleH).toFixed(1)} l${(fw * f).toFixed(1)},${(fh / 2).toFixed(1)} l${(-fw * f).toFixed(1)},${(fh / 2).toFixed(1)} Z" fill="${isFast ? "#FFD600" : col}"/>`;
      const fs = slot < 80 ? (compact ? 16 : 19) : (compact ? 20 : 26);
      flags += `<text x="${px}" y="${(top - poleH - 12).toFixed(1)}" font-family="${FONT}" font-size="${fs}" font-weight="800" fill="${fc}" text-anchor="middle" opacity="${clamp01(f).toFixed(3)}">${fmtDur(r.secs)}</text>`;
      if (isFast && !still && T > 7) {
        const pulse = 0.5 + 0.5 * Math.sin((T - 7) * 3);
        flags += `<circle cx="${px}" cy="${(top - poleH / 2).toFixed(1)}" r="${compact ? 30 : 40}" fill="#FFD600" opacity="${(0.08 + 0.18 * pulse).toFixed(3)}" filter="url(#hrBigGlow)"/>`;
      }
      // Under the ground: rep number and grade.
      const labelOp = clamp01(f);
      flags += `<text x="${px}" y="${ground + (compact ? 26 : 34)}" font-family="${FONT}" font-size="${compact ? 15 : 18}" font-weight="700" fill="${TXT3}" text-anchor="middle" opacity="${labelOp.toFixed(3)}">${r.n}</text>`;
      if (r.grade != null && slot >= 60) {
        flags += `<text x="${px}" y="${ground + (compact ? 46 : 60)}" font-family="${FONT}" font-size="${compact ? 14 : 17}" font-weight="700" fill="${gradeColour(r.grade)}" text-anchor="middle" opacity="${labelOp.toFixed(3)}">${Math.round(r.grade)}%</text>`;
      }
    }
  });

  // ── Climb by climb (story format): each rep's metres and pace ────────
  let strip = "";
  if (tall && reps.length >= 2) {
    const top = statsTop - stripH + 6;
    const k = easeOut(step(5.2, 0.6));
    strip += `<g opacity="${k.toFixed(3)}">`;
    strip += `<text x="${cx}" y="${top + 18}" font-family="${FONT}" font-size="17" font-weight="700" fill="${TXT2}" text-anchor="middle" letter-spacing="3">CLIMB BY CLIMB</text>`;
    const rowY = top + 70;
    reps.forEach((r, i) => {
      const x = left + slot * (i + 0.5);
      const pace = r.metres > 0 ? r.secs / (r.metres / 1000) : 0;
      strip += `<text x="${x}" y="${rowY}" font-family="${FONT}" font-size="${n > 10 ? 15 : 20}" font-weight="700" fill="${r.secs === fastest ? "#FFD600" : TXT}" text-anchor="middle">${Math.round(r.metres)} m</text>`;
      if (pace >= 120 && pace <= 1800) strip += `<text x="${x}" y="${rowY + 30}" font-family="${FONT}" font-size="${n > 10 ? 13 : 16}" font-weight="500" fill="${TXT3}" text-anchor="middle">${fmtDur(pace)}/km</text>`;
      if (r.climbM != null) strip += `<text x="${x}" y="${rowY + 58}" font-family="${FONT}" font-size="${n > 10 ? 13 : 16}" font-weight="600" fill="${TXT2}" text-anchor="middle">+${Math.round(r.climbM)} m</text>`;
    });
    strip += `</g>`;
  }

  // ── Stats: total climbed · steepest · fastest climb ─────────────────
  const totalClimb = hasClimb ? (climbs as number[]).reduce((a, b) => a + b, 0) : null;
  const grades = reps.map((r) => r.grade).filter((g): g is number => g != null);
  const steepest = grades.length ? Math.max(...grades) : null;
  const colW = w / 3;
  const gy = statsTop + statsH * 0.42;
  const count = easeInOut(step(5.6, 1.2));
  let stats = "";
  const statIn = (i: number) => easeOut(step(5.4 + i * 0.25, 0.6));
  const stat = (x: number, label: string, value: string, unit: string, colour: string, i: number) => {
    const k = statIn(i);
    if (k <= 0) return;
    stats += `<g opacity="${k.toFixed(3)}" transform="translate(0 ${(24 * (1 - k)).toFixed(1)})">`;
    stats += `<text x="${x}" y="${gy - (compact ? 40 : 54)}" font-family="${FONT}" font-size="${compact ? 14 : 17}" font-weight="700" fill="${TXT2}" text-anchor="middle" letter-spacing="2">${esc(label)}</text>`;
    stats += `<text x="${x}" y="${gy + (compact ? 14 : 20)}" font-family="${FONT}" font-size="${compact ? 46 : 60}" font-weight="800" fill="${colour}" text-anchor="middle">${esc(value)}</text>`;
    stats += `<text x="${x}" y="${gy + (compact ? 42 : 56)}" font-family="${FONT}" font-size="${compact ? 15 : 19}" font-weight="500" fill="${TXT3}" text-anchor="middle">${esc(unit)}</text>`;
    stats += `</g>`;
  };
  if (totalClimb != null) stat(colW * 0.5, "CLIMBED ON REPS", `${Math.round(totalClimb * count)}`, "metres", "#FF6B35", 0);
  else stat(colW * 0.5, "HILLS", `${Math.round(reps.length * count)}`, "reps", "#FF6B35", 0);
  if (steepest != null) stat(colW * 1.5, "STEEPEST", `${Math.round(steepest * count)}%`, "average grade", gradeColour(steepest), 1);
  else stat(colW * 1.5, "TIME CLIMBING", fmtDur(reps.reduce((a, r) => a + r.secs, 0) * count), "min:sec", "#00E5FF", 1);
  stat(colW * 2.5, "FASTEST CLIMB", fmtDur(fastest * (still ? 1 : 0.6 + 0.4 * count)), `rep ${reps.find((r) => r.secs === fastest)?.n ?? ""}`, "#FFD600", 2);

  // ── Footer ────────────────────────────────────────────────────────────
  const foot = [`${(run.distance || 0).toFixed(2)} km`, fmtDur(run.duration || 0)];
  const range0 = typeof run.maxElevation === "number" && typeof run.minElevation === "number" ? run.maxElevation - run.minElevation : null;
  if (range0 != null && range0 >= 1) foot.push(`${Math.round(range0)} m elevation`);
  if (run.avgHeartRate) foot.push(`avg ${run.avgHeartRate} bpm`);
  const footY = contentEnd - footH / 2 - (compact ? 0 : 6);
  const footer = `<text opacity="${easeOut(step(6.4, 0.6)).toFixed(3)}" x="${cx}" y="${footY}" font-family="${FONT}" font-size="${compact ? 18 : 22}" font-weight="500" fill="${TXT2}" text-anchor="middle" letter-spacing="0.5">${esc(foot.join("   ·   "))}</text>`;

  // A sunrise glow behind the range.
  const defs = `<defs>
    ${defsPeaks.join("")}
    <radialGradient id="hrSun" cx="${cx}" cy="${ground}" r="${Math.max(w * 0.7, maxPeakH * 1.3)}" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#FF6B35" stop-opacity="0.16"/><stop offset="0.5" stop-color="#7C4DFF" stop-opacity="0.06"/><stop offset="1" stop-color="${BG}" stop-opacity="0"/>
    </radialGradient>
    <filter id="hrBigGlow" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="12"/></filter>
    <filter id="hrGlow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
  </defs>`;

  return `${defs}
    <rect width="${w}" height="${h}" fill="${BG}"/>
    <rect x="0" y="0" width="${w}" height="${contentEnd}" fill="url(#hrSun)" opacity="${groundIn.toFixed(3)}"/>
    ${head}
    ${setSvg}
    ${range}
    ${glow}
    ${flags}
    ${strip}
    ${stats}
    ${footer}`;
}
