/**
 * Badge showcase share cards (2026-12-19, Daniel: "being able to share recent badges, highlights,
 * rarest, hardest, all, Gold awards etc. will be so powerful on social media"). Opened from the
 * trophy cabinet (no run behind them): `GET /api/share/templates?badges=1`, then preview/generate/
 * video with `{templateId, badges: true}`.
 *
 *   badges-recent   the latest badges earned, newest first, each with its date
 *   badges-rarest   the ones fewest runners hold, with "N% of runners"
 *   badges-hardest  the highest tiers earned (legendary first), with tier and points
 *   badges-gold     everything gold, platinum and legendary
 *   badges-cabinet  the whole cabinet: earned / total, points, tier counts, the best medals
 *
 * Same look as the 2026 Badges card (dark, the apps' medal drawn by buildMedalSvg). Animated:
 * the count rolls up, then the medals land one by one.
 */
import { buildMedalSvg, shareFont as FONT, escSvg as esc, LOGO_ZONE_H } from "./share-image-service";

export const BADGE_SHOWCASE_IDS = ["badges-recent", "badges-rarest", "badges-hardest", "badges-gold", "badges-cabinet"] as const;
export type BadgeShowcaseId = typeof BADGE_SHOWCASE_IDS[number];
export const isBadgeShowcase = (id: string): id is BadgeShowcaseId => (BADGE_SHOWCASE_IDS as readonly string[]).includes(id);
export const BADGE_SHOWCASE_ANIM_SECONDS = 6.5;

export interface ShowcaseBadge { name: string; tier: string; icon: string; points: number; rarityPercent: number; earnedAt: string | null }
export interface BadgeShowcaseData {
  earned: ShowcaseBadge[];
  total: number;
  /** Runner's local "today", for "this week"-style wording (yyyy-mm-dd). */
  timezone?: string;
}

const BG = "#070B14", TXT = "#F1F5F9", TXT2 = "#94A3B8", GOLD = "#FFD54F", VIOLET = "#A78BFA";
const TIER_RANK: Record<string, number> = { legendary: 5, platinum: 4, gold: 3, silver: 2, bronze: 1 };
const TIER_LABEL: Record<string, string> = { legendary: "Legendary", platinum: "Platinum", gold: "Gold", silver: "Silver", bronze: "Bronze" };
const TIER_COLOUR: Record<string, string> = { legendary: "#FF6BD6", platinum: "#B8E3FF", gold: "#FFD54F", silver: "#D6DEE8", bronze: "#F0A86E" };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const easeOut = (x: number) => 1 - Math.pow(1 - clamp01(x), 3);
const easeInOut = (x: number) => 0.5 - 0.5 * Math.cos(Math.PI * clamp01(x));
const easeOutBack = (x: number) => { const c = 1.6, u = clamp01(x) - 1; return 1 + (c + 1) * u * u * u + c * u * u; };
const n0 = (v: number) => Math.round(v).toLocaleString("en-GB");
const fade = (k: number, body: string, dy = 16) => k <= 0 ? "" : k >= 1 ? body : `<g opacity="${k.toFixed(3)}" transform="translate(0 ${(dy * (1 - k)).toFixed(1)})">${body}</g>`;

function shortDate(iso: string | null, tz?: string): string {
  if (!iso) return "";
  try {
    const p = new Intl.DateTimeFormat("en-GB", { timeZone: tz || "UTC", day: "numeric", month: "numeric", year: "numeric" }).formatToParts(new Date(iso));
    const d = p.find((x) => x.type === "day")?.value, m = p.find((x) => x.type === "month")?.value;
    return d && m ? `${d} ${MONTHS[+m - 1]}` : "";
  } catch { return ""; }
}

const rarityText = (pct: number) => pct < 1 ? "Under 1% of runners" : `${Math.round(pct)}% of runners`;

/** The badges a card shows, in order, with the line under each. */
function pick(mode: BadgeShowcaseId, d: BadgeShowcaseData): Array<{ b: ShowcaseBadge; sub: string; subColour: string }> {
  const e = d.earned;
  const byTier = (a: ShowcaseBadge, b: ShowcaseBadge) => (TIER_RANK[b.tier] ?? 0) - (TIER_RANK[a.tier] ?? 0) || a.rarityPercent - b.rarityPercent;
  switch (mode) {
    case "badges-recent":
      return [...e].sort((a, b) => (b.earnedAt ?? "").localeCompare(a.earnedAt ?? "")).map((b) => ({ b, sub: shortDate(b.earnedAt, d.timezone), subColour: TXT2 }));
    case "badges-rarest":
      return [...e].sort((a, b) => a.rarityPercent - b.rarityPercent || (TIER_RANK[b.tier] ?? 0) - (TIER_RANK[a.tier] ?? 0)).map((b) => ({ b, sub: rarityText(b.rarityPercent), subColour: VIOLET }));
    case "badges-hardest":
      return [...e].sort(byTier).map((b) => ({ b, sub: `${TIER_LABEL[b.tier] ?? b.tier} · ${b.points} pts`, subColour: TIER_COLOUR[b.tier] ?? TXT2 }));
    case "badges-gold":
      return e.filter((b) => (TIER_RANK[b.tier] ?? 0) >= 3).sort(byTier).map((b) => ({ b, sub: TIER_LABEL[b.tier] ?? b.tier, subColour: TIER_COLOUR[b.tier] ?? TXT2 }));
    default:
      return [...e].sort(byTier).map((b) => ({ b, sub: "", subColour: TXT2 }));
  }
}

