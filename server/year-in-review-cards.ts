// Year in Review cards (share templates "year-review", "year-highlights", "year-badges",
// "year-habits"; data from year-in-review.ts). Dark, like Badges & Awards. Each card lays out
// for 9:16, 4:5 and 1:1 and stops above the brand banner the share renderer adds.
import type { YearInReview } from "./year-in-review";
import { BADGE_ICON_SVG } from "./badge-icons";
import { buildMedalSvg, shareFont as FONT, escSvg as esc, LOGO_ZONE_H } from "./share-image-service";

const BG = "#070B14", TXT = "#F1F5F9", TXT2 = "#94A3B8", BDR = "rgba(255,255,255,0.10)", CARD = "rgba(255,255,255,0.045)";
const CYAN = "#00D4FF", GREEN = "#00E676", ORANGE = "#FF8A3D", GOLD = "#FFD54F", VIOLET = "#A78BFA";
const MONTHS = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const n0 = (v: number) => Math.round(v).toLocaleString("en-GB");
const n1 = (v: number) => v >= 100 ? n0(v) : v.toFixed(1);
const shortDate = (ymd: string) => `${+ymd.slice(8, 10)} ${MONTH_NAMES[+ymd.slice(5, 7) - 1]}`;
function clock(sec: number): string {
  const s = Math.round(sec), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}
const hours = (sec: number) => sec >= 36000 ? n0(sec / 3600) : (sec / 3600).toFixed(1);

interface Frame { w: number; h: number; cx: number; top: number; end: number; tall: boolean; square: boolean }
function frame(w: number, h: number): Frame {
  return { w, h, cx: w / 2, top: h / w > 1.5 ? 96 : 64, end: h - LOGO_ZONE_H - 50, tall: h / w > 1.5, square: h / w < 1.1 };
}

function background(f: Frame, accent: string, id: string): string {
  return `<rect width="${f.w}" height="${f.h}" fill="${BG}"/>
    <defs>
      <radialGradient id="${id}a" cx="15%" cy="8%" r="70%"><stop offset="0%" stop-color="${accent}" stop-opacity="0.22"/><stop offset="100%" stop-color="${accent}" stop-opacity="0"/></radialGradient>
      <radialGradient id="${id}b" cx="95%" cy="70%" r="60%"><stop offset="0%" stop-color="${VIOLET}" stop-opacity="0.10"/><stop offset="100%" stop-color="${VIOLET}" stop-opacity="0"/></radialGradient>
      <linearGradient id="${id}g" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="${CYAN}"/><stop offset="100%" stop-color="${GREEN}"/></linearGradient>
    </defs>
    <rect width="${f.w}" height="${f.h}" fill="url(#${id}a)"/><rect width="${f.w}" height="${f.h}" fill="url(#${id}b)"/>`;
}

/** Name line + kicker; returns the next y. */
function header(f: Frame, y: York, userName: string | undefined, kicker: string, accent: string): number {
  let s = "";
  let yy = f.top;
  if (userName) { s += `<text x="${f.cx}" y="${yy}" font-family="${FONT}" font-size="19" font-weight="600" fill="${TXT2}" text-anchor="middle">${esc(userName)}</text>`; yy += f.square ? 46 : 58; }
  s += `<text x="${f.cx}" y="${yy}" font-family="${FONT}" font-size="${f.square ? 24 : 28}" font-weight="800" fill="${accent}" text-anchor="middle" letter-spacing="7">${esc(kicker)}</text>`;
  y.svg += s;
  return yy + (f.square ? 26 : 40);
}
interface York { svg: string }

const yearLabel = (d: YearInReview) => d.inProgress ? `${d.year} SO FAR` : String(d.year);

function noData(f: Frame, y: number, d: YearInReview): string {
  return `<text x="${f.cx}" y="${(y + f.end) / 2}" font-family="${FONT}" font-size="30" font-weight="700" fill="${TXT}" text-anchor="middle">No runs recorded in ${d.year} yet</text>
    <text x="${f.cx}" y="${(y + f.end) / 2 + 44}" font-family="${FONT}" font-size="21" fill="${TXT2}" text-anchor="middle">Your year starts with the next one</text>`;
}