const KICKER: Record<BadgeShowcaseId, string> = {
  "badges-recent": "LATEST BADGES",
  "badges-rarest": "MY RAREST BADGES",
  "badges-hardest": "HARDEST EARNED",
  "badges-gold": "GOLD & ABOVE",
  "badges-cabinet": "TROPHY CABINET",
};

export function buildBadgeShowcaseSvg(w: number, h: number, mode: BadgeShowcaseId, d: BadgeShowcaseData, userName?: string, t?: number): string {
  const still = t == null || t >= BADGE_SHOWCASE_ANIM_SECONDS;
  const T = still ? BADGE_SHOWCASE_ANIM_SECONDS : t!;
  const step = (t0: number, dur: number) => still ? 1 : clamp01((T - t0) / dur);
  const tall = h / w > 1.5, square = h / w < 1.1;
  const cx = w / 2, end = h - LOGO_ZONE_H - 40;
  const accent = mode === "badges-rarest" ? VIOLET : GOLD;

  let svg = `<rect width="${w}" height="${h}" fill="${BG}"/>
    <defs>
      <radialGradient id="bsA" cx="50%" cy="10%" r="75%"><stop offset="0%" stop-color="${accent}" stop-opacity="0.22"/><stop offset="100%" stop-color="${accent}" stop-opacity="0"/></radialGradient>
      <radialGradient id="bsB" cx="90%" cy="80%" r="60%"><stop offset="0%" stop-color="${VIOLET}" stop-opacity="0.10"/><stop offset="100%" stop-color="${VIOLET}" stop-opacity="0"/></radialGradient>
    </defs>
    <rect width="${w}" height="${h}" fill="url(#bsA)"/><rect width="${w}" height="${h}" fill="url(#bsB)"/>`;

  // Header
  let y = tall ? 96 : 64;
  let head = "";
  if (userName) { head += `<text x="${cx}" y="${y}" font-family="${FONT}" font-size="19" font-weight="600" fill="${TXT2}" text-anchor="middle">${esc(userName)}</text>`; y += square ? 46 : 58; }
  head += `<text x="${cx}" y="${y}" font-family="${FONT}" font-size="${square ? 24 : 28}" font-weight="800" fill="${accent}" text-anchor="middle" letter-spacing="7">${esc(KICKER[mode])}</text>`;
  svg += fade(easeOut(step(0, 0.5)), head, 10);
  y += square ? 26 : 40;

  const list = pick(mode, d);
  if (!list.length) {
    const msg = mode === "badges-gold" ? "Your first gold badge is out there" : "Your first badge is one run away";
    return svg + `<text x="${cx}" y="${(y + end) / 2}" font-family="${FONT}" font-size="28" font-weight="700" fill="${TXT}" text-anchor="middle">${msg}</text>`;
  }

  // Hero figure
  const points = d.earned.reduce((a, b) => a + b.points, 0);
  const count = easeInOut(step(0.3, 1.5));
  const heroFs = tall ? 170 : square ? 110 : 140;
  y += heroFs * 0.8;
  let hero: string, sub: string;
  if (mode === "badges-cabinet") {
    hero = `${Math.round(d.earned.length * count)}<tspan fill="${TXT2}" font-size="${Math.round(heroFs * 0.42)}" dx="10">/ ${d.total}</tspan>`;
    sub = `BADGES EARNED  ·  ${n0(points * count)} POINTS`;
  } else if (mode === "badges-rarest") {
    const r = list[0].b.rarityPercent;
    hero = r < 1 ? "&lt;1%" : `${Math.max(1, Math.round(r * count))}%`;
    sub = `OF RUNNERS HOLD ${list[0].b.name.toUpperCase()}`;
  } else if (mode === "badges-gold") {
    hero = `${Math.round(list.length * count)}`;
    sub = `GOLD, PLATINUM & LEGENDARY BADGES`;
  } else if (mode === "badges-hardest") {
    hero = `${n0(list.slice(0, 9).reduce((a, x) => a + x.b.points, 0) * count)}`;
    sub = `POINTS FROM MY TOP ${Math.min(9, list.length)} BADGES`;
  } else {
    hero = `${Math.round(Math.min(list.length, 9) * count)}`;
    sub = `NEWEST BADGES  ·  ${d.earned.length} IN THE CABINET`;
  }
  svg += fade(easeOut(step(0.3, 0.4)), `<text x="${cx}" y="${y}" font-family="${FONT}" font-size="${heroFs}" font-weight="900" fill="${accent}" text-anchor="middle" letter-spacing="-4">${hero}</text>`);
  y += square ? 40 : 54;
  svg += fade(easeOut(step(0.6, 0.5)), `<text x="${cx}" y="${y}" font-family="${FONT}" font-size="${square ? 18 : 22}" font-weight="800" fill="${TXT}" text-anchor="middle" letter-spacing="4">${esc(sub)}</text>`);
  y += square ? 22 : 40;

  // Cabinet: tier counts row
  if (mode === "badges-cabinet") {
    const tiers = ["legendary", "platinum", "gold", "silver", "bronze"];
    const counts = tiers.map((tr) => d.earned.filter((b) => b.tier === tr).length);
    const slot = (w - 120) / 5;
    let row = "";
    tiers.forEach((tr, i) => {
      const x = 60 + slot * (i + 0.5);
      row += `<circle cx="${x}" cy="${y + 26}" r="9" fill="${TIER_COLOUR[tr]}"/>`;
      row += `<text x="${x}" y="${y + 68}" font-family="${FONT}" font-size="${square ? 26 : 32}" font-weight="900" fill="${TXT}" text-anchor="middle">${Math.round(counts[i] * count)}</text>`;
      row += `<text x="${x}" y="${y + 94}" font-family="${FONT}" font-size="14" font-weight="700" fill="${TXT2}" text-anchor="middle" letter-spacing="2">${TIER_LABEL[tr].toUpperCase()}</text>`;
    });
    svg += fade(easeOut(step(1.0, 0.6)), row);
    y += square ? 110 : 140;
  }

  // Medal grid
  const cols = tall ? 3 : 4;
  const maxRows = mode === "badges-cabinet" ? (tall ? 3 : 2) : (tall ? 4 : square ? 2 : 2);
  const shown = list.slice(0, cols * maxRows);
  const rows = Math.ceil(shown.length / cols);
  const cellW = (w - 80) / cols;
  const avail = end - y - (list.length > shown.length ? 30 : 0);
  const cellH = Math.min(cellW * 1.2, avail / Math.max(rows, 1));
  const mr = Math.min(cellW * 0.28, cellH * 0.27);
  const startY = y + Math.max(0, (avail - cellH * rows) / 2);
  const gap = Math.min(0.32, 3.6 / Math.max(1, shown.length));
  shown.forEach(({ b, sub: line, subColour }, i) => {
    const col = i % cols, row = Math.floor(i / cols);
    const rowCount = Math.min(cols, shown.length - row * cols);
    const mx = 40 + (cols - rowCount) * cellW / 2 + cellW * col + cellW / 2, my = startY + cellH * row + mr + 6;
    const t0 = 1.5 + i * gap;
    const k = easeOutBack(step(t0, 0.55));
    if (k > 0) {
      const spin = still ? 0 : (1 - clamp01((T - t0) / 0.55)) * -25;
      const medal = buildMedalSvg(mx, my, mr, b.tier, b.icon);
      const inner = spin ? `<g transform="rotate(${spin.toFixed(1)} ${mx} ${my})">${medal}</g>` : medal;
      svg += k >= 1 ? inner : `<g opacity="${clamp01(k * 1.5).toFixed(3)}" transform="translate(${mx} ${my}) scale(${Math.max(0.01, k).toFixed(3)}) translate(${-mx} ${-my})">${inner}</g>`;
    }
    const name = b.name.length > 18 ? b.name.slice(0, 17) + "…" : b.name;
    let label = `<text x="${mx}" y="${my + mr + 30}" font-family="${FONT}" font-size="17" font-weight="700" fill="${TXT}" text-anchor="middle">${esc(name)}</text>`;
    if (line) label += `<text x="${mx}" y="${my + mr + 54}" font-family="${FONT}" font-size="15" font-weight="700" fill="${subColour}" text-anchor="middle">${esc(line)}</text>`;
    svg += fade(easeOut(step(t0 + 0.25, 0.4)), label, 8);
  });
  if (list.length > shown.length) {
    svg += fade(easeOut(step(5.4, 0.5)), `<text x="${cx}" y="${end}" font-family="${FONT}" font-size="18" font-weight="600" fill="${TXT2}" text-anchor="middle">+ ${list.length - shown.length} more</text>`, 8);
  }
  return svg;
}