// ── Card 1: the year ───────────────────────────────────────────────
export function buildYearReviewSvg(w: number, h: number, d: YearInReview, userName?: string): string {
  const f = frame(w, h);
  const o: York = { svg: background(f, CYAN, "yr") };
  let y = header(f, o, userName, `YOUR ${yearLabel(d)}`, CYAN);
  if (!d.activities) return o.svg + noData(f, y, d);

  // Hero: kilometres
  const heroFs = f.tall ? 230 : f.square ? 150 : 180;
  y += heroFs * 0.82;
  o.svg += `<text x="${f.cx}" y="${y}" font-family="${FONT}" font-size="${heroFs}" font-weight="900" fill="url(#yrg)" text-anchor="middle" letter-spacing="-6">${n0(d.km)}</text>`;
  y += f.square ? 44 : 60;
  o.svg += `<text x="${f.cx}" y="${y}" font-family="${FONT}" font-size="${f.square ? 22 : 26}" font-weight="800" fill="${TXT}" text-anchor="middle" letter-spacing="8">KILOMETRES</text>`;
  const marathons = d.km / 42.195;
  if (marathons >= 1) {
    y += f.square ? 38 : 50;
    o.svg += `<text x="${f.cx}" y="${y}" font-family="${FONT}" font-size="${f.square ? 19 : 22}" fill="${TXT2}" text-anchor="middle">That's ${marathons >= 10 ? n0(marathons) : marathons.toFixed(1)} marathons back to back</text>`;
  }

  // Three tiles
  y += f.square ? 36 : 60;
  const tileH = f.square ? 120 : f.tall ? 200 : 160, gap = 20, tw = (w - 120 - gap * 2) / 3;
  const climbNote = d.climbM >= 8849 ? `${(d.climbM / 8849).toFixed(1)}× Everest` : d.climbM >= 330 ? `${(d.climbM / 330).toFixed(1)}× Eiffel Tower` : "";
  const tiles: Array<[string, string, string]> = [
    [d.walks && d.runs ? "RUNS & WALKS" : d.walks ? "WALKS" : "RUNS", n0(d.activities), d.planSessions ? `${n0(d.planSessions)} plan sessions` : ""],
    ["HOURS", hours(d.seconds), ""],
    ["CLIMBED", `${n0(d.climbM)} m`, climbNote],
  ];
  tiles.forEach(([l, v, note], i) => {
    const x = 60 + i * (tw + gap);
    o.svg += `<rect x="${x}" y="${y}" width="${tw}" height="${tileH}" rx="22" fill="${CARD}" stroke="${BDR}"/>`;
    o.svg += `<text x="${x + tw / 2}" y="${y + (f.tall ? 44 : 36)}" font-family="${FONT}" font-size="${f.tall ? 16 : 14}" font-weight="700" fill="${TXT2}" text-anchor="middle" letter-spacing="2.5">${esc(l)}</text>`;
    o.svg += `<text x="${x + tw / 2}" y="${y + (note ? tileH - 46 : tileH - 32)}" font-family="${FONT}" font-size="${f.square ? 40 : f.tall ? 64 : 52}" font-weight="900" fill="${TXT}" text-anchor="middle">${esc(v)}</text>`;
    if (note) o.svg += `<text x="${x + tw / 2}" y="${y + tileH - 16}" font-family="${FONT}" font-size="${f.tall ? 17 : 15}" font-weight="600" fill="${CYAN}" text-anchor="middle">${esc(note)}</text>`;
  });
  y += tileH + (f.square ? 30 : f.tall ? 90 : 56);

  // Month bars
  const chartTop = y + 30, chartBottom = f.end - 34;
  const chartH = chartBottom - chartTop;
  if (chartH > 90) {
    o.svg += `<text x="60" y="${y + 8}" font-family="${FONT}" font-size="15" font-weight="700" fill="${TXT2}" letter-spacing="2.5">KM BY MONTH</text>`;
    const max = Math.max(...d.monthKm, 1);
    const best = d.monthKm.indexOf(max);
    const slot = (w - 120) / 12, bw = slot * 0.62;
    d.monthKm.forEach((v, i) => {
      const bx = 60 + slot * i + (slot - bw) / 2;
      const bh = v > 0 ? Math.max(6, (v / max) * (chartH - 30)) : 3;
      const top = chartBottom - bh;
      o.svg += `<rect x="${bx}" y="${top}" width="${bw}" height="${bh}" rx="${Math.min(10, bw / 3)}" fill="${i === best ? "url(#yrg)" : "rgba(255,255,255,0.16)"}"/>`;
      if (i === best) o.svg += `<text x="${bx + bw / 2}" y="${top - 10}" font-family="${FONT}" font-size="17" font-weight="800" fill="${TXT}" text-anchor="middle">${n0(v)}</text>`;
      o.svg += `<text x="${bx + bw / 2}" y="${chartBottom + 28}" font-family="${FONT}" font-size="16" font-weight="700" fill="${i === best ? TXT : TXT2}" text-anchor="middle">${MONTHS[i]}</text>`;
    });
  }
  return o.svg;
}

// ── Card 2: highlights ─────────────────────────────────────────────
export function buildYearHighlightsSvg(w: number, h: number, d: YearInReview, userName?: string): string {
  const f = frame(w, h);
  const o: York = { svg: background(f, ORANGE, "yh") };
  let y = header(f, o, userName, `${d.year} HIGHLIGHTS`, ORANGE);
  if (!d.activities) return o.svg + noData(f, y, d);

  type Row = { icon: string; color: string; label: string; value: string; note: string };
  const rows: Row[] = [];
  if (d.longest) rows.push({ icon: "road", color: CYAN, label: "LONGEST RUN", value: `${n1(d.longest.km)} km`, note: shortDate(d.longest.date) });
  for (const b of d.bests) rows.push({ icon: "stopwatch", color: GREEN, label: `FASTEST ${b.label.toUpperCase()}`, value: clock(b.seconds), note: shortDate(b.date) });
  if (d.biggestClimb && d.biggestClimb.m >= 20) rows.push({ icon: "mountain", color: ORANGE, label: "BIGGEST CLIMB", value: `${n0(d.biggestClimb.m)} m`, note: shortDate(d.biggestClimb.date) });
  if (d.bestWeekKm > 0) rows.push({ icon: "calendar", color: VIOLET, label: "BIGGEST WEEK", value: `${n1(d.bestWeekKm)} km`, note: "" });
  if (d.bestWeekStreak >= 2) rows.push({ icon: "flame", color: GOLD, label: "LONGEST STREAK", value: `${d.bestWeekStreak} weeks`, note: "a run every week" });

  y += f.square ? 10 : 30;
  const avail = f.end - y;
  const rowH = Math.min(f.tall ? 200 : 128, avail / Math.max(rows.length, 1));
  const shown = rows.slice(0, Math.floor(avail / Math.max(rowH, 96)));
  const used = shown.length * rowH;
  y += Math.max(0, (avail - used) / 2);
  for (const r of shown) {
    const bh = rowH - 18, iy = y + bh / 2;
    const iconR = Math.min(34, bh * 0.32), sc = (iconR * 1.1) / 24;
    o.svg += `<rect x="60" y="${y}" width="${w - 120}" height="${bh}" rx="24" fill="${CARD}" stroke="${BDR}"/>`;
    o.svg += `<circle cx="${60 + 28 + iconR}" cy="${iy}" r="${iconR}" fill="${r.color}" fill-opacity="0.14"/>`;
    o.svg += `<g transform="translate(${60 + 28 + iconR - 12 * sc},${iy - 12 * sc}) scale(${sc.toFixed(3)})" fill="none" stroke="${r.color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${BADGE_ICON_SVG[r.icon] ?? BADGE_ICON_SVG.trophy}</g>`;
    const tx = 60 + 28 + iconR * 2 + 26;
    const vFs = Math.min(f.tall ? 54 : 44, bh * 0.42);
    o.svg += `<text x="${tx}" y="${iy - vFs * 0.22}" font-family="${FONT}" font-size="15" font-weight="700" fill="${TXT2}" letter-spacing="2.5">${esc(r.label)}</text>`;
    o.svg += `<text x="${tx}" y="${iy + vFs * 0.78}" font-family="${FONT}" font-size="${vFs}" font-weight="900" fill="${TXT}">${esc(r.value)}</text>`;
    if (r.note) o.svg += `<text x="${w - 60 - 30}" y="${iy + 8}" font-family="${FONT}" font-size="19" font-weight="600" fill="${TXT2}" text-anchor="end">${esc(r.note)}</text>`;
    y += rowH;
  }
  return o.svg;
}

// ── Card 3: badges ─────────────────────────────────────────────────
const TIER_RANK: Record<string, number> = { legendary: 5, platinum: 4, gold: 3, silver: 2, bronze: 1 };
export function buildYearBadgesSvg(w: number, h: number, d: YearInReview, userName?: string): string {
  const f = frame(w, h);
  const o: York = { svg: background(f, GOLD, "yb") };
  let y = header(f, o, userName, `${d.year} BADGES`, GOLD);
  if (!d.badges.length) return o.svg + `<text x="${f.cx}" y="${(y + f.end) / 2}" font-family="${FONT}" font-size="28" font-weight="700" fill="${TXT}" text-anchor="middle">Your first badge is one run away</text>`;

  const heroFs = f.tall ? 190 : f.square ? 120 : 150;
  y += heroFs * 0.8;
  o.svg += `<text x="${f.cx}" y="${y}" font-family="${FONT}" font-size="${heroFs}" font-weight="900" fill="${GOLD}" text-anchor="middle" letter-spacing="-4">${d.badges.length}</text>`;
  y += f.square ? 42 : 56;
  o.svg += `<text x="${f.cx}" y="${y}" font-family="${FONT}" font-size="${f.square ? 20 : 24}" font-weight="800" fill="${TXT}" text-anchor="middle" letter-spacing="6">${d.badges.length === 1 ? "BADGE" : "BADGES"} EARNED  ·  ${n0(d.badgePoints)} POINTS</text>`;
  y += f.square ? 30 : 60;

  const top = [...d.badges].sort((a, b) => (TIER_RANK[b.tier] ?? 0) - (TIER_RANK[a.tier] ?? 0) || b.date.localeCompare(a.date));
  const cols = f.tall ? 3 : 4, maxRows = f.tall ? 4 : f.square ? 2 : 2;
  const list = top.slice(0, cols * maxRows);
  const rows = Math.ceil(list.length / cols);
  const cellW = (w - 80) / cols;
  const avail = f.end - y;
  const cellH = Math.min(cellW * 1.15, avail / Math.max(rows, 1));
  const mr = Math.min(cellW * 0.3, cellH * 0.3);
  const startY = y + Math.max(0, (avail - cellH * rows) / 2);
  list.forEach((bd, i) => {
    const col = i % cols, row = Math.floor(i / cols);
    const rowCount = Math.min(cols, list.length - row * cols);
    const mx = 40 + (cols - rowCount) * cellW / 2 + cellW * col + cellW / 2, my = startY + cellH * row + mr + 6;
    o.svg += buildMedalSvg(mx, my, mr, bd.tier, bd.icon);
    o.svg += `<text x="${mx}" y="${my + mr + 30}" font-family="${FONT}" font-size="17" font-weight="700" fill="${TXT}" text-anchor="middle">${esc(bd.name.length > 18 ? bd.name.slice(0, 17) + "…" : bd.name)}</text>`;
  });
  if (top.length > list.length) {
    o.svg += `<text x="${f.cx}" y="${f.end}" font-family="${FONT}" font-size="18" font-weight="600" fill="${TXT2}" text-anchor="middle">+ ${top.length - list.length} more</text>`;
  }
  return o.svg;
}

// ── Card 4: habits ─────────────────────────────────────────────────
export function buildYearHabitsSvg(w: number, h: number, d: YearInReview, userName?: string): string {
  const f = frame(w, h);
  const o: York = { svg: background(f, VIOLET, "yh4") };
  let y = header(f, o, userName, `HOW YOU RAN ${d.year}`, VIOLET);
  if (!d.activities) return o.svg + noData(f, y, d);

  // Week grid: one cell per week of the year so far.
  y += f.square ? 6 : 24;
  o.svg += `<text x="60" y="${y}" font-family="${FONT}" font-size="15" font-weight="700" fill="${TXT2}" letter-spacing="2.5">ACTIVE WEEKS</text>`;
  o.svg += `<text x="${w - 60}" y="${y}" font-family="${FONT}" font-size="22" font-weight="900" fill="${TXT}" text-anchor="end">${d.activeWeeks}<tspan dx="8" fill="${TXT2}" font-weight="700">/ ${d.weeksSoFar}</tspan></text>`;
  y += 22;
  const per = f.square ? 27 : 14, cg = f.square ? 6 : 8, cell = (w - 120 - cg * (per - 1)) / per;
  const gridRows = Math.ceil(53 / per);
  const cellH = f.square ? Math.min(cell, 30) : f.tall ? Math.min(cell, 70) : Math.min(cell, 50);
  for (let i = 0; i < 53; i++) {
    const cx = 60 + (i % per) * (cell + cg), cy = y + Math.floor(i / per) * (cellH + cg);
    const fill = i < d.weekActive.length ? (d.weekActive[i] ? `url(#yh4g)` : "rgba(255,255,255,0.08)") : "rgba(255,255,255,0.03)";
    o.svg += `<rect x="${cx}" y="${cy}" width="${cell}" height="${cellH}" rx="${Math.min(10, cellH / 3)}" fill="${fill}"/>`;
  }
  y += gridRows * (cellH + cg) + (f.square ? 40 : f.tall ? 90 : 64);

  // Favourite day
  const maxDay = Math.max(...d.weekdayCount, 1), fav = d.weekdayCount.indexOf(maxDay);
  o.svg += `<text x="60" y="${y}" font-family="${FONT}" font-size="15" font-weight="700" fill="${TXT2}" letter-spacing="2.5">FAVOURITE DAY</text>`;
  o.svg += `<text x="${w - 60}" y="${y}" font-family="${FONT}" font-size="22" font-weight="900" fill="${TXT}" text-anchor="end">${DAYS[fav]}</text>`;
  y += 22;
  const dayH = f.tall ? 330 : f.square ? 110 : 170, slot = (w - 120) / 7, bw = slot * 0.6;
  DAYS.forEach((dn, i) => {
    const v = d.weekdayCount[i], bh = v ? Math.max(6, (v / maxDay) * (dayH - 10)) : 3;
    const bx = 60 + slot * i + (slot - bw) / 2;
    o.svg += `<rect x="${bx}" y="${y + dayH - bh}" width="${bw}" height="${bh}" rx="10" fill="${i === fav ? VIOLET : "rgba(255,255,255,0.16)"}"/>`;
    o.svg += `<text x="${bx + bw / 2}" y="${y + dayH + 28}" font-family="${FONT}" font-size="16" font-weight="700" fill="${i === fav ? TXT : TXT2}" text-anchor="middle">${dn}</text>`;
  });
  y += dayH + (f.square ? 70 : f.tall ? 120 : 90);

  // Time of day + go-to route, as two lines
  const known = d.timeOfDay.reduce((s, t) => s + t.count, 0);
  const lines: Array<[string, string]> = [];
  if (known >= 3) {
    const t = [...d.timeOfDay].sort((a, b) => b.count - a.count)[0];
    lines.push(["YOU'RE A", `${t.label === "Midday" ? "Lunchtime" : t.label} runner`]);
  }
  if (d.favouriteRoute) lines.push(["YOUR GO-TO ROUTE", `${d.favouriteRoute.name} · ${d.favouriteRoute.count}×`]);
  for (const [l, v] of lines) {
    if (y + 60 > f.end) break;
    o.svg += `<rect x="60" y="${y - 40}" width="${w - 120}" height="${f.square ? 76 : 92}" rx="22" fill="${CARD}" stroke="${BDR}"/>`;
    o.svg += `<text x="90" y="${y + (f.square ? 6 : 14)}" font-family="${FONT}" font-size="15" font-weight="700" fill="${TXT2}" letter-spacing="2.5">${esc(l)}</text>`;
    const vv = v.length > 30 ? v.slice(0, 29) + "…" : v;
    o.svg += `<text x="${w - 90}" y="${y + (f.square ? 10 : 18)}" font-family="${FONT}" font-size="${f.square ? 24 : 28}" font-weight="900" fill="${TXT}" text-anchor="end">${esc(vv)}</text>`;
    y += f.square ? 92 : 116;
  }
  return o.svg;
}
