import sharp from "sharp";
import path from "path";
import { fileURLToPath } from "url";
import { DateTime } from "luxon";
import { BADGE_ICON_SVG } from "./badge-icons";
import type { ShareBadge, ShareBadgesData } from "./routes-badges";
import type { YearInReview } from "./year-in-review";
import { buildYearReviewSvg, buildYearHighlightsSvg, buildYearBadgesSvg, buildYearHabitsSvg } from "./year-in-review-cards";

export interface ShareTemplate {
  id: string;
  name: string;
  description: string;
  category: "stats" | "map" | "splits" | "achievement" | "minimal" | "elevation" | "year" | "badges";
  preview: string;
  aspectRatios: AspectRatio[];
  /** Also shareable as a video (POST /api/share/video); the apps then offer Image | Video. */
  video?: boolean;
}

export type AspectRatio = "1:1" | "9:16" | "4:5";

interface Dimensions {
  width: number;
  height: number;
}

export const ASPECT_DIMENSIONS: Record<AspectRatio, Dimensions> = {
  "1:1": { width: 1080, height: 1080 },
  "9:16": { width: 1080, height: 1920 },
  "4:5": { width: 1080, height: 1350 },
};

export interface StickerWidget {
  id: string;
  type: "stat" | "chart" | "badge" | "text";
  category: string;
  label: string;
  icon: string;
  /** Footprint on the 1080-wide canvas at scale 1, so the apps' drag boxes match what's drawn. */
  width: number;
  height: number;
}

export interface PlacedSticker {
  widgetId: string;
  x: number;
  y: number;
  scale: number;
  customText?: string;
  transparentBackground?: boolean;
}

export interface CustomStickerData {
  imageBase64: string;
  x: number;
  y: number;
  scale: number;
  width: number;
  height: number;
}

export interface GenerateImageRequest {
  templateId: string;
  aspectRatio: AspectRatio;
  stickers: PlacedSticker[];
  runData: RunDataForImage;
  userName?: string;
  customBackground?: string;
  backgroundColor?: string;
  backgroundOpacity?: number;
  backgroundBlur?: number;
  customStickers?: CustomStickerData[];
  ringLayout?: { topLeft?: string; topRight?: string; bottomLeft?: string; bottomRight?: string };
  customCaption?: string;
  /** Animated templates (Session Ring): the moment to draw, in seconds. Omitted = the finished image. */
  animT?: number;
}

export interface RunDataForImage {
  distance: number;
  duration: number;
  avgPace?: string;
  avgHeartRate?: number;
  maxHeartRate?: number;
  calories?: number;
  cadence?: number;
  totalSteps?: number;
  elevation?: number;
  elevationGain?: number;
  elevationLoss?: number;
  minElevation?: number;
  maxElevation?: number;
  /** Steepest sustained grade up / down, percent (runs.steepest_incline / steepest_decline). */
  steepestIncline?: number;
  steepestDecline?: number;
  difficulty?: string;
  gpsTrack?: Array<{ lat: number; lng: number; elevation?: number; alt?: number; altitude?: number; speed?: number; pace?: number; timestamp?: number }>;
  heartRateData?: Array<{ timestamp: number; value: number }>;
  paceData?: Array<{ km: number; pace: string; paceSeconds: number }>;
  /** Raw fine-grained pace samples ({time: elapsed seconds, value: pace sec/km}) — used for per-point route colouring */
  paceSamples?: Array<{ time: number; value: number }>;
  completedAt?: string;
  name?: string;
  weatherData?: { temperature?: number; conditions?: string };
  timezone?: string;
  /** Phased sessions' timeline as run (runs.session_phases). */
  sessionPhases?: SessionPhase[];
  workoutType?: string;
  /** Badges and PBs for the Badges & Awards template and Badges sticker (loaded only when used). */
  badges?: ShareBadgesData | null;
  /** The runner's year, for the Year in Review templates (loaded only when used). */
  year?: YearInReview | null;
  /** The trophy cabinet, for the badge showcase cards (share-badge-showcase.ts). */
  badgeShowcase?: import("./share-badge-showcase").BadgeShowcaseData | null;
}

export interface SessionPhase {
  label: string;
  kind: string; // warmup | work | recovery | cooldown | steady
  rep?: number | null;
  startSec: number;
  endSec: number;
  startM: number;
  endM: number;
  targetPaceMinSec?: number | null;
  targetPaceMaxSec?: number | null;
}

function phasePace(p: SessionPhase): number | null {
  const secs = p.endSec - p.startSec, m = p.endM - p.startM;
  if (secs < 5 || m < 20) return null;
  const pace = secs / (m / 1000);
  return pace >= 120 && pace <= 1800 ? Math.round(pace) : null;
}
const fmtPaceSec = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, "0")}`;

/** A run with at least one rep in its phase timeline gets the interval designs. */
export function hasSessionReps(run: RunDataForImage): boolean {
  return Array.isArray(run.sessionPhases) && run.sessionPhases.some((p) => p.kind === "work" && phasePace(p) != null);
}

const SESSION_TITLES: Record<string, string> = {
  intervals: "INTERVAL SESSION", interval: "INTERVAL SESSION", short_interval: "INTERVAL SESSION",
  hill_repeats: "HILL REPEATS", fartlek: "FARTLEK", walk_run: "WALK / RUN",
};

/**
 * Interval progression: the Split Summary template for a phased session (km splits mean little
 * when every rep is 400 m — Daniel, 2026-11-22). A column per rep, height = pace (slower = taller; blue, red when 10%+ slower than target / average rep),
 * the target band dashed, the rep paces under each column, then the session's whole phase strip
 * (warm-up, reps, recoveries, cool-down) to scale. Mirrors the apps' SessionBreakdownCard.
 */
function buildIntervalProgressionSvg(w: number, h: number, run: RunDataForImage, userName?: string): string {
  const pad = 28, cx = w / 2, contentEndY = h - LOGO_ZONE_H;
  const BG = "#0A0F1A", CARD = "#111827", TXT = "#E2E8F0", TXT2 = "#94A3B8", BDR = "rgba(255,255,255,0.10)";
  const REC = "#4CAF50", EASY = "#7A8699";
  const phases = (run.sessionPhases || []).filter((p) => p.endSec > p.startSec);
  const reps = phases.filter((p) => p.kind === "work").map((p) => ({ p, pace: phasePace(p) })).filter((r) => r.pace != null) as { p: SessionPhase; pace: number }[];
  const tMin = reps.map((r) => r.p.targetPaceMinSec).find((v) => v != null) ?? null;
  const tMax = reps.map((r) => r.p.targetPaceMaxSec).find((v) => v != null) ?? tMin;
  const title = SESSION_TITLES[(run.workoutType || "").toLowerCase()] || "SESSION";

  let y = 52;
  let svg = "";
  if (userName) { svg += `<text x="${cx}" y="${y}" font-family="${FONT}" font-size="22" font-weight="700" fill="${TXT}" text-anchor="middle">${esc(userName)}</text>`; y += 30; }
  svg += `<text x="${cx}" y="${y}" font-family="${FONT}" font-size="13" fill="${TXT2}" text-anchor="middle" letter-spacing="0.5">${esc(formatDate(run.completedAt, run.timezone))}</text>`;
  y += 50;
  svg += `<text x="${cx}" y="${y}" font-family="${FONT}" font-size="34" font-weight="900" fill="${TXT}" text-anchor="middle" letter-spacing="2">${esc(title)}</text>`;
  y += 34;
  const avg = reps.length ? Math.round(reps.reduce((a, r) => a + r.pace, 0) / reps.length) : 0;
  const repDist = reps.length ? Math.round(reps.reduce((a, r) => a + (r.p.endM - r.p.startM), 0) / reps.length) : 0;
  const shape = reps.length ? `${reps.length} × ${repDist >= 1000 ? (repDist / 1000).toFixed(1) + " km" : Math.round(repDist / 10) * 10 + " m"}` : "";
  svg += `<text x="${cx}" y="${y}" font-family="${FONT}" font-size="20" font-weight="600" fill="${C.cyan}" text-anchor="middle">${esc(shape)}${shape ? "  ·  " : ""}${esc(formatDuration(run.duration || 0))}</text>`;
  y += 30;

  // ── Rep columns ────────────────────────────────────────────────────
  const cardTop = y;
  const stripH = 120, statsH = 90;
  // Everything ends above the logo banner's gradient, or the stats row fades into it.
  const cardH = Math.max(300, contentEndY - LOGO_GRADIENT_H - cardTop - 24 - stripH - statsH - 30);
  svg += `<rect x="${pad}" y="${cardTop}" width="${w - pad * 2}" height="${cardH}" rx="20" fill="${CARD}" stroke="${BDR}"/>`;
  svg += `<text x="${pad + 20}" y="${cardTop + 32}" font-family="${FONT}" font-size="13" font-weight="700" fill="${TXT2}" letter-spacing="2">REP BY REP</text>`;
  const plotTop = cardTop + 60, plotBottom = cardTop + cardH - 56;
  const plotLeft = pad + 24, plotRight = w - pad - 24;
  const vals = reps.map((r) => r.pace).concat([tMin, tMax].filter((v): v is number => v != null));
  // Bar height = pace, so a slower rep is a taller bar (Daniel, 2026-11-22; the apps' SummaryPaceRule).
  const scale = Math.max(...vals) * 1.06;
  const yFor = (pace: number) => plotBottom - (plotBottom - plotTop) * Math.min(1, Math.max(0.05, pace / scale));
  const repRef = tMax ?? (reps.length ? reps.reduce((a, r) => a + r.pace, 0) / reps.length : 0);
  const SLOWER = "#FF5A6E", ONPACE = "#00D4FF";
  const slot = (plotRight - plotLeft) / Math.max(reps.length, 1);
  const colW = Math.min(90, slot * 0.62);
  const bestPace = reps.length ? Math.min(...reps.map((r) => r.pace)) : 0;
  reps.forEach((r, i) => {
    const xMid = plotLeft + slot * (i + 0.5);
    const top = yFor(r.pace);
    const slower = repRef > 0 && r.pace > repRef * 1.1;
    svg += `<rect x="${xMid - colW / 2}" y="${top}" width="${colW}" height="${plotBottom - top}" rx="10" fill="${slower ? SLOWER : ONPACE}"/>`;
    svg += `<text x="${xMid}" y="${top - 12}" font-family="${FONT}" font-size="${reps.length > 8 ? 15 : 19}" font-weight="800" fill="${r.pace === bestPace ? C.green : TXT}" text-anchor="middle">${fmtPaceSec(r.pace)}</text>`;
    svg += `<text x="${xMid}" y="${plotBottom + 28}" font-family="${FONT}" font-size="14" font-weight="600" fill="${TXT2}" text-anchor="middle">${reps.length > 12 ? r.p.rep ?? i + 1 : "Rep " + (r.p.rep ?? i + 1)}</text>`;
  });
  if (tMin != null && tMax != null) {
    const y1 = yFor(tMin), y2 = yFor(tMax);
    svg += `<rect x="${plotLeft}" y="${Math.min(y1, y2)}" width="${plotRight - plotLeft}" height="${Math.max(2, Math.abs(y2 - y1))}" fill="rgba(255,255,255,0.08)"/>`;
    [y1, y2].forEach((yy) => { svg += `<line x1="${plotLeft}" y1="${yy}" x2="${plotRight}" y2="${yy}" stroke="rgba(255,255,255,0.55)" stroke-width="2" stroke-dasharray="10 8"/>`; });
    svg += `<text x="${plotRight}" y="${cardTop + 32}" font-family="${FONT}" font-size="13" fill="${TXT2}" text-anchor="end">- - target ${fmtPaceSec(tMin)}–${fmtPaceSec(tMax)}/km</text>`;
  }

  // ── Whole-session strip ────────────────────────────────────────────
  const sTop = cardTop + cardH + 24;
  svg += `<text x="${pad + 4}" y="${sTop + 14}" font-family="${FONT}" font-size="12" font-weight="700" fill="${TXT2}" letter-spacing="2">THE SESSION</text>`;
  const total = phases.reduce((a, p) => a + (p.endSec - p.startSec), 0) || 1;
  const paces = phases.map(phasePace).filter((v): v is number => v != null);
  const sScale = Math.max(...paces) * 1.06;
  const sBottom = sTop + stripH, sPlotTop = sTop + 28;
  let x = pad;
  const sW = w - pad * 2;
  phases.forEach((p) => {
    const pw = sW * ((p.endSec - p.startSec) / total);
    const pace = phasePace(p);
    if (pace != null) {
      const top = sBottom - (sBottom - sPlotTop) * Math.min(1, Math.max(0.05, pace / sScale));
      const col = p.kind === "work" ? (repRef > 0 && pace > repRef * 1.1 ? SLOWER : ONPACE) : p.kind === "recovery" ? REC : EASY;
      svg += `<rect x="${x + 1}" y="${top}" width="${Math.max(2, pw - 2)}" height="${sBottom - top}" rx="3" fill="${col}"/>`;
    }
    x += pw;
  });

  // ── Stats row ──────────────────────────────────────────────────────
  const stY = sBottom + 44;
  const onTargetCount = tMin != null && tMax != null ? reps.filter((r) => r.pace <= tMax).length : null;
  const spread = reps.length ? Math.max(...reps.map((r) => r.pace)) - Math.min(...reps.map((r) => r.pace)) : 0;
  const stats = [
    ["AVG REP", reps.length ? `${fmtPaceSec(avg)}/km` : "--"],
    onTargetCount != null ? ["ON TARGET", `${onTargetCount} of ${reps.length}`] : ["SPREAD", `${spread} s/km`],
    ["DISTANCE", `${run.distance?.toFixed(2) || "0"} km`],
  ];
  const colWs = (w - pad * 2) / stats.length;
  stats.forEach(([k, v], i) => {
    const sx = pad + colWs * (i + 0.5);
    svg += `<text x="${sx}" y="${stY}" font-family="${FONT}" font-size="12" font-weight="700" fill="${TXT2}" text-anchor="middle" letter-spacing="1.5">${k}</text>`;
    svg += `<text x="${sx}" y="${stY + 34}" font-family="${FONT}" font-size="26" font-weight="800" fill="${TXT}" text-anchor="middle">${esc(v)}</text>`;
  });

  return `${globalDefs(w, h)}<rect width="${w}" height="${h}" fill="${BG}"/>${svg}`;
}

const C = {
  cyan:       "#00D4FF",
  cyanDark:   "#0099CC",
  orange:     "#FF6B35",
  green:      "#00E676",
  greenDark:  "#00C853",
  yellow:     "#FFD600",
  red:        "#FF5252",
  blue:       "#4285F4",
  white:      "#FFFFFF",
  offWhite:   "#F8FAFC",
  bg:         "#FFFFFF",
  bgSoft:     "#F1F5F9",
  bgCard:     "#FFFFFF",
  textDark:   "#0F172A",
  textMid:    "#334155",
  textLight:  "#64748B",
  textMuted:  "#94A3B8",
  border:     "#E2E8F0",
  borderSoft: "#F1F5F9",
  shadow:     "#000000",
};

const FONT = `'SF Pro Display', 'Inter', 'Helvetica Neue', Arial, sans-serif`;
export const shareFont = FONT;

export const LOGO_ZONE_H = 185;
/** Chart stickers' size on the canvas at scale 1. */
const CHART_W = 340;
const CHART_H = 190;
const LOGO_GRADIENT_H = 90; // gradient bleed above the solid banner

export const TEMPLATES: ShareTemplate[] = [
  {
    id: "stats-grid",
    name: "Run Rings",
    description: "Dynamic ring gauges showing your key metrics",
    category: "stats",
    preview: "grid",
    aspectRatios: ["1:1", "9:16", "4:5"],
    video: true,
  },
  {
    id: "run-metrics",
    name: "Run Metrics",
    description: "Clean photo overlay with distance, time and pace",
    category: "stats",
    preview: "metrics",
    aspectRatios: ["1:1", "9:16", "4:5"],
  },
  {
    id: "route-map",
    name: "Route Map",
    description: "Your GPS route on a real map with stats",
    category: "map",
    preview: "map",
    aspectRatios: ["1:1", "9:16", "4:5"],
  },
  {
    id: "split-summary",
    name: "Split Summary",
    description: "Km splits with pace performance bars",
    category: "splits",
    preview: "splits",
    aspectRatios: ["1:1", "9:16", "4:5"],
  },
  {
    id: "achievement",
    name: "Badges & Awards",
    description: "The badges and personal bests this run earned, or your trophy cabinet",
    category: "achievement",
    preview: "achievement",
    aspectRatios: ["1:1", "9:16", "4:5"],
  },
  {
    id: "elevation-profile",
    name: "Hill Profile",
    description: "Elevation gain and loss with your run's climb profile",
    category: "elevation",
    preview: "elevation",
    aspectRatios: ["1:1", "9:16", "4:5"],
  },
  {
    id: "minimal-dark",
    name: "Minimal Dark",
    description: "Clean, editorial single-stat hero layout",
    category: "minimal",
    preview: "minimal",
    aspectRatios: ["1:1", "9:16", "4:5"],
  },
];

/**
 * Session Ring (share-session-ring.ts): offered only for runs with recorded reps, and first for
 * them, since both apps open the editor on the first template.
 */
export const SESSION_RING_TEMPLATE: ShareTemplate = {
  id: "session-ring",
  name: "Session Ring",
  description: "Your whole session as one ring: every rep bursts out, faster reps further",
  category: "splits",
  preview: "session-ring",
  aspectRatios: ["9:16", "4:5", "1:1"],
  video: true,
};

export const HILL_REPEATS_TEMPLATE: ShareTemplate = {
  id: "hill-repeats",
  name: "Hill Repeats",
  description: "Every climb a summit: height = metres climbed, coloured by grade, the time on its flag",
  category: "splits",
  preview: "hill-repeats",
  aspectRatios: ["9:16", "4:5", "1:1"],
  video: true,
};

/** Templates that have a video version (`/api/share/video`, share-video.ts). */
export const VIDEO_TEMPLATE_IDS = new Set(["session-ring", "hill-repeats", "stats-grid", "year-review", "year-highlights", "year-badges", "year-habits",
  "badges-recent", "badges-rarest", "badges-hardest", "badges-gold", "badges-cabinet"]);

/** The badge showcase cards, offered from the trophy cabinet (`?badges=1`). */
export function badgeShowcaseTemplates(): ShareTemplate[] {
  const t = (id: string, name: string, description: string): ShareTemplate =>
    ({ id, name, description, category: "badges", preview: id, aspectRatios: ["9:16", "4:5", "1:1"], video: true });
  return [
    t("badges-recent", "Latest", "Your newest badges, with the day you earned each"),
    t("badges-rarest", "Rarest", "The badges fewest runners hold"),
    t("badges-hardest", "Hardest", "Your highest-tier badges and their points"),
    t("badges-gold", "Gold & Up", "Every gold, platinum and legendary badge you hold"),
    t("badges-cabinet", "Cabinet", "Your whole trophy cabinet: badges, points and tiers"),
  ];
}
const BADGE_SHOWCASE_SET = new Set(["badges-recent", "badges-rarest", "badges-hardest", "badges-gold", "badges-cabinet"]);
export const isBadgeShowcaseTemplate = (id: string) => BADGE_SHOWCASE_SET.has(id);

const isHillSession = (run: RunDataForImage) => (run.workoutType || "").toLowerCase() === "hill_repeats";

/**
 * The template list for one run (both apps open on the first): a hill repeats session with reps
 * gets Hill Repeats then Session Ring, any other run with reps Session Ring.
 */
export function shareTemplatesForRun(run: RunDataForImage | null, now = new Date()): ShareTemplate[] {
  const list = listShareTemplates(now);
  if (!run || !hasSessionReps(run)) return list;
  return isHillSession(run) ? [HILL_REPEATS_TEMPLATE, SESSION_RING_TEMPLATE, ...list] : [SESSION_RING_TEMPLATE, ...list];
}

/** "Sat, Dec 19, 2026, 10:38 AM" in the runner's zone: the date line of the Session Ring image and video. */
export function shareDateLine(run: RunDataForImage): string {
  return [formatDate(run.completedAt, run.timezone), formatTime(run.completedAt, run.timezone)].filter(Boolean).join(", ");
}

/**
 * Year in Review cards (year-in-review.ts / year-in-review-cards.ts). Listed only in December and
 * January (`listShareTemplates`), after Run Rings, named for the year they cover.
 */
const YEAR_TEMPLATE_IDS = ["year-review", "year-highlights", "year-badges", "year-habits"] as const;
export const isYearTemplate = (id: string) => (YEAR_TEMPLATE_IDS as readonly string[]).includes(id);
export function yearTemplates(year: number): ShareTemplate[] {
  const t = (id: string, name: string, description: string): ShareTemplate =>
    ({ id, name, description, category: "year", preview: id, aspectRatios: ["9:16", "4:5", "1:1"], video: true });
  return [
    t("year-review", `Your ${year}`, `Your ${year} in running: kilometres, hours, climbing and every month`),
    t("year-highlights", `${year} Highlights`, `Your longest run, fastest times and biggest week of ${year}`),
    t("year-badges", `${year} Badges`, `Every badge you earned in ${year}`),
    t("year-habits", `${year} Habits`, `Your active weeks, favourite day and go-to route`),
  ];
}

/**
 * The templates to offer now: in Dec/Jan (UTC; a day either side is fine) the year cards go
 * straight after Run Rings. Not first: both apps open the editor on the first template.
 */
export function listShareTemplates(now = new Date()): ShareTemplate[] {
  const m = now.getUTCMonth() + 1;
  const year = m === 12 ? now.getUTCFullYear() : m === 1 ? now.getUTCFullYear() - 1 : null;
  return year ? [TEMPLATES[0], ...yearTemplates(year), ...TEMPLATES.slice(1)] : TEMPLATES;
}

export const STICKER_WIDGETS: StickerWidget[] = [
  { id: "stat-distance", type: "stat", category: "metrics", label: "Distance", icon: "map-pin", width: 200, height: 100 },
  { id: "stat-duration", type: "stat", category: "metrics", label: "Duration", icon: "clock", width: 200, height: 100 },
  { id: "stat-pace", type: "stat", category: "metrics", label: "Avg Pace", icon: "zap", width: 200, height: 100 },
  { id: "stat-heartrate", type: "stat", category: "metrics", label: "Avg Heart Rate", icon: "heart", width: 200, height: 100 },
  { id: "stat-calories", type: "stat", category: "metrics", label: "Calories", icon: "activity", width: 200, height: 100 },
  { id: "stat-elevation", type: "stat", category: "metrics", label: "Elevation", icon: "trending-up", width: 200, height: 100 },
  { id: "stat-elevation-gain", type: "stat", category: "metrics", label: "Elevation Gain / Loss", icon: "trending-up", width: 260, height: 100 },
  { id: "stat-cadence", type: "stat", category: "metrics", label: "Cadence", icon: "repeat", width: 200, height: 100 },
  { id: "stat-maxhr", type: "stat", category: "metrics", label: "Max Heart Rate", icon: "heart", width: 200, height: 100 },
  { id: "chart-elevation", type: "chart", category: "charts", label: "Elevation Profile", icon: "bar-chart", width: CHART_W, height: CHART_H },
  { id: "chart-pace", type: "chart", category: "charts", label: "Pace Chart", icon: "bar-chart", width: CHART_W, height: CHART_H },
  { id: "chart-heartrate", type: "chart", category: "charts", label: "Heart Rate Chart", icon: "bar-chart", width: CHART_W, height: CHART_H },
  { id: "badges-earned", type: "badge", category: "badges", label: "Badges Earned", icon: "award", width: 380, height: 170 },
  { id: "badge-difficulty", type: "badge", category: "badges", label: "Difficulty Badge", icon: "shield", width: 170, height: 48 },
  { id: "badge-weather", type: "badge", category: "badges", label: "Weather", icon: "cloud", width: 190, height: 48 },
  { id: "text-custom", type: "text", category: "text", label: "Custom Text", icon: "type", width: 320, height: 50 },
];

function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.round(seconds % 60);
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function formatDate(dateStr?: string, timezone?: string): string {
  const tz = timezone || "UTC";
  if (!dateStr) {
    return DateTime.now().setZone(tz).toFormat("EEE, MMM d, yyyy");
  }
  const dt = DateTime.fromISO(dateStr, { zone: "utc" }).setZone(tz);
  return dt.isValid ? dt.toFormat("EEE, MMM d, yyyy") : DateTime.now().setZone(tz).toFormat("EEE, MMM d, yyyy");
}

function formatTime(dateStr?: string, timezone?: string): string {
  if (!dateStr) return "";
  const tz = timezone || "UTC";
  const dt = DateTime.fromISO(dateStr, { zone: "utc" }).setZone(tz);
  return dt.isValid ? dt.toFormat("h:mm a") : "";
}

export function escSvg(str: string): string { return esc(str); }

function esc(str: string): string {
  return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

function sampleData(data: number[], maxPoints: number): number[] {
  if (data.length <= maxPoints) return data;
  const step = data.length / maxPoints;
  const result: number[] = [];
  for (let i = 0; i < maxPoints; i++) {
    result.push(data[Math.floor(i * step)]);
  }
  return result;
}

function paceToSeconds(pace: string): number {
  const parts = pace.split(":");
  if (parts.length === 2) return parseInt(parts[0]) * 60 + parseInt(parts[1]);
  return 0;
}

function paceColor(seconds: number, fastest: number, slowest: number): string {
  const range = slowest - fastest || 1;
  const ratio = (seconds - fastest) / range;
  if (ratio <= 0.33) return C.green;
  if (ratio <= 0.66) return C.yellow;
  return C.orange;
}

// ── Fine-grained pace colouring (matches the in-app run summary map) ─────────

/** 5-stop gradient: fast → slow (green → light green → yellow → orange → red) */
const PACE_GRADIENT = ["#4CAF50", "#8BC34A", "#FFC107", "#FF9800", "#FF5252"];

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function lerpHex(a: string, b: string, t: number): string {
  const ca = hexToRgb(a), cb = hexToRgb(b);
  const r = Math.round(ca[0] + (cb[0] - ca[0]) * t);
  const g = Math.round(ca[1] + (cb[1] - ca[1]) * t);
  const bl = Math.round(ca[2] + (cb[2] - ca[2]) * t);
  return `#${((1 << 24) | (r << 16) | (g << 8) | bl).toString(16).slice(1)}`;
}

/** Smoothly interpolate a pace value across the 5-stop gradient. */
function paceToGradientColor(paceSec: number, fast: number, slow: number): string {
  if (slow - fast < 1) return PACE_GRADIENT[0];
  const t = Math.max(0, Math.min(1, (paceSec - fast) / (slow - fast)));
  const scaled = t * (PACE_GRADIENT.length - 1);
  const i = Math.min(Math.floor(scaled), PACE_GRADIENT.length - 2);
  return lerpHex(PACE_GRADIENT[i], PACE_GRADIENT[i + 1], scaled - i);
}

function percentileOf(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.round(p * (sorted.length - 1))));
  return sorted[idx];
}

function haversineMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  const R = 6_371_000;
  const toRad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toRad;
  const dLng = (b.lng - a.lng) * toRad;
  const lat1 = a.lat * toRad;
  const lat2 = b.lat * toRad;
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Match Android RunSummaryScreen's primary pace-colouring algorithm:
 * accumulate consecutive GPS samples into ~50m buckets and derive each
 * bucket's sec/km pace from its distance and elapsed timestamp.
 */
function computeTimestampBucketPaces(
  track: Array<{ lat: number; lng: number; timestamp?: number }>
): Array<number | null> | null {
  const timestamps = track
    .map(p => p.timestamp)
    .filter((t): t is number => typeof t === "number" && Number.isFinite(t));
  if (timestamps.length < track.length * 0.9) return null;

  const minTs = Math.min(...timestamps);
  const maxTs = Math.max(...timestamps);
  // Android stores/validates GPS timestamps in milliseconds.
  if (maxTs - minTs < 1000) return null;

  const result: Array<number | null> = new Array(track.length).fill(null);
  let bucketStart = 0;
  let bucketDist = 0;
  let bucketTime = 0;

  const finishBucket = (endIndex: number) => {
    if (bucketDist <= 0 || bucketTime <= 0) return;
    const speed = bucketDist / bucketTime;
    const pace = speed > 0.3 ? 1000 / speed : 1200;
    for (let j = bucketStart; j <= endIndex; j++) result[j] = pace;
    bucketStart = endIndex;
    bucketDist = 0;
    bucketTime = 0;
  };

  for (let i = 1; i < track.length; i++) {
    const prevTs = track[i - 1].timestamp;
    const curTs = track[i].timestamp;
    if (typeof prevTs !== "number" || typeof curTs !== "number") continue;
    const dtSec = (curTs - prevTs) / 1000;
    if (dtSec <= 0) continue;

    const distance = haversineMeters(track[i - 1], track[i]);
    if (distance < 0.5) continue;
    bucketDist += distance;
    bucketTime += dtSec;

    if (bucketDist >= 50) finishBucket(i);
  }

  if (bucketDist > 5 && bucketTime > 0) finishBucket(track.length - 1);
  return result.some(v => v != null) ? result : null;
}

/**
 * Compute a smoothed per-GPS-point pace series (sec/km) for route colouring.
 * Priority: per-point speed (m/s) embedded in the GPS track → raw pace samples
 * aligned by timestamp/index → km splits spread proportionally.
 * Returns null when no pace information exists at all.
 */
function computePointPaces(
  track: Array<{ lat: number; lng: number; speed?: number; pace?: number; timestamp?: number }>,
  paceSamples?: Array<{ time: number; value: number }>,
  paceData?: Array<{ km: number; pace: string; paceSeconds: number }>
): number[] | null {
  const n = track.length;
  if (n < 2) return null;
  let paces: Array<number | null> | null = null;

  // 1. Per-point speed/pace embedded in the GPS track (best — exactly what the app uses)
  const speedCount = track.reduce((c, p) => c + (typeof p.speed === "number" && p.speed > 0.3 ? 1 : 0), 0);
  if (speedCount > n * 0.5) {
    paces = track.map(p => (typeof p.speed === "number" && p.speed > 0.3 ? 1000 / p.speed : null));
  }

  // Garmin GPS points store pace as min/km; some legacy points use sec/km.
  const paceCount = track.reduce((c, p) => c + (typeof p.pace === "number" && p.pace > 0 ? 1 : 0), 0);
  if (!paces && paceCount > n * 0.5) {
    paces = track.map(p => {
      if (typeof p.pace !== "number" || p.pace <= 0) return null;
      return p.pace < 30 ? p.pace * 60 : p.pace;
    });
  }

  // 2. GPS timestamp + distance buckets. This is the primary algorithm used
  // by Android's RunSummaryScreen when direct speed/pace is unavailable.
  if (!paces) {
    paces = computeTimestampBucketPaces(track);
  }

  // 3. Raw pace samples ({time, value} in sec/km)
  if (!paces && paceSamples && paceSamples.length > 1) {
    const valid = paceSamples
      .filter(s => typeof s.value === "number" && s.value > 30 && s.value < 1800 && typeof s.time === "number")
      .sort((a, b) => a.time - b.time);
    if (valid.length > 1) {
      const tsCount = track.reduce((c, p) => c + (typeof p.timestamp === "number" ? 1 : 0), 0);
      // Timestamps must also be monotonically non-decreasing for two-pointer alignment
      let monotonic = tsCount > n * 0.9;
      if (monotonic) {
        for (let i = 1; i < n; i++) {
          const prev = track[i - 1].timestamp, cur = track[i].timestamp;
          if (typeof prev === "number" && typeof cur === "number" && cur < prev) { monotonic = false; break; }
        }
      }
      if (monotonic) {
        const trackTimes = track.map(p => p.timestamp as number);
        const trackMin = trackTimes[0];
        const trackMax = trackTimes[trackTimes.length - 1];
        const sampleMin = valid[0].time;
        const sampleMax = valid[valid.length - 1].time;
        const domainsOverlap = sampleMax >= trackMin && sampleMin <= trackMax;

        if (domainsOverlap) {
          let j = 0;
          paces = track.map(p => {
            const t = p.timestamp as number;
            while (j < valid.length - 1 && valid[j + 1].time <= t) j++;
            return valid[j].value;
          });
        } else {
          // Common watch-run shape: GPS timestamps are absolute milliseconds,
          // while flat pace_data samples become elapsed seconds (0, 1, 2…).
          // Align by relative progress rather than comparing incompatible clocks,
          // which otherwise advances every GPS point to the final pace sample.
          paces = track.map((_, i) =>
            valid[Math.min(Math.floor((i / Math.max(1, n - 1)) * (valid.length - 1)), valid.length - 1)].value
          );
        }
      } else {
        paces = track.map((_, i) => valid[Math.min(Math.floor((i / n) * valid.length), valid.length - 1)].value);
      }
    }
  }

  // 4. Km splits spread proportionally along the track
  if (!paces && paceData && paceData.length > 0) {
    const splits = paceData.filter(p => typeof p.paceSeconds === "number" && p.paceSeconds > 0);
    if (splits.length > 0) {
      paces = track.map((_, i) => splits[Math.min(Math.floor((i / n) * splits.length), splits.length - 1)].paceSeconds);
    }
  }

  if (!paces) return null;

  // Fill gaps with the nearest previous value, back-fill leading gaps
  const firstVal = paces.find(v => v != null);
  if (firstVal == null) return null;
  let last = firstVal;
  const filled = paces.map(v => { if (v != null) { last = v; return v; } return last; });

  // Moving-average smoothing so colour transitions are gradual, like the app map
  const win = Math.max(2, Math.round(filled.length * 0.02));
  const smoothed: number[] = new Array(filled.length);
  let sum = 0, count = 0;
  for (let i = 0; i < filled.length; i++) {
    const lo = Math.max(0, i - win), hi = Math.min(filled.length - 1, i + win);
    sum = 0; count = 0;
    for (let k = lo; k <= hi; k++) { sum += filled[k]; count++; }
    smoothed[i] = sum / count;
  }
  return smoothed;
}

/** Percentile-clamped colour range so a single GPS blip doesn't wash out the gradient. */
function paceColorRange(paces: number[]): { fast: number; slow: number } {
  const sorted = [...paces].sort((a, b) => a - b);
  return { fast: percentileOf(sorted, 0.05), slow: percentileOf(sorted, 0.95) };
}

function globalDefs(w: number, h: number): string {
  return `
    <defs>
      <linearGradient id="cyanRingGrad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#00E5FF"/>
        <stop offset="100%" stop-color="#00E676"/>
      </linearGradient>
      <linearGradient id="blueRingGrad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#42A5F5"/>
        <stop offset="100%" stop-color="#7C4DFF"/>
      </linearGradient>
      <linearGradient id="yellowRingGrad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#FFD600"/>
        <stop offset="100%" stop-color="#FF9100"/>
      </linearGradient>
      <linearGradient id="greenRingGrad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#00E676"/>
        <stop offset="100%" stop-color="#00BFA5"/>
      </linearGradient>
      <linearGradient id="redRingGrad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#FF5252"/>
        <stop offset="100%" stop-color="#FF4081"/>
      </linearGradient>
      <linearGradient id="orangeRingGrad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#FF6B35"/>
        <stop offset="100%" stop-color="#FF9100"/>
      </linearGradient>
      <linearGradient id="fadeLine" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stop-color="${C.cyan}" stop-opacity="0"/>
        <stop offset="50%" stop-color="${C.cyan}" stop-opacity="0.4"/>
        <stop offset="100%" stop-color="${C.cyan}" stop-opacity="0"/>
      </linearGradient>
      <linearGradient id="routeGrad" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="${C.cyan}"/>
        <stop offset="50%" stop-color="${C.green}"/>
        <stop offset="100%" stop-color="${C.cyan}"/>
      </linearGradient>
      <filter id="ringGlow" x="-30%" y="-30%" width="160%" height="160%">
        <feGaussianBlur stdDeviation="6" result="blur"/>
        <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
      </filter>
      <filter id="softShadow" x="-10%" y="-5%" width="120%" height="120%">
        <feDropShadow dx="0" dy="4" stdDeviation="12" flood-color="#000000" flood-opacity="0.08"/>
      </filter>
      <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
        <feGaussianBlur stdDeviation="8" result="blur"/>
        <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
      </filter>
    </defs>
  `;
}

function metricRing(
  cx: number, cy: number, r: number,
  label: string, value: string, unit: string,
  gradId: string, progress: number,
  trackColorHex: string,
  /** Video: how far round the ring is drawn (0→1) and how visible its text is. Omitted = finished. */
  draw = 1, textIn = 1,
): string {
  const strokeW = Math.round(r * 0.15);

  const labelFontSize = Math.min(Math.round(r * 0.19), 28);
  const valueFontSize = Math.min(Math.round(r * 0.40), 72);
  const unitFontSize  = Math.min(Math.round(r * 0.16), 22);

  // Three-line layout: label (top) → value (centre) → unit (below)
  const labelY = cy - r * 0.28;
  const valueY = cy + r * 0.13;
  const unitY  = cy + r * 0.38;

  const unitText = unit
    ? `<text x="${cx}" y="${unitY}" font-family="${FONT}" font-size="${unitFontSize}" font-weight="500" fill="${C.textMid}" text-anchor="middle" opacity="0.65">${esc(unit)}</text>`
    : "";

  const circ = 2 * Math.PI * r;
  const ring = draw >= 1
    ? `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="url(#${gradId})" stroke-width="${strokeW}" filter="url(#ringGlow)"/>`
    : draw <= 0 ? ""
    : `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="url(#${gradId})" stroke-width="${strokeW}" stroke-linecap="round" filter="url(#ringGlow)" stroke-dasharray="${circ.toFixed(1)} ${circ.toFixed(1)}" stroke-dashoffset="${(circ * (1 - draw)).toFixed(1)}" transform="rotate(-90 ${cx} ${cy})"/>`;
  const text = `
    <text x="${cx}" y="${labelY}" font-family="${FONT}" font-size="${labelFontSize}" font-weight="700" fill="${C.textDark}" text-anchor="middle" letter-spacing="0.5">${esc(label)}</text>
    <text x="${cx}" y="${valueY}" font-family="${FONT}" font-size="${valueFontSize}" font-weight="800" fill="${C.textDark}" text-anchor="middle">${esc(value)}</text>
    ${unitText}`;
  return `${ring}${textIn >= 1 ? text : textIn <= 0 ? "" : `<g opacity="${textIn.toFixed(3)}">${text}</g>`}`;
}

type RingMetricData = { label: string; unit: string; value: string; grad: string; prog: number; track: string };

/**
 * The elevation figure shown on share images: the altitude RANGE of the run (highest point −
 * lowest point), never the accumulated ascent. Product decision (Daniel, 2026-09-20): a
 * course with a 22 m range was being shared as "224 m Elev Gain" because every wobble in the
 * altitude trace was summed. Falls back to the GPS track's altitude spread for older rows
 * without stored extremes, and only then to the accumulated gain.
 */
function elevationRangeFor(run: RunDataForImage): number {
  if (typeof run.maxElevation === 'number' && typeof run.minElevation === 'number') {
    return Math.max(0, run.maxElevation - run.minElevation);
  }
  const alts = (run.gpsTrack ?? [])
    .map(p => p.elevation ?? p.alt ?? p.altitude)
    .filter((a): a is number => typeof a === 'number' && Number.isFinite(a));
  if (alts.length >= 2) {
    let lo = Infinity, hi = -Infinity;
    for (const a of alts) { if (a < lo) lo = a; if (a > hi) hi = a; }
    return Math.max(0, hi - lo);
  }
  return run.elevationGain || run.elevation || 0;
}

function getMetricData(metric: string, run: RunDataForImage): RingMetricData {
  switch (metric) {
    case "distance": {
      const d = run.distance || 0;
      return { label: "Distance", unit: "km", value: run.distance?.toFixed(2) || "0", grad: "cyanRingGrad", prog: Math.min(0.3 + d / 10 * 0.6, 0.95), track: "#00E5FF" };
    }
    case "pace": {
      let p = 0.65;
      if (run.avgPace) { const s = paceToSeconds(run.avgPace); if (s > 0) p = Math.min(Math.max(0.35, 1 - (s - 180) / 480), 0.95); }
      return { label: "Pace", unit: "min/km", value: run.avgPace || "--:--", grad: "blueRingGrad", prog: p, track: "#42A5F5" };
    }
    case "duration": {
      const sec = run.duration || 0;
      return { label: "Duration", unit: "", value: formatDuration(sec), grad: "yellowRingGrad", prog: Math.min(0.3 + sec / 3600 * 0.6, 0.95), track: "#FFD600" };
    }
    case "heartRate": {
      const hr = run.avgHeartRate || 0;
      return { label: "Heart Rate", unit: "bpm", value: hr ? hr.toString() : "--", grad: "redRingGrad", prog: hr ? Math.min(0.3 + hr / 200 * 0.6, 0.95) : 0.5, track: "#FF5252" };
    }
    case "maxHeartRate": {
      const mhr = run.maxHeartRate || 0;
      return { label: "Max HR", unit: "bpm", value: mhr ? mhr.toString() : "--", grad: "redRingGrad", prog: mhr ? Math.min(0.3 + mhr / 220 * 0.6, 0.95) : 0.5, track: "#FF5252" };
    }
    case "calories": {
      const cal = run.calories || 0;
      return { label: "Calories", unit: "kcal", value: cal ? cal.toString() : "0", grad: "greenRingGrad", prog: cal ? Math.min(0.3 + cal / 600 * 0.6, 0.95) : 0.3, track: "#00E676" };
    }
    case "elevationGain": {
      // Key kept as "elevationGain" (it's the client's saved ring-layout id) but the figure
      // and label are the altitude range — see elevationRangeFor().
      const eg = elevationRangeFor(run);
      return { label: "Elevation", unit: "m", value: `${Math.round(eg)}`, grad: "orangeRingGrad", prog: eg ? Math.min(0.3 + eg / 200 * 0.6, 0.95) : 0.3, track: "#FF6B35" };
    }
    case "elevationLoss": {
      const el = run.elevationLoss || 0;
      return { label: "Elev Loss", unit: "m", value: `${Math.round(el)}`, grad: "blueRingGrad", prog: el ? Math.min(0.3 + el / 200 * 0.6, 0.95) : 0.3, track: "#42A5F5" };
    }
    case "cadence": {
      const cad = run.cadence || 0;
      return { label: "Cadence", unit: "spm", value: cad ? cad.toString() : "0", grad: "greenRingGrad", prog: cad ? Math.min(0.3 + (cad - 140) / 50 * 0.6, 0.95) : 0.3, track: "#00E676" };
    }
    case "steps": {
      const steps = run.totalSteps || 0;
      return { label: "Steps", unit: "", value: steps ? steps.toLocaleString() : "0", grad: "cyanRingGrad", prog: steps ? Math.min(0.3 + steps / 10000 * 0.6, 0.95) : 0.3, track: "#00E5FF" };
    }
    default: {
      const d = run.distance || 0;
      return { label: "Distance", unit: "km", value: run.distance?.toFixed(2) || "0", grad: "cyanRingGrad", prog: Math.min(0.3 + d / 10 * 0.6, 0.95), track: "#00E5FF" };
    }
  }
}

/** Run Rings video length: the rings draw in turn, numbers counting, then a short hold. */
export const RUN_RINGS_ANIM_SECONDS = 4.5;

/** The run with its counting figures at fraction k of their final values (Run Rings video). */
function runCountedTo(run: RunDataForImage, k: number): RunDataForImage {
  if (k >= 1) return run;
  const sc = (v?: number) => v == null ? v : v * k;
  const minE = run.minElevation, maxE = run.maxElevation;
  return {
    ...run,
    distance: run.distance * k, duration: Math.floor(run.duration * k),
    avgHeartRate: run.avgHeartRate ? Math.round(run.avgHeartRate * k) : run.avgHeartRate,
    maxHeartRate: run.maxHeartRate ? Math.round(run.maxHeartRate * k) : run.maxHeartRate,
    calories: run.calories ? Math.round(run.calories * k) : run.calories,
    cadence: run.cadence ? Math.round(run.cadence * k) : run.cadence,
    totalSteps: run.totalSteps ? Math.round(run.totalSteps * k) : run.totalSteps,
    elevationGain: sc(run.elevationGain), elevationLoss: sc(run.elevationLoss), elevation: sc(run.elevation),
    minElevation: minE, maxElevation: typeof minE === "number" && typeof maxE === "number" ? minE + (maxE - minE) * k : maxE,
    gpsTrack: typeof minE === "number" ? run.gpsTrack : [],
  };
}

function buildStatsGridSvg(
  w: number, h: number,
  run: RunDataForImage,
  userName?: string,
  ringLayout?: { topLeft?: string; topRight?: string; bottomLeft?: string; bottomRight?: string },
  /** Video: seconds into the animation; omitted = the finished image. */
  t?: number,
): string {
  const still = t == null || t >= RUN_RINGS_ANIM_SECONDS;
  const step = (t0: number, d: number) => still ? 1 : Math.max(0, Math.min(1, (t! - t0) / d));
  const ease = (x: number) => 0.5 - 0.5 * Math.cos(Math.PI * x);
  const cx = w / 2;
  const contentEndY = h - LOGO_ZONE_H;

  // ── Header ──────────────────────────────────────────────────────────
  const nameFontSize = 26;
  const metaFontSize = 22;
  let headerY = 56;
  let headerSvg = "";

  if (userName) {
    headerSvg += `<text x="${cx}" y="${headerY}" font-family="${FONT}" font-size="${nameFontSize}" font-weight="700" fill="${C.textDark}" text-anchor="middle">${esc(userName)}</text>`;
    headerY += nameFontSize + 8;
  }
  headerSvg += `<text x="${cx}" y="${headerY}" font-family="${FONT}" font-size="${metaFontSize}" font-weight="400" fill="${C.textDark}" text-anchor="middle" letter-spacing="0.3">${esc(formatDate(run.completedAt, run.timezone))}</text>`;
  headerY += metaFontSize + 6;
  const runTime = formatTime(run.completedAt, run.timezone);
  if (runTime) {
    headerSvg += `<text x="${cx}" y="${headerY}" font-family="${FONT}" font-size="${metaFontSize}" font-weight="400" fill="${C.textMid}" text-anchor="middle" letter-spacing="0.3">${esc(runTime)}</text>`;
    headerY += metaFontSize + 6;
  }
  headerSvg += `<line x1="${cx - 80}" y1="${headerY + 4}" x2="${cx + 80}" y2="${headerY + 4}" stroke="url(#fadeLine)" stroke-width="1.5"/>`;
  headerY += 18;
  if (!still) headerSvg = `<g opacity="${ease(step(0, 0.5)).toFixed(3)}">${headerSvg}</g>`;

  // ── Ring sizing — no overlap guaranteed ────────────────────────────
  const GAP_H = 20;          // minimum gap between outer stroke edges (horizontal)
  // Glow filter (stdDeviation=6) adds ~18px halo beyond stroke edge.
  const GLOW_SPREAD  = 18;
  const VISUAL_GAP_V = GLOW_SPREAD * 2 + 28;  // 64px — clears both halos + breathing room

  const ringAreaTop = headerY;
  const availableH  = contentEndY - ringAreaTop;

  // Outer stroke edge = ringR * 1.075 (stroke = r*0.15, extends r*0.075 outward).
  // Two rings side-by-side: ringR*4.3 + GAP_H ≤ w  →  rFromW = (w - GAP_H) / 4.3
  // Two rows stacked:       ringR*4.15 + VISUAL_GAP_V ≤ availableH
  const rFromW = Math.floor((w - GAP_H) / 4.3);
  const rFromH = Math.floor((availableH - VISUAL_GAP_V) / 4.15);
  const ringR  = Math.max(40, Math.min(rFromW, rFromH));

  const strokeW = Math.round(ringR * 0.15);
  const GAP_V   = strokeW + VISUAL_GAP_V;

  // Column centres: separated so outer stroke edges have exactly GAP_H gap
  // D = 2*ringR + strokeW + GAP_H = ringR*2.15 + GAP_H
  const col1X = Math.round(cx - (ringR * 2.15 + GAP_H) / 2);
  const col2X = Math.round(cx + (ringR * 2.15 + GAP_H) / 2);

  // Vertically centre the ring block in the available area
  const ringBlockH = 4 * ringR + GAP_V;
  const topPad     = Math.max(ringR * 0.1, Math.floor((availableH - ringBlockH) / 2));

  const row1CY = ringAreaTop + topPad + ringR;
  const row2CY = row1CY + 2 * ringR + GAP_V;

  // ── Four rings ───────────────────────────────────────────────────────
  // Video: ring i draws from 0.4 + 0.35·i s over 1.4 s; its number counts up as it draws.
  const drawOf = (i: number) => ease(step(0.4 + i * 0.35, 1.4));
  const slots: Array<[number, number, string]> = [
    [col1X, row1CY, ringLayout?.topLeft || "distance"],
    [col2X, row1CY, ringLayout?.topRight || "pace"],
    [col1X, row2CY, ringLayout?.bottomLeft || "duration"],
    [col2X, row2CY, ringLayout?.bottomRight || "elevationGain"],
  ];

  let ringSvg = "";
  slots.forEach(([x, y, metric], i) => {
    const k = drawOf(i);
    const r = getMetricData(metric, runCountedTo(run, k));
    ringSvg += metricRing(x, y, ringR, r.label, r.value, r.unit, r.grad, r.prog, r.track, k, ease(step(0.4 + i * 0.35, 0.5)));
  });

  return `
    ${globalDefs(w, h)}
    <rect width="${w}" height="${h}" fill="${C.bg}"/>
    ${headerSvg}
    ${ringSvg}
  `;
}

function buildRunMetricsSvg(w: number, h: number, run: RunDataForImage, userName?: string): string {
  const pad = 48;

  // Gradient covers top so text is readable over a photo background
  const gradientOverlay = `
    <defs>
      <linearGradient id="photoFade" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#000000" stop-opacity="0.7"/>
        <stop offset="35%" stop-color="#000000" stop-opacity="0.35"/>
        <stop offset="60%" stop-color="#000000" stop-opacity="0"/>
        <stop offset="100%" stop-color="#000000" stop-opacity="0.6"/>
      </linearGradient>
    </defs>
    <rect width="${w}" height="${h}" fill="url(#photoFade)"/>
  `;

  // ── Start 15% down from the top ──
  let y = Math.round(h * 0.15);

  let nameSvg = "";
  if (userName) {
    nameSvg += `<text x="${pad}" y="${y}" font-family="${FONT}" font-size="22" font-weight="600" fill="#FFFFFF" opacity="0.85">${esc(userName)}</text>`;
    y += 32;
  }
  nameSvg += `<text x="${pad}" y="${y}" font-family="${FONT}" font-size="16" fill="#FFFFFF" opacity="0.55" letter-spacing="0.5">${esc(formatDate(run.completedAt, run.timezone))}</text>`;
  y += 42;

  const runName = run.name || "Run";
  nameSvg += `<text x="${pad}" y="${y}" font-family="${FONT}" font-size="34" font-weight="800" fill="#FFFFFF">${esc(runName)}</text>`;
  y += 56;

  const col1X = pad;

  // 50% bigger fonts (38→57, 15→23, 20→30)
  const labelStyle = `font-family="${FONT}" font-size="23" font-weight="500" fill="#FFFFFF" opacity="0.6"`;
  const valueStyle = `font-family="${FONT}" font-size="57" font-weight="800" fill="#FFFFFF"`;
  const unitStyle  = `font-family="${FONT}" font-size="30" font-weight="500" fill="#FFFFFF" opacity="0.7"`;

  const paceVal = run.avgPace || "--:--";
  const timeVal = formatDuration(run.duration || 0);
  const distVal = run.distance?.toFixed(2) || "0";

  // Place Time column 50% closer to Pace: measure where pace + /km ends and
  // offset from there rather than using fixed w*0.5
  const charW = 34; // approx px per char at 57sp
  const paceTextW = paceVal.length * charW;
  const unitW = 55; // "/km" width at 30sp
  const col2X = col1X + paceTextW + unitW + 60; // 60px gap between /km and Time

  let statsSvg = "";

  statsSvg += `<text x="${col1X}" y="${y}" ${labelStyle}>Pace</text>`;
  statsSvg += `<text x="${col2X}" y="${y}" ${labelStyle}>Time</text>`;
  y += 52;

  statsSvg += `<text x="${col1X}" y="${y}" ${valueStyle}>${esc(paceVal)}</text>`;
  statsSvg += `<text x="${col1X + paceTextW + 6}" y="${y}" ${unitStyle}>/km</text>`;
  statsSvg += `<text x="${col2X}" y="${y}" ${valueStyle}>${esc(timeVal)}</text>`;
  y += 66;

  statsSvg += `<text x="${col1X}" y="${y}" ${labelStyle}>Distance</text>`;
  y += 52;

  const distTextW = distVal.length * charW;
  statsSvg += `<text x="${col1X}" y="${y}" ${valueStyle}>${esc(distVal)}</text>`;
  statsSvg += `<text x="${col1X + distTextW + 6}" y="${y}" ${unitStyle}>km</text>`;

  return `
    ${globalDefs(w, h)}
    <rect width="${w}" height="${h}" fill="#1a1a2e"/>
    ${gradientOverlay}
    ${nameSvg}
    ${statsSvg}
  `;
}

function buildGpsRouteElite(
  x: number, y: number, w: number, h: number,
  track: Array<{ lat: number; lng: number; speed?: number; timestamp?: number }>,
  paceData?: Array<{ km: number; pace: string; paceSeconds: number }>,
  paceSamples?: Array<{ time: number; value: number }>
): string {
  if (!track || track.length < 2) return "";

  const lats = track.map((p) => p.lat);
  const lngs = track.map((p) => p.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const latRange = maxLat - minLat || 0.001;
  const lngRange = maxLng - minLng || 0.001;

  const padding = 50;
  const drawW = w - padding * 2;
  const drawH = h - padding * 2;

  const scale = Math.min(drawW / lngRange, drawH / latRange);
  const offsetX = x + padding + (drawW - lngRange * scale) / 2;
  const offsetY = y + padding + (drawH - latRange * scale) / 2;

  const mapped = track.map((p) => ({
    px: offsetX + (p.lng - minLng) * scale,
    py: offsetY + (maxLat - p.lat) * scale,
  }));

  const pointPaces = computePointPaces(track, paceSamples, paceData);

  let routeSvg = "";
  if (pointPaces && pointPaces.length === mapped.length) {
    const { fast, slow } = paceColorRange(pointPaces);
    for (let i = 0; i < mapped.length - 1; i++) {
      const segPace = (pointPaces[i] + pointPaces[i + 1]) / 2;
      const color = paceToGradientColor(segPace, fast, slow);
      routeSvg += `<line x1="${mapped[i].px}" y1="${mapped[i].py}" x2="${mapped[i + 1].px}" y2="${mapped[i + 1].py}" stroke="${color}" stroke-width="5" stroke-linecap="round"/>`;
    }
  } else {
    const points = mapped.map(p => `${p.px},${p.py}`).join(" ");
    routeSvg = `<polyline points="${points}" fill="none" stroke="url(#routeGrad)" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" filter="url(#glow)"/>`;
  }

  const glowPoints = mapped.map(p => `${p.px},${p.py}`).join(" ");
  const glowRoute = `<polyline points="${glowPoints}" fill="none" stroke="#FFFFFF" stroke-width="10" stroke-linecap="round" stroke-linejoin="round" opacity="0.85"/>`;

  const sp = mapped[0];
  const ep = mapped[mapped.length - 1];

  return `
    ${glowRoute}
    ${routeSvg}
    <circle cx="${sp.px}" cy="${sp.py}" r="12" fill="${C.green}" stroke="${C.bgCard}" stroke-width="4"/>
    <circle cx="${sp.px}" cy="${sp.py}" r="5" fill="${C.bgCard}"/>
    <circle cx="${ep.px}" cy="${ep.py}" r="12" fill="${C.red}" stroke="${C.bgCard}" stroke-width="4"/>
    <circle cx="${ep.px}" cy="${ep.py}" r="4" fill="${C.white}"/>
  `;
}

// ── Web Mercator projection helpers ──────────────────────────────────────────

/** Compute the map centre + integer zoom that fits the GPS track with padding. */
function computeMapView(
  track: Array<{ lat: number; lng: number }>,
  reqW: number, reqH: number
): { centerLat: number; centerLng: number; zoom: number; zoomFrac: number } {
  const lats = track.map(p => p.lat);
  const lngs = track.map(p => p.lng);
  const minLat = Math.min(...lats), maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs), maxLng = Math.max(...lngs);
  const centerLat = (minLat + maxLat) / 2;
  const centerLng = (minLng + maxLng) / 2;

  // World-pixel span at zoom 0 (256-px tile)
  const mY = (lat: number) => {
    const r = lat * Math.PI / 180;
    return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 256;
  };
  const latSpan = mY(minLat) - mY(maxLat);
  const lngSpan = (maxLng - minLng) / 360 * 256;

  // ~12 % padding on every side → multiply span by 1.25
  const pad = 1.25;
  const zLat = latSpan > 0 ? Math.log2(reqH / (latSpan * pad)) : 17;
  const zLng = lngSpan > 0 ? Math.log2(reqW / (lngSpan * pad)) : 17;
  // Fractional zoom gives a tight fit; the tile fetcher requests the integer
  // zoom below it with a proportionally smaller tile size to match coverage.
  const zoomFrac = Math.max(1, Math.min(17.9, Math.min(zLat, zLng)));
  const zoom = Math.max(1, Math.min(17, Math.floor(zoomFrac)));
  return { centerLat, centerLng, zoom, zoomFrac: Math.min(zoomFrac, zoom + 0.99) };
}

/**
 * Build an SVG string that draws the pace-coloured route using the same
 * Web Mercator projection as the Google Static Maps tile.
 * svgW / svgH are the SVG canvas dimensions (= mapRegionH area).
 * reqW / reqH are the *logical* tile dimensions passed to the Static Maps API.
 */
function buildMercatorRouteSvg(
  svgW: number, svgH: number,
  track: Array<{ lat: number; lng: number; speed?: number; pace?: number; timestamp?: number }>,
  paceData: Array<{ km: number; pace: string; paceSeconds: number }> | undefined,
  centerLat: number, centerLng: number,
  zoom: number,
  reqW: number, reqH: number,
  paceSamples?: Array<{ time: number; value: number }>
): string {
  if (!track || track.length < 2) return "";

  // Per-point pace on the FULL track first, so thinning keeps colours aligned
  const fullPaces = computePointPaces(track, paceSamples, paceData);

  // Thin the track to ≤ 600 pts to keep SVG size manageable
  const MAX_PTS = 600;
  let pts = track;
  let ptPaces = fullPaces;
  if (pts.length > MAX_PTS) {
    const step = pts.length / MAX_PTS;
    const thinned: typeof track = [];
    const thinnedPaces: number[] = [];
    for (let i = 0; i < MAX_PTS - 1; i++) {
      const idx = Math.floor(i * step);
      thinned.push(pts[idx]);
      if (fullPaces) thinnedPaces.push(fullPaces[idx]);
    }
    thinned.push(pts[pts.length - 1]);
    if (fullPaces) thinnedPaces.push(fullPaces[fullPaces.length - 1]);
    pts = thinned;
    ptPaces = fullPaces ? thinnedPaces : null;
  }

  const tileScale = Math.pow(2, zoom) * 256;
  const pixRatio  = svgW / reqW; // logical → SVG pixel scale factor

  const mX = (lng: number) => (lng + 180) / 360 * tileScale;
  const mY = (lat: number) => {
    const r = lat * Math.PI / 180;
    return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * tileScale;
  };
  const cX = mX(centerLng);
  const cY = mY(centerLat);

  const mapped = pts.map(p => ({
    x: +(svgW / 2 + (mX(p.lng) - cX) * pixRatio).toFixed(1),
    y: +(svgH / 2 + (mY(p.lat) - cY) * pixRatio).toFixed(1),
  }));

  // White casing under the route — matches the crisp look of the app summary map
  const polyPts = mapped.map(p => `${p.x},${p.y}`).join(" ");
  const glowSvg = `<polyline points="${polyPts}" fill="none" stroke="#FFFFFF" stroke-width="22" stroke-linecap="round" stroke-linejoin="round" opacity="0.9"/>`;
  let routeSvg = "";

  if (ptPaces && ptPaces.length === mapped.length) {
    const { fast, slow } = paceColorRange(ptPaces);
    for (let i = 0; i < mapped.length - 1; i++) {
      const segPace = (ptPaces[i] + ptPaces[i + 1]) / 2;
      const color = paceToGradientColor(segPace, fast, slow);
      const a = mapped[i], b = mapped[i + 1];
      routeSvg += `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${color}" stroke-width="12" stroke-linecap="round"/>`;
    }
  } else {
    routeSvg = `<polyline points="${polyPts}" fill="none" stroke="#00D4FF" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>`;
  }

  const sp = mapped[0];
  const ep = mapped[mapped.length - 1];

  return `
    ${glowSvg}
    ${routeSvg}
    <circle cx="${sp.x}" cy="${sp.y}" r="14" fill="${C.green}" stroke="white" stroke-width="3"/>
    <circle cx="${sp.x}" cy="${sp.y}" r="5"  fill="white"/>
    <circle cx="${ep.x}" cy="${ep.y}" r="14" fill="${C.red}"   stroke="white" stroke-width="3"/>
    <circle cx="${ep.x}" cy="${ep.y}" r="4"  fill="white"/>
  `;
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Layout for the route-map template: the map fills the content area down to
 * the stat cards, which sit just above the brand banner (no dead white space).
 */
function getRouteMapLayout(w: number, h: number): { mapH: number; statsY: number; statH: number; footerY: number } {
  const isVertical = h > w;
  const statH = isVertical ? 100 : 90;
  // Content must end above the banner's gradient bleed so nothing gets darkened
  const bottomSafe = h - LOGO_ZONE_H - LOGO_GRADIENT_H - 8;
  const footerY = bottomSafe - 10;
  const statsY = footerY - 34 - statH;
  const mapH = statsY - 16;
  return { mapH, statsY, statH, footerY };
}

function buildRouteMapSvg(w: number, h: number, run: RunDataForImage, userName?: string, hasMapTile?: boolean): string {
  const { mapH, statsY, statH, footerY } = getRouteMapLayout(w, h);

  const gap = 12;
  const statW = (w - gap * 4) / 3;

  const stats = [
    { label: "DISTANCE", value: run.distance?.toFixed(2) || "0", unit: "km", color: C.cyan },
    { label: "PACE", value: run.avgPace || "--:--", unit: "/km", color: C.orange },
    { label: "TIME", value: formatDuration(run.duration || 0), unit: "", color: C.blue },
  ];

  let statCards = "";
  stats.forEach((s, i) => {
    const sx = gap + i * (statW + gap);
    const cardMidX = sx + statW / 2;
    statCards += `
      <rect x="${sx}" y="${statsY}" width="${statW}" height="${statH}" rx="16" fill="${C.bgCard}" filter="url(#softShadow)"/>
      <rect x="${sx}" y="${statsY}" width="${statW}" height="${statH}" rx="16" fill="none" stroke="${C.border}" stroke-width="1"/>
      <line x1="${sx + 16}" y1="${statsY + 3}" x2="${sx + statW - 16}" y2="${statsY + 3}" stroke="${s.color}" stroke-width="2.5" opacity="0.4" stroke-linecap="round"/>
      <text x="${cardMidX}" y="${statsY + 28}" font-family="${FONT}" font-size="11" font-weight="600" fill="${C.textMuted}" text-anchor="middle" letter-spacing="1.5">${s.label}</text>
      <text x="${cardMidX}" y="${statsY + statH * 0.62}" font-family="${FONT}" font-size="36" font-weight="800" fill="${s.color}" text-anchor="middle">${esc(s.value)}</text>
      ${s.unit ? `<text x="${cardMidX}" y="${statsY + statH - 14}" font-family="${FONT}" font-size="12" font-weight="500" fill="${C.textMuted}" text-anchor="middle">${esc(s.unit)}</text>` : ""}
    `;
  });

  let legend = "";
  {
    // Use the same fine-grained pace series as the route colouring so the
    // legend range always matches the drawn gradient.
    let fastest: number | null = null;
    let slowest: number | null = null;
    if (run.gpsTrack && run.gpsTrack.length > 1) {
      const pointPaces = computePointPaces(run.gpsTrack, run.paceSamples, run.paceData);
      if (pointPaces) {
        const range = paceColorRange(pointPaces);
        fastest = range.fast;
        slowest = range.slow;
      }
    }
    if (fastest == null && run.paceData && run.paceData.length > 0) {
      const paceSeconds = run.paceData.map(p => p.paceSeconds).filter(s => s > 0);
      if (paceSeconds.length > 0) {
        fastest = Math.min(...paceSeconds);
        slowest = Math.max(...paceSeconds);
      }
    }
    if (fastest != null && slowest != null) {
      const fastPace = `${Math.floor(fastest / 60)}:${String(Math.round(fastest % 60)).padStart(2, "0")}`;
      const slowPace = `${Math.floor(slowest / 60)}:${String(Math.round(slowest % 60)).padStart(2, "0")}`;
      // Dark legend box matching the app's run summary map
      const lgW = 280, lgH = 118;
      const lgX = 28;
      const lgY = mapH - lgH - 28;
      const barX = lgX + 24, barW = lgW - 48;
      const gradStops = PACE_GRADIENT.map((c, i) =>
        `<stop offset="${Math.round((i / (PACE_GRADIENT.length - 1)) * 100)}%" stop-color="${c}"/>`
      ).join("");
      legend = `
        <rect x="${lgX}" y="${lgY}" width="${lgW}" height="${lgH}" rx="18" fill="#1A2233" opacity="0.93"/>
        <text x="${barX}" y="${lgY + 40}" font-family="${FONT}" font-size="28" font-weight="700" fill="#FFFFFF">Pace</text>
        <linearGradient id="paceGradLegend" x1="0" y1="0" x2="1" y2="0">${gradStops}</linearGradient>
        <rect x="${barX}" y="${lgY + 54}" width="${barW}" height="14" rx="7" fill="url(#paceGradLegend)"/>
        <text x="${barX}" y="${lgY + 98}" font-family="${FONT}" font-size="24" font-weight="600" fill="#FFFFFF">${fastPace}</text>
        <text x="${barX + barW}" y="${lgY + 98}" font-family="${FONT}" font-size="24" font-weight="600" fill="#FFFFFF" text-anchor="end">${slowPace}</text>
      `;
    }
  }

  const nameDate = userName
    ? `${esc(userName)}  ·  ${esc(formatDate(run.completedAt, run.timezone))}`
    : esc(formatDate(run.completedAt, run.timezone));

  const mapBg = hasMapTile
    ? ""
    : `<rect width="${w}" height="${mapH}" fill="${C.bgSoft}"/>`;

  const routeSvg = hasMapTile
    ? ""
    : (run.gpsTrack && run.gpsTrack.length > 1
      ? buildGpsRouteElite(0, 0, w, mapH, run.gpsTrack, run.paceData, run.paceSamples)
      : `<text x="${w / 2}" y="${mapH / 2}" font-family="${FONT}" font-size="22" fill="${C.textMuted}" text-anchor="middle">No GPS data available</text>`);

  const bgRect = hasMapTile
    ? `<rect width="${w}" height="${h}" fill="none"/><rect x="0" y="${mapH}" width="${w}" height="${h - mapH}" fill="${C.bg}"/>`
    : `<rect width="${w}" height="${h}" fill="${C.bg}"/>`;

  return `
    ${globalDefs(w, h)}
    ${bgRect}
    ${mapBg}
    ${routeSvg}
    ${legend}
    ${statCards}
    <text x="${w / 2}" y="${footerY}" font-family="${FONT}" font-size="14" fill="${C.textLight}" text-anchor="middle">${nameDate}</text>
  `;
}

function getRouteMapHeight(w: number, h: number): number {
  return getRouteMapLayout(w, h).mapH;
}

/** Color a split relative to the run's average pace (matches app's on-pace/slightly-slower/notably-slow logic). */
function splitPaceColor(splitPaceSeconds: number, avgPaceSeconds: number): string {
  const ratio = splitPaceSeconds / avgPaceSeconds;
  if (ratio <= 1.05) return C.green;   // on pace or faster  (≤5 % off avg)
  if (ratio <= 1.15) return C.yellow;  // slightly slower     (5–15 % off avg)
  return C.orange;                      // notably slow        (>15 % off avg)
}

function buildSplitSummarySvg(w: number, h: number, run: RunDataForImage, userName?: string): string {
  const pad          = 28;
  const cx           = w / 2;
  const contentEndY  = h - LOGO_ZONE_H;

  // Dark background colours (matches the app's card style)
  const BG     = "#0A0F1A";
  const CARD   = "#111827";
  const TRACK  = "rgba(255,255,255,0.08)";
  const TXT    = "#E2E8F0";
  const TXT2   = "#94A3B8";
  const BDR    = "rgba(255,255,255,0.10)";

  // ── Header ───────────────────────────────────────────────────────
  let headerY = 52;
  let headerSvg = "";
  if (userName) {
    headerSvg += `<text x="${cx}" y="${headerY}" font-family="${FONT}" font-size="22" font-weight="700" fill="${TXT}" text-anchor="middle">${esc(userName)}</text>`;
    headerY += 30;
  }
  headerSvg += `<text x="${cx}" y="${headerY}" font-family="${FONT}" font-size="13" fill="${TXT2}" text-anchor="middle" letter-spacing="0.5">${esc(formatDate(run.completedAt, run.timezone))}</text>`;
  headerY += 46;

  // Hero stats — distance left, time right
  const distVal = run.distance?.toFixed(2) || "0";
  const timeVal = formatDuration(run.duration || 0);
  headerSvg += `
    <text x="${cx - 10}" y="${headerY}" font-family="${FONT}" font-size="52" font-weight="900" fill="${TXT}" text-anchor="end" letter-spacing="-1">${esc(distVal)}</text>
    <text x="${cx - 4}"  y="${headerY}" font-family="${FONT}" font-size="20" font-weight="500" fill="${TXT2}" text-anchor="start">km</text>
    <text x="${cx}"      y="${headerY + 32}" font-family="${FONT}" font-size="20" font-weight="600" fill="${C.cyan}" text-anchor="middle">${esc(timeVal)}</text>
    <line x1="${pad}" y1="${headerY + 50}" x2="${w - pad}" y2="${headerY + 50}" stroke="${BDR}" stroke-width="1"/>
  `;
  const cardTop = headerY + 66;

  // ── Split card ────────────────────────────────────────────────────
  const paceData = run.paceData || [];

  // Avg pace in seconds — prefer run.avgPace string, fall back to computed
  const [avgM, avgS] = (run.avgPace || "").split(":").map(Number);
  const avgPaceSec = (avgM > 0 || avgS > 0)
    ? (avgM || 0) * 60 + (avgS || 0)
    : (paceData.length > 0 ? paceData.reduce((a, p) => a + p.paceSeconds, 0) / paceData.length : 300);

  // Pace range for bar-width scaling (slower = longer bar, faster = shorter)
  const paceVals = paceData.map(p => p.paceSeconds);
  const bestPace  = paceVals.length > 0 ? Math.min(...paceVals) : 0;
  const worstPace = paceVals.length > 0 ? Math.max(...paceVals) : 1;
  const paceRange = worstPace - bestPace || 1;
  const bestIdx   = paceVals.indexOf(bestPace);

  // Row height: distribute available space evenly, min 48 max 72
  const TITLE_H  = 48;
  const LEGEND_H = 40;
  const AVG_H    = 52;
  const availH   = contentEndY - cardTop - LEGEND_H - AVG_H - 20;
  const maxRows  = Math.min(paceData.length, 10);
  const rowH     = Math.min(72, Math.max(48, Math.floor(availH / (maxRows || 1))));
  const cardH    = TITLE_H + maxRows * rowH + LEGEND_H;

  const barLabelW = 64;
  const barPaceW  = 80;
  const barStartX = pad + 16 + barLabelW;
  const barMaxW   = w - pad * 2 - 32 - barLabelW - barPaceW;

  let cardSvg = `
    <rect x="${pad}" y="${cardTop}" width="${w - pad * 2}" height="${cardH}" rx="20" fill="${CARD}"/>
    <rect x="${pad}" y="${cardTop}" width="${w - pad * 2}" height="${cardH}" rx="20" fill="none" stroke="${BDR}" stroke-width="1"/>
    <text x="${pad + 20}" y="${cardTop + 30}" font-family="${FONT}" font-size="13" font-weight="700" fill="${TXT2}" letter-spacing="2">KM SPLIT BREAKDOWN</text>
  `;

  for (let i = 0; i < maxRows; i++) {
    const split = paceData[i];
    const rowY  = cardTop + TITLE_H + i * rowH;
    const midY  = rowY + rowH / 2;

    // Separator
    if (i > 0) cardSvg += `<line x1="${pad + 16}" y1="${rowY}" x2="${w - pad - 16}" y2="${rowY}" stroke="${BDR}" stroke-width="0.5"/>`;

    // Bar width: slower = longer (15 % → 100 % linear across pace range)
    const barRatio = 0.15 + 0.85 * ((split.paceSeconds - bestPace) / paceRange);
    const barW     = Math.max(12, barMaxW * barRatio);
    const color    = splitPaceColor(split.paceSeconds, avgPaceSec);
    const isBest   = i === bestIdx;

    // Km label
    cardSvg += `<text x="${pad + 20}" y="${midY + 6}" font-family="${FONT}" font-size="15" font-weight="600" fill="${TXT2}">Km ${split.km}</text>`;

    // Track
    cardSvg += `<rect x="${barStartX}" y="${midY - 9}" width="${barMaxW}" height="18" rx="9" fill="${TRACK}"/>`;

    // Fill
    cardSvg += `<rect x="${barStartX}" y="${midY - 9}" width="${barW}" height="18" rx="9" fill="${color}"/>`;

    // BEST badge
    if (isBest && maxRows > 1) {
      cardSvg += `<text x="${barStartX + barW + 6}" y="${midY + 5}" font-family="${FONT}" font-size="10" font-weight="700" fill="${C.green}" letter-spacing="0.5">BEST</text>`;
    }

    // Pace value
    cardSvg += `<text x="${w - pad - 20}" y="${midY + 6}" font-family="${FONT}" font-size="17" font-weight="700" fill="${color}" text-anchor="end">${esc(split.pace)}</text>`;
  }

  // Legend
  const legendY = cardTop + TITLE_H + maxRows * rowH + 12;
  const legendItems = [
    { col: C.green,  label: "On pace" },
    { col: C.yellow, label: "Slightly slower" },
    { col: C.orange, label: "Notably slow" },
  ];
  const lItemW = (w - pad * 2 - 32) / 3;
  legendItems.forEach(({ col, label }, idx) => {
    const lx = pad + 16 + idx * lItemW;
    cardSvg += `<circle cx="${lx + 6}" cy="${legendY + 8}" r="5" fill="${col}"/>
      <text x="${lx + 16}" y="${legendY + 13}" font-family="${FONT}" font-size="11" fill="${TXT2}">${label}</text>`;
  });

  // Avg pace footer
  const avgY = cardTop + cardH + 28;
  const avgSvg = maxRows > 0 ? `
    <text x="${pad + 16}" y="${avgY + 18}" font-family="${FONT}" font-size="13" font-weight="600" fill="${TXT2}" letter-spacing="1">AVG PACE</text>
    <text x="${w - pad - 16}" y="${avgY + 18}" font-family="${FONT}" font-size="24" font-weight="800" fill="${C.cyan}" text-anchor="end">${esc(run.avgPace || "--:--")} /km</text>
  ` : "";

  return `
    ${globalDefs(w, h)}
    <rect width="${w}" height="${h}" fill="${BG}"/>
    ${headerSvg}
    ${cardSvg}
    ${avgSvg}
  `;
}

function buildMinimalSvg(w: number, h: number, run: RunDataForImage, userName?: string): string {
  const cx = w / 2;
  const contentEndY = h - LOGO_ZONE_H;
  const cy = contentEndY * 0.4;

  const topY = cy - 110;
  const nameDate = userName
    ? `${esc(userName)}  ·  ${esc(formatDate(run.completedAt, run.timezone))}`
    : esc(formatDate(run.completedAt, run.timezone));
  const topText = `<text x="${cx}" y="${topY}" font-family="${FONT}" font-size="17" font-weight="500" fill="${C.textLight}" text-anchor="middle" letter-spacing="0.5">${nameDate}</text>`;

  const lines = `
    <line x1="${w * 0.12}" y1="${cy - 80}" x2="${w * 0.88}" y2="${cy - 80}" stroke="url(#fadeLine)" stroke-width="1"/>
    <line x1="${w * 0.12}" y1="${cy + 70}" x2="${w * 0.88}" y2="${cy + 70}" stroke="url(#fadeLine)" stroke-width="1"/>
  `;

  const heroDistance = `
    <text x="${cx}" y="${cy + 10}" font-family="${FONT}" font-size="120" font-weight="900" fill="${C.textDark}" text-anchor="middle" letter-spacing="-4">${esc(run.distance?.toFixed(2) || "0")}</text>
    <text x="${cx}" y="${cy + 48}" font-family="${FONT}" font-size="22" font-weight="700" fill="${C.cyan}" text-anchor="middle" letter-spacing="8">KILOMETERS</text>
  `;

  const subY = cy + 110;
  const subStats = `
    <text x="${w * 0.3}" y="${subY}" font-family="${FONT}" font-size="11" font-weight="600" fill="${C.textMuted}" text-anchor="middle" letter-spacing="2">DURATION</text>
    <text x="${w * 0.3}" y="${subY + 28}" font-family="${FONT}" font-size="24" font-weight="700" fill="${C.textDark}" text-anchor="middle">${esc(formatDuration(run.duration || 0))}</text>
    <text x="${w * 0.7}" y="${subY}" font-family="${FONT}" font-size="11" font-weight="600" fill="${C.textMuted}" text-anchor="middle" letter-spacing="2">AVG PACE</text>
    <text x="${w * 0.7}" y="${subY + 28}" font-family="${FONT}" font-size="24" font-weight="700" fill="${C.textDark}" text-anchor="middle">${esc(run.avgPace || "--:--")} /km</text>
    <line x1="${cx}" y1="${subY - 10}" x2="${cx}" y2="${subY + 36}" stroke="${C.border}" stroke-width="1"/>
  `;

  return `
    ${globalDefs(w, h)}
    <rect width="${w}" height="${h}" fill="${C.bg}"/>
    ${topText}
    ${lines}
    ${heroDistance}
    ${subStats}
  `;
}

function buildNoDataChart(px: number, py: number, w: number, h: number, s: number, color: string, label: string): string {
  const rx = Math.round(12 * s);
  const labelFontSize = Math.round(11 * s);
  const labelY = py + Math.round(20 * s);
  const msgFontSize = Math.round(12 * s);
  const msgY = py + Math.round(h / 2) + Math.round(msgFontSize * 0.4);
  return `
    <rect x="${px}" y="${py}" width="${w}" height="${h}" rx="${rx}" fill="${C.bgCard}" filter="url(#softShadow)"/>
    <rect x="${px}" y="${py}" width="${w}" height="${h}" rx="${rx}" fill="none" stroke="${C.border}" stroke-width="1"/>
    <text x="${px + w / 2}" y="${labelY}" font-family="${FONT}" font-size="${labelFontSize}" font-weight="600" fill="${C.textMuted}" text-anchor="middle" letter-spacing="1">${esc(label)}</text>
    <text x="${px + w / 2}" y="${msgY}" font-family="${FONT}" font-size="${msgFontSize}" fill="${color}" text-anchor="middle" opacity="0.55">No data for this run</text>
  `;
}

// ── Elevation profile (Hill Profile template + elevation chart sticker) ─────

interface ElevPoint { d: number; alt: number } // d = metres from the start

/**
 * The run's altitude against distance, from the GPS track. Distance is scaled to the
 * saved distance so the axis ends where the run did. Lightly smoothed (GPS/barometer
 * jitter) and bucketed to at most `maxPts`. Null when the track has no altitude —
 * never estimated from anything else.
 */
function elevationProfile(run: RunDataForImage, maxPts = 160): ElevPoint[] | null {
  const track = run.gpsTrack ?? [];
  if (track.length < 2) return null;
  const raw: ElevPoint[] = [];
  let d = 0;
  for (let i = 0; i < track.length; i++) {
    const p = track[i];
    if (i > 0) {
      const step = haversineMeters(track[i - 1], p);
      if (Number.isFinite(step) && step < 500) d += step; // ignore teleport jumps
    }
    const a = p.elevation ?? p.alt ?? p.altitude;
    if (typeof a === "number" && Number.isFinite(a) && a > -500 && a < 9000) raw.push({ d, alt: a });
  }
  if (raw.length < 5 || d < 50) return null;
  const saved = (run.distance || 0) * 1000;
  const k = saved > 0 && Math.abs(saved - d) / d < 0.25 ? saved / d : 1;
  // 5-point centred mean
  const sm = raw.map((p, i) => {
    let sum = 0, n = 0;
    for (let j = Math.max(0, i - 2); j <= Math.min(raw.length - 1, i + 2); j++) { sum += raw[j].alt; n++; }
    return { d: p.d * k, alt: sum / n };
  });
  const total = sm[sm.length - 1].d;
  if (sm.length <= maxPts) return sm;
  const out: ElevPoint[] = [];
  const bucket = total / maxPts;
  let bi = 0;
  for (let b = 0; b < maxPts; b++) {
    const end = (b + 1) * bucket;
    let sum = 0, n = 0, lastD = b * bucket;
    while (bi < sm.length && (sm[bi].d <= end || b === maxPts - 1)) { sum += sm[bi].alt; lastD = sm[bi].d; n++; bi++; }
    if (n > 0) out.push({ d: lastD, alt: sum / n });
  }
  out[0] = { d: 0, alt: out[0].alt };
  return out.length >= 2 ? out : null;
}

/** Gain and loss: the saved figures when present, else counted from the profile (2 m hysteresis). */
function elevationGainLoss(run: RunDataForImage, prof: ElevPoint[] | null): { gain: number | null; loss: number | null } {
  let gain = typeof run.elevationGain === "number" ? run.elevationGain : null;
  let loss = typeof run.elevationLoss === "number" ? run.elevationLoss : null;
  if ((gain == null || loss == null) && prof && prof.length >= 2) {
    let g = 0, l = 0, anchor = prof[0].alt;
    for (const p of prof) {
      const diff = p.alt - anchor;
      if (diff >= 2) { g += diff; anchor = p.alt; } else if (diff <= -2) { l -= diff; anchor = p.alt; }
    }
    if (gain == null) gain = g;
    if (loss == null) loss = l;
  }
  return { gain, loss };
}

/** Grade colour, same 3 / 6 / 10 % vocabulary as the coach. */
function gradeColor(gradePct: number): string {
  const g = Math.abs(gradePct);
  if (g < 3) return C.green;
  if (g < 6) return C.yellow;
  if (g < 10) return C.orange;
  return C.red;
}

function fmtKm(m: number): string {
  const km = m / 1000;
  return km >= 10 ? km.toFixed(0) : km.toFixed(1);
}

/** Up / down triangle as a path (doesn't depend on the font having arrows). */
function triangle(cx: number, cy: number, size: number, up: boolean, color: string): string {
  const h = size * 0.85, half = size / 2;
  return up
    ? `<path d="M${cx - half},${cy + h / 2} L${cx + half},${cy + h / 2} L${cx},${cy - h / 2} Z" fill="${color}"/>`
    : `<path d="M${cx - half},${cy - h / 2} L${cx + half},${cy - h / 2} L${cx},${cy + h / 2} Z" fill="${color}"/>`;
}

/**
 * Area profile with grade-coloured line, altitude labels and km ticks, inside the box
 * (x, y, w, h). Returns "" with fewer than 2 points.
 */
function buildProfileChart(
  x: number, y: number, w: number, h: number, prof: ElevPoint[],
  opts: { txt: string; grid: string; fontSize: number; gradeColours: boolean; color: string; idSuffix: string;
          /** The run's saved lowest/highest altitude: the labels use them so they match the stats. */
          savedLo?: number; savedHi?: number }
): string {
  if (prof.length < 2) return "";
  const labelW = opts.fontSize * 3.8;
  const axisH = opts.fontSize * 1.9;
  const cx0 = x + labelW, cw = w - labelW, ch = h - axisH;
  let lo = Infinity, hi = -Infinity;
  for (const p of prof) { if (p.alt < lo) lo = p.alt; if (p.alt > hi) hi = p.alt; }
  // Smoothing shaves a metre or two off the extremes; label the saved ones when they're close.
  if (typeof opts.savedHi === "number" && Math.abs(opts.savedHi - hi) < 15) hi = Math.max(hi, opts.savedHi);
  if (typeof opts.savedLo === "number" && Math.abs(opts.savedLo - lo) < 15) lo = Math.min(lo, opts.savedLo);
  // At least 20 m of vertical range so a flat run looks flat, not mountainous.
  const span = Math.max(hi - lo, 20);
  const mid = (hi + lo) / 2;
  const vMin = mid - span * 0.56, vMax = mid + span * 0.56;
  const total = prof[prof.length - 1].d || 1;
  const X = (d: number) => cx0 + (d / total) * cw;
  const Y = (a: number) => y + ch - ((a - vMin) / (vMax - vMin)) * ch;

  const pts = prof.map(p => `${X(p.d).toFixed(1)},${Y(p.alt).toFixed(1)}`);
  const area = `${X(0).toFixed(1)},${(y + ch).toFixed(1)} ${pts.join(" ")} ${X(total).toFixed(1)},${(y + ch).toFixed(1)}`;
  const gid = `elevFill_${opts.idSuffix}`;
  let svg = `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${opts.color}" stop-opacity="0.45"/>
      <stop offset="100%" stop-color="${opts.color}" stop-opacity="0.04"/>
    </linearGradient></defs>`;

  // Grid + altitude labels (top, bottom)
  for (const a of [hi, lo]) {
    const gy = Y(a);
    svg += `<line x1="${cx0}" y1="${gy.toFixed(1)}" x2="${x + w}" y2="${gy.toFixed(1)}" stroke="${opts.grid}" stroke-width="1" stroke-dasharray="4 5"/>`;
    svg += `<text x="${cx0 - opts.fontSize * 0.5}" y="${(gy + opts.fontSize * 0.35).toFixed(1)}" font-family="${FONT}" font-size="${opts.fontSize}" font-weight="600" fill="${opts.txt}" text-anchor="end">${Math.round(a)} m</text>`;
  }
  svg += `<polygon points="${area}" fill="url(#${gid})"/>`;

  if (opts.gradeColours) {
    // Colour each ~100 m stretch by its grade
    let segStart = 0;
    for (let i = 1; i < prof.length; i++) {
      if (prof[i].d - prof[segStart].d < 100 && i < prof.length - 1) continue;
      const dd = prof[i].d - prof[segStart].d;
      const grade = dd > 0 ? ((prof[i].alt - prof[segStart].alt) / dd) * 100 : 0;
      const seg = prof.slice(segStart, i + 1).map(p => `${X(p.d).toFixed(1)},${Y(p.alt).toFixed(1)}`).join(" ");
      svg += `<polyline points="${seg}" fill="none" stroke="${gradeColor(grade)}" stroke-width="${(opts.fontSize * 0.32).toFixed(1)}" stroke-linecap="round" stroke-linejoin="round"/>`;
      segStart = i;
    }
  } else {
    svg += `<polyline points="${pts.join(" ")}" fill="none" stroke="${opts.color}" stroke-width="${(opts.fontSize * 0.25).toFixed(1)}" stroke-linecap="round" stroke-linejoin="round"/>`;
  }

  // Distance axis: start, a few whole-km ticks, end
  const baseY = y + ch;
  svg += `<line x1="${cx0}" y1="${baseY}" x2="${x + w}" y2="${baseY}" stroke="${opts.grid}" stroke-width="1"/>`;
  const labY = baseY + opts.fontSize * 1.45;
  const totalKm = total / 1000;
  const stepKm = totalKm <= 3 ? 0.5 : totalKm <= 8 ? 1 : totalKm <= 16 ? 2 : totalKm <= 30 ? 5 : 10;
  const ticks: number[] = [0];
  for (let km = stepKm; km < totalKm - stepKm * 0.4; km += stepKm) ticks.push(km * 1000);
  ticks.push(total);
  ticks.forEach((t, i) => {
    const tx = X(t);
    const anchor = i === 0 ? "start" : i === ticks.length - 1 ? "end" : "middle";
    const label = i === ticks.length - 1 ? `${fmtKm(t)} km` : fmtKm(t);
    svg += `<text x="${tx.toFixed(1)}" y="${labY.toFixed(1)}" font-family="${FONT}" font-size="${opts.fontSize}" font-weight="600" fill="${opts.txt}" text-anchor="${anchor}">${label}</text>`;
  });
  return svg;
}

function buildElevationProfileSvg(w: number, h: number, run: RunDataForImage, userName?: string): string {
  const pad = 40;
  const cx = w / 2;
  const contentEndY = h - LOGO_ZONE_H - LOGO_GRADIENT_H * 0.4;
  const BG = "#0A0F1A", CARD = "#111827", TXT = "#E2E8F0", TXT2 = "#94A3B8", BDR = "rgba(255,255,255,0.10)";
  const UP = "#FF8A3D", DOWN = "#38BDF8";
  const tall = h / w > 1.5, square = h / w < 1.1;

  const prof = elevationProfile(run);
  const { gain, loss } = elevationGainLoss(run, prof);
  let hiAlt: number | null = typeof run.maxElevation === "number" ? run.maxElevation : null;
  if (hiAlt == null && prof) hiAlt = Math.max(...prof.map(p => p.alt));

  let y = tall ? 78 : 58;
  let svg = `${globalDefs(w, h)}<rect width="${w}" height="${h}" fill="${BG}"/>`;
  if (userName) { svg += `<text x="${cx}" y="${y}" font-family="${FONT}" font-size="24" font-weight="700" fill="${TXT}" text-anchor="middle">${esc(userName)}</text>`; y += 32; }
  svg += `<text x="${cx}" y="${y}" font-family="${FONT}" font-size="15" fill="${TXT2}" text-anchor="middle" letter-spacing="0.5">${esc(formatDate(run.completedAt, run.timezone))}</text>`;
  y += square ? 50 : 62;
  svg += `<text x="${cx}" y="${y}" font-family="${FONT}" font-size="${square ? 34 : 40}" font-weight="900" fill="${TXT}" text-anchor="middle" letter-spacing="1">${esc((run.name || "Hill Run").toUpperCase())}</text>`;
  const heroFs = square ? 76 : 96;
  y += heroFs + (square ? 14 : 30);

  // ── Gain / loss hero ───────────────────────────────────────────────
  const colW = (w - pad * 2) / 2;
  const hero = (colX: number, value: number | null, label: string, up: boolean, color: string) => {
    const mid = colX + colW / 2;
    const val = value == null ? "--" : String(Math.round(value));
    // value + unit centred together
    const valW = val.length * heroFs * 0.6, unitFs = heroFs * 0.34, unitW = unitFs * 1.3;
    const startX = mid - (valW + unitW + heroFs * 0.45) / 2;
    return triangle(startX + heroFs * 0.18, y - heroFs * 0.33, heroFs * 0.34, up, color)
      + `<text x="${startX + heroFs * 0.45}" y="${y}" font-family="${FONT}" font-size="${heroFs}" font-weight="900" fill="${TXT}" letter-spacing="-2">${val}</text>`
      + `<text x="${startX + heroFs * 0.45 + valW + 6}" y="${y}" font-family="${FONT}" font-size="${unitFs}" font-weight="600" fill="${TXT2}">m</text>`
      + `<text x="${mid}" y="${y + heroFs * 0.42}" font-family="${FONT}" font-size="15" font-weight="700" fill="${color}" text-anchor="middle" letter-spacing="3">${label}</text>`;
  };
  svg += hero(pad, gain, "ELEVATION GAIN", true, UP);
  svg += hero(pad + colW, loss, "ELEVATION LOSS", false, DOWN);
  svg += `<line x1="${cx}" y1="${y - heroFs * 0.8}" x2="${cx}" y2="${y + heroFs * 0.45}" stroke="${BDR}" stroke-width="1"/>`;
  y += heroFs * 0.42 + (square ? 30 : 44);

  // ── Stats row (reserved at the bottom) ─────────────────────────────
  const statsH = square ? 96 : 120;
  const statsTop = contentEndY - statsH;

  // ── Profile card ───────────────────────────────────────────────────
  const cardTop = y, cardH = statsTop - 24 - cardTop;
  svg += `<rect x="${pad - 12}" y="${cardTop}" width="${w - (pad - 12) * 2}" height="${cardH}" rx="24" fill="${CARD}"/>`;
  svg += `<rect x="${pad - 12}" y="${cardTop}" width="${w - (pad - 12) * 2}" height="${cardH}" rx="24" fill="none" stroke="${BDR}" stroke-width="1"/>`;
  svg += `<text x="${pad + 12}" y="${cardTop + 38}" font-family="${FONT}" font-size="14" font-weight="700" fill="${TXT2}" letter-spacing="2.5">ELEVATION PROFILE</text>`;
  if (prof) {
    // Grade legend, top right
    const legend: Array<[string, string]> = [["< 3%", C.green], ["3–6%", C.yellow], ["6–10%", C.orange], ["10%+", C.red]];
    let lx = w - pad - 8;
    for (let i = legend.length - 1; i >= 0; i--) {
      const [t, c] = legend[i];
      const tw = t.length * 7.6;
      svg += `<text x="${lx}" y="${cardTop + 38}" font-family="${FONT}" font-size="13" font-weight="600" fill="${TXT2}" text-anchor="end">${esc(t)}</text>`;
      svg += `<rect x="${lx - tw - 20}" y="${cardTop + 29}" width="14" height="5" rx="2.5" fill="${c}"/>`;
      lx -= tw + 34;
    }
    svg += buildProfileChart(pad + 4, cardTop + 70, w - pad * 2 - 16, cardH - 96, prof,
      { txt: TXT2, grid: "rgba(255,255,255,0.12)", fontSize: 15, gradeColours: true, color: UP, idSuffix: "tpl",
        savedLo: run.minElevation, savedHi: run.maxElevation });
  } else {
    svg += `<text x="${cx}" y="${cardTop + cardH / 2}" font-family="${FONT}" font-size="20" fill="${TXT2}" text-anchor="middle">No altitude was recorded for this run</text>`;
  }

  // ── Stats ──────────────────────────────────────────────────────────
  const stats: Array<[string, string, string]> = [
    ["DISTANCE", (run.distance || 0).toFixed(2), "km"],
    ["TIME", formatDuration(run.duration || 0), ""],
    ["STEEPEST", typeof run.steepestIncline === "number" && run.steepestIncline > 0 ? `${Math.round(run.steepestIncline)}` : "--", "%"],
    ["HIGHEST", hiAlt != null ? `${Math.round(hiAlt)}` : "--", "m"],
  ];
  const sw = (w - pad * 2) / stats.length;
  stats.forEach(([label, value, unit], i) => {
    const sx = pad + sw * i + sw / 2;
    if (i > 0) svg += `<line x1="${pad + sw * i}" y1="${statsTop + 10}" x2="${pad + sw * i}" y2="${statsTop + statsH - 10}" stroke="${BDR}" stroke-width="1"/>`;
    svg += `<text x="${sx}" y="${statsTop + 26}" font-family="${FONT}" font-size="13" font-weight="700" fill="${TXT2}" text-anchor="middle" letter-spacing="2">${label}</text>`;
    svg += `<text x="${sx}" y="${statsTop + (square ? 70 : 78)}" font-family="${FONT}" font-size="${square ? 34 : 40}" font-weight="800" fill="${TXT}" text-anchor="middle">${esc(value)}${unit && value !== "--" ? `<tspan dx="4" font-size="${square ? 16 : 18}" font-weight="600" fill="${TXT2}">${unit}</tspan>` : ""}</text>`;
  });
  return svg;
}

// ── Chart stickers ───────────────────────────────────────────────────────────

/** Rolling mean over `win` points either side. */
function rollingMean(v: number[], win: number): number[] {
  return v.map((_, i) => {
    let s = 0, n = 0;
    for (let j = Math.max(0, i - win); j <= Math.min(v.length - 1, i + win); j++) { s += v[j]; n++; }
    return s / n;
  });
}

/**
 * Line-chart sticker: title + headline figure on top, the line with its top/bottom
 * values on the left, start/end labels underneath. `invert` puts low values at the
 * top (pace: faster is higher).
 */
function buildChartSticker(
  px: number, py: number, s: number, transBg: boolean,
  o: { title: string; headline: string; color: string; series: number[]; invert?: boolean;
       fmt: (v: number) => string; xStart: string; xEnd: string; axisLo?: number; axisHi?: number }
): string {
  const w = Math.round(CHART_W * s), h = Math.round(CHART_H * s);
  const rx = Math.round(16 * s);
  const fs = (n: number) => Math.round(n * s);
  const TXT = transBg ? "#FFFFFF" : C.textDark;
  const TXT2 = transBg ? "rgba(255,255,255,0.75)" : C.textLight;
  const GRID = transBg ? "rgba(255,255,255,0.25)" : "rgba(15,23,42,0.10)";
  let svg = transBg ? "" : `<rect x="${px}" y="${py}" width="${w}" height="${h}" rx="${rx}" fill="${C.bgCard}" filter="url(#softShadow)"/>
    <rect x="${px}" y="${py}" width="${w}" height="${h}" rx="${rx}" fill="none" stroke="${C.border}" stroke-width="1"/>`;
  const padX = fs(16);
  svg += `<text x="${px + padX}" y="${py + fs(26)}" font-family="${FONT}" font-size="${fs(12)}" font-weight="700" fill="${TXT2}" letter-spacing="${(1.5 * s).toFixed(1)}">${esc(o.title)}</text>`;
  svg += `<text x="${px + w - padX}" y="${py + fs(28)}" font-family="${FONT}" font-size="${fs(19)}" font-weight="800" fill="${o.color}" text-anchor="end">${esc(o.headline)}</text>`;

  const v = o.series;
  let lo = o.axisLo ?? Math.min(...v), hi = o.axisHi ?? Math.max(...v);
  if (hi - lo < 1e-6) { lo -= 1; hi += 1; }
  const labelW = fs(46);
  const cx0 = px + padX + labelW, cy0 = py + fs(46);
  const cw = w - padX * 2 - labelW, ch = h - fs(46) - fs(34);
  const X = (i: number) => cx0 + (i / (v.length - 1)) * cw;
  const Y = (val: number) => {
    const t = (Math.min(Math.max(val, lo), hi) - lo) / (hi - lo);
    return cy0 + (o.invert ? t : 1 - t) * ch;
  };
  const topVal = o.invert ? lo : hi, botVal = o.invert ? hi : lo;
  for (const [val, gy] of [[topVal, cy0], [botVal, cy0 + ch]] as Array<[number, number]>) {
    svg += `<line x1="${cx0}" y1="${gy}" x2="${cx0 + cw}" y2="${gy}" stroke="${GRID}" stroke-width="1" stroke-dasharray="3 4"/>`;
    svg += `<text x="${cx0 - fs(6)}" y="${gy + fs(4)}" font-family="${FONT}" font-size="${fs(11)}" font-weight="600" fill="${TXT2}" text-anchor="end">${esc(o.fmt(val))}</text>`;
  }
  const pts = v.map((val, i) => `${X(i).toFixed(1)},${Y(val).toFixed(1)}`).join(" ");
  const baseY = o.invert ? cy0 + ch : cy0 + ch;
  svg += `<polygon points="${cx0},${baseY} ${pts} ${cx0 + cw},${baseY}" fill="${o.color}" opacity="0.14"/>`;
  svg += `<polyline points="${pts}" fill="none" stroke="${o.color}" stroke-width="${(2.6 * s).toFixed(1)}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const labY = cy0 + ch + fs(20);
  svg += `<text x="${cx0}" y="${labY}" font-family="${FONT}" font-size="${fs(11)}" font-weight="600" fill="${TXT2}">${esc(o.xStart)}</text>`;
  svg += `<text x="${cx0 + cw}" y="${labY}" font-family="${FONT}" font-size="${fs(11)}" font-weight="600" fill="${TXT2}" text-anchor="end">${esc(o.xEnd)}</text>`;
  return svg;
}

function buildElevationChartSticker(px: number, py: number, s: number, transBg: boolean, run: RunDataForImage): string {
  const prof = elevationProfile(run, 120);
  if (!prof) return buildNoDataChart(px, py, Math.round(CHART_W * s), Math.round(CHART_H * s), s, C.green, "ELEVATION");
  const w = Math.round(CHART_W * s), h = Math.round(CHART_H * s);
  const fs = (n: number) => Math.round(n * s);
  const { gain, loss } = elevationGainLoss(run, prof);
  const TXT2 = transBg ? "rgba(255,255,255,0.75)" : C.textLight;
  const GRID = transBg ? "rgba(255,255,255,0.25)" : "rgba(15,23,42,0.10)";
  let svg = transBg ? "" : `<rect x="${px}" y="${py}" width="${w}" height="${h}" rx="${fs(16)}" fill="${C.bgCard}" filter="url(#softShadow)"/>
    <rect x="${px}" y="${py}" width="${w}" height="${h}" rx="${fs(16)}" fill="none" stroke="${C.border}" stroke-width="1"/>`;
  svg += `<text x="${px + fs(16)}" y="${py + fs(26)}" font-family="${FONT}" font-size="${fs(12)}" font-weight="700" fill="${TXT2}" letter-spacing="${(1.5 * s).toFixed(1)}">ELEVATION</text>`;
  const headline = `+${Math.round(gain ?? 0)} m  −${Math.round(loss ?? 0)} m`;
  svg += `<text x="${px + w - fs(16)}" y="${py + fs(28)}" font-family="${FONT}" font-size="${fs(19)}" font-weight="800" fill="${C.green}" text-anchor="end">${esc(headline)}</text>`;
  svg += buildProfileChart(px + fs(12), py + fs(46), w - fs(28), h - fs(56), prof,
    { txt: TXT2, grid: GRID, fontSize: fs(11), gradeColours: false, color: C.green, idSuffix: `st_${px}_${py}`,
      savedLo: run.minElevation, savedHi: run.maxElevation });
  return svg;
}

function buildPaceChartSticker(px: number, py: number, s: number, transBg: boolean, run: RunDataForImage): string {
  const detailed = run.gpsTrack && run.gpsTrack.length >= 2
    ? computePointPaces(run.gpsTrack, run.paceSamples, run.paceData) : null;
  let series: number[] = detailed && detailed.length >= 10
    ? sampleData(rollingMean(detailed.filter(p => p >= 120 && p <= 1800), 6), 70)
    : (run.paceData ?? []).map(p => p.paceSeconds).filter(p => p >= 120 && p <= 1800);
  if (series.length < 2) return buildNoDataChart(px, py, Math.round(CHART_W * s), Math.round(CHART_H * s), s, C.orange, "PACE");
  // Axis from the 5th–95th percentile so a stop at a crossing doesn't flatten the rest.
  const sorted = [...series].sort((a, b) => a - b);
  const lo = percentileOf(sorted, 0.05), hi = Math.max(percentileOf(sorted, 0.95), lo + 15);
  const avg = run.avgPace && paceToSeconds(run.avgPace) > 0 ? run.avgPace : fmtPaceSec(series.reduce((a, b) => a + b, 0) / series.length);
  return buildChartSticker(px, py, s, transBg, {
    title: "PACE", headline: `${avg} /km avg`, color: C.orange, series, invert: true,
    fmt: fmtPaceSec, xStart: "0", xEnd: `${(run.distance || 0).toFixed(1)} km`, axisLo: lo, axisHi: hi,
  });
}

function buildHeartRateChartSticker(px: number, py: number, s: number, transBg: boolean, run: RunDataForImage): string {
  const hr = (run.heartRateData ?? []).map(h => h.value).filter(v => v >= 40 && v <= 230);
  if (hr.length < 2) return buildNoDataChart(px, py, Math.round(CHART_W * s), Math.round(CHART_H * s), s, C.red, "HEART RATE");
  const series = sampleData(rollingMean(hr, Math.max(1, Math.round(hr.length / 150))), 70);
  const avg = Math.round(run.avgHeartRate ?? hr.reduce((a, b) => a + b, 0) / hr.length);
  const max = Math.round(run.maxHeartRate ?? Math.max(...hr));
  const lo = Math.min(...series), hi = Math.max(...series, lo + 10);
  return buildChartSticker(px, py, s, transBg, {
    title: "HEART RATE", headline: `${avg} avg · ${max} max`, color: C.red, series,
    fmt: (v) => String(Math.round(v)), xStart: "0:00", xEnd: formatDuration(run.duration || 0), axisLo: lo, axisHi: hi,
  });
}

// ── Badges & Awards (template "achievement" + "badges-earned" sticker) ───────

/** Same tier metals as the apps' medals (Android BadgeMedal.kt tierStyle, iOS BadgeMedal). */
const TIER_STYLE: Record<string, { label: string; rim: string[]; accent: string }> = {
  bronze:    { label: "Bronze",    rim: ["#F2B98A", "#9A5B2C", "#E09A62", "#7A4520", "#F2B98A"], accent: "#F0A86E" },
  silver:    { label: "Silver",    rim: ["#F4F7FA", "#9AA5B1", "#E3E8EE", "#7C8794", "#F4F7FA"], accent: "#DCE3EA" },
  gold:      { label: "Gold",      rim: ["#FFF0A8", "#D9A21B", "#FFE070", "#B07D0E", "#FFF0A8"], accent: "#FFD54F" },
  platinum:  { label: "Platinum",  rim: ["#E8FBFF", "#5CCFF2", "#CFF4FF", "#2A9CC4", "#E8FBFF"], accent: "#7FE3FF" },
  legendary: { label: "Legendary", rim: ["#B66DFF", "#FF5FA2", "#FFB347", "#6E8BFF", "#B66DFF"], accent: "#FF8AD8" },
};
const tierOf = (t: string) => TIER_STYLE[t] ?? TIER_STYLE.bronze;

/** Scalloped rosette (16 bumps), as the apps draw it. */
function rosettePathD(cx: number, cy: number, outer: number, inner: number, bumps = 16): string {
  const steps = bumps * 8;
  let d = "";
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * 2 * Math.PI - Math.PI / 2;
    const r = inner + (outer - inner) * ((Math.cos(a * bumps) + 1) / 2);
    d += `${i === 0 ? "M" : "L"}${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`;
  }
  return d + "Z";
}

let medalSeq = 0;
/** The badge medal at (cx, cy), radius r: glow, metal rosette, dark face, accent ring, sheen, icon. */
export function buildMedalSvg(cx: number, cy: number, r: number, tier: string, icon: string): string {
  const st = tierOf(tier);
  const id = `md${medalSeq++}`;
  const outer = r * 0.92, face = outer * 0.76;
  const iconSize = r * 0.74, sc = iconSize / 24;
  const stops = st.rim.map((c, i) => `<stop offset="${(i / (st.rim.length - 1)) * 100}%" stop-color="${c}"/>`).join("");
  const sheenR = face * 0.8;
  const a1 = (200 * Math.PI) / 180, a2 = (310 * Math.PI) / 180;
  return `
    <defs>
      <radialGradient id="${id}g" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="${st.accent}" stop-opacity="0.45"/><stop offset="100%" stop-color="${st.accent}" stop-opacity="0"/></radialGradient>
      <linearGradient id="${id}r" x1="0" y1="0" x2="1" y2="1">${stops}</linearGradient>
      <radialGradient id="${id}f" cx="35%" cy="30%" r="80%"><stop offset="0%" stop-color="#1C2638"/><stop offset="100%" stop-color="#0A0F1A"/></radialGradient>
    </defs>
    <circle cx="${cx}" cy="${cy}" r="${r * 1.25}" fill="url(#${id}g)"/>
    <path d="${rosettePathD(cx, cy, outer, outer * 0.9)}" fill="url(#${id}r)"/>
    <circle cx="${cx}" cy="${cy}" r="${face}" fill="url(#${id}f)"/>
    <circle cx="${cx}" cy="${cy}" r="${face * 0.9}" fill="none" stroke="${st.accent}" stroke-opacity="0.85" stroke-width="${(r * 0.035).toFixed(1)}"/>
    <path d="M${(cx + sheenR * Math.cos(a1)).toFixed(1)},${(cy + sheenR * Math.sin(a1)).toFixed(1)} A${sheenR},${sheenR} 0 0 1 ${(cx + sheenR * Math.cos(a2)).toFixed(1)},${(cy + sheenR * Math.sin(a2)).toFixed(1)}" fill="none" stroke="#FFFFFF" stroke-opacity="0.22" stroke-width="${(r * 0.06).toFixed(1)}" stroke-linecap="round"/>
    <g transform="translate(${(cx - iconSize / 2).toFixed(1)},${(cy - iconSize / 2).toFixed(1)}) scale(${sc.toFixed(3)})" fill="none" stroke="${st.accent}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${BADGE_ICON_SVG[icon] ?? BADGE_ICON_SVG.trophy}</g>`;
}

/** Text wrapped to at most `maxLines` lines of ~`maxChars` characters (ellipsis on overflow). */
function wrapText(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length > maxChars && cur) { lines.push(cur); cur = w; } else cur = (cur + " " + w).trim();
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) { lines.length = maxLines; lines[maxLines - 1] = lines[maxLines - 1].replace(/\s*\S*$/, "") + "…"; }
  return lines;
}

function rarityLine(p: number): string {
  if (!(p > 0)) return "";
  if (p < 1) return "Held by fewer than 1% of Ai Run Coach runners";
  return `Held by ${Math.round(p)}% of Ai Run Coach runners`;
}

function buildAchievementSvg(w: number, h: number, run: RunDataForImage, userName?: string): string {
  const cx = w / 2;
  const contentEnd = h - LOGO_ZONE_H - LOGO_GRADIENT_H * 0.5;
  const BG = "#070B14", TXT = "#F1F5F9", TXT2 = "#94A3B8", BDR = "rgba(255,255,255,0.10)", CARD = "rgba(255,255,255,0.04)";
  const tall = h / w > 1.5, square = h / w < 1.1;
  const b = run.badges;
  const onRun = b?.earnedOnRun ?? [];
  const pbs = b?.personalBests ?? [];
  const hero: ShareBadge | null = onRun[0] ?? (pbs.length
    ? { name: pbs[0].title.replace(/^Personal Best\s*/i, "") + " personal best", description: pbs[0].title, tier: "gold", icon: "trophy", points: 0, rarityPercent: 0 }
    : null);
  const mode: "badges" | "pb" | "cabinet" = onRun.length ? "badges" : pbs.length ? "pb" : "cabinet";
  const heroTier = tierOf(hero?.tier ?? "gold");

  let svg = `${globalDefs(w, h)}<rect width="${w}" height="${h}" fill="${BG}"/>
    <defs><radialGradient id="achSpot" cx="50%" cy="34%" r="60%">
      <stop offset="0%" stop-color="${heroTier.accent}" stop-opacity="0.16"/><stop offset="100%" stop-color="${heroTier.accent}" stop-opacity="0"/>
    </radialGradient></defs>
    <rect width="${w}" height="${h}" fill="url(#achSpot)"/>`;

  let y = tall ? 74 : 54;
  const who = userName ? `${esc(userName)}  ·  ${esc(formatDate(run.completedAt, run.timezone))}` : esc(formatDate(run.completedAt, run.timezone));
  svg += `<text x="${cx}" y="${y}" font-family="${FONT}" font-size="17" font-weight="600" fill="${TXT2}" text-anchor="middle">${who}</text>`;
  y += square ? 44 : 64;
  const kicker = mode === "badges" ? (onRun.length > 1 ? `${onRun.length} BADGES UNLOCKED` : "BADGE UNLOCKED")
    : mode === "pb" ? (pbs.length > 1 ? `${pbs.length} PERSONAL BESTS` : "NEW PERSONAL BEST") : "TROPHY CABINET";
  svg += `<text x="${cx}" y="${y}" font-family="${FONT}" font-size="${square ? 22 : 26}" font-weight="800" fill="${heroTier.accent}" text-anchor="middle" letter-spacing="6">${kicker}</text>`;

  // Bottom strip: the run, then the cabinet count
  const stripH = square ? 92 : 110;
  const stripTop = contentEnd - stripH;
  const strip = () => {
    let s = `<line x1="60" y1="${stripTop}" x2="${w - 60}" y2="${stripTop}" stroke="${BDR}"/>`;
    const items: Array<[string, string]> = [
      ["DISTANCE", `${(run.distance || 0).toFixed(2)} km`], ["TIME", formatDuration(run.duration || 0)], ["PACE", run.avgPace ? `${run.avgPace} /km` : "--"],
    ];
    if (b) items.push(["BADGES", `${b.cabinet.earned} / ${b.cabinet.total}`]);
    const cw = (w - 80) / items.length;
    items.forEach(([l, v], i) => {
      const sx = 40 + cw * i + cw / 2;
      s += `<text x="${sx}" y="${stripTop + 34}" font-family="${FONT}" font-size="13" font-weight="700" fill="${TXT2}" text-anchor="middle" letter-spacing="2">${l}</text>`;
      s += `<text x="${sx}" y="${stripTop + (square ? 72 : 78)}" font-family="${FONT}" font-size="${square ? 28 : 32}" font-weight="800" fill="${TXT}" text-anchor="middle">${esc(v)}</text>`;
    });
    return s;
  };

  if (mode === "cabinet") {
    // Top earned badges in a grid, best tier first
    const top = b?.cabinet.top ?? [];
    y += square ? 30 : 60;
    if (b) {
      svg += `<text x="${cx}" y="${y + 40}" font-family="${FONT}" font-size="${square ? 70 : 88}" font-weight="900" fill="${TXT}" text-anchor="middle" letter-spacing="-2">${b.cabinet.earned}<tspan font-size="${square ? 30 : 36}" fill="${TXT2}" font-weight="700"> / ${b.cabinet.total}</tspan></text>`;
      svg += `<text x="${cx}" y="${y + (square ? 80 : 90)}" font-family="${FONT}" font-size="16" font-weight="700" fill="${TXT2}" text-anchor="middle" letter-spacing="3">BADGES EARNED  ·  ${b.cabinet.points} POINTS</text>`;
      y += square ? 110 : 140;
    }
    const cols = tall ? 3 : 4, maxRows = tall ? 3 : 2;
    const rows = Math.min(maxRows, Math.ceil(top.length / cols));
    const cellW = (w - 80) / cols;
    const avail = stripTop - y - 20;
    const cellH = Math.min(cellW * 1.25, avail / Math.max(rows, 1));
    const mr = Math.min(cellW * 0.3, cellH * 0.3);
    top.slice(0, cols * maxRows).forEach((bd, i) => {
      const col = i % cols, row = Math.floor(i / cols);
      const rowCount = Math.min(cols, top.length - row * cols);
      const offset = (cols - rowCount) * cellW / 2;
      const mx = 40 + offset + cellW * col + cellW / 2, my = y + cellH * row + mr + 10;
      svg += buildMedalSvg(mx, my, mr, bd.tier, bd.icon);
      wrapText(bd.name, 13, 2).forEach((ln, j) => {
        svg += `<text x="${mx}" y="${my + mr + 30 + j * 20}" font-family="${FONT}" font-size="16" font-weight="700" fill="${TXT}" text-anchor="middle">${esc(ln)}</text>`;
      });
    });
    if (!top.length) svg += `<text x="${cx}" y="${(y + stripTop) / 2}" font-family="${FONT}" font-size="22" fill="${TXT2}" text-anchor="middle">Your first badge is one run away</text>`;
    return svg + strip();
  }

  // ── Hero medal ─────────────────────────────────────────────────────
  let extras = mode === "badges" ? onRun.slice(1, 5) : [];
  let pbLines = mode === "badges" ? pbs.slice(0, 3) : pbs.slice(1, 4);
  // Name, tier pill, description (+ rarity) and the gap below, as drawn further down.
  const textH = mode === "badges"
    ? (square ? 174 : 224) + (rarityLine(hero!.rarityPercent) ? 32 : 0)
    : (square ? 134 : 174);
  const minR = square ? 95 : 130;
  const heights = () => ({
    extrasH: extras.length ? (square ? 150 : 200) : 0,
    pbH: pbLines.length ? 52 + pbLines.length * 46 + 20 : 0,
  });
  const space = stripTop - y - 40;
  // Drop PB lines, then other badges, until the hero medal gets a decent size.
  const free = () => space - textH - heights().extrasH - heights().pbH;
  while (free() / 2 < minR && (pbLines.length > 1 || extras.length > 0)) {
    if (pbLines.length > 1) pbLines = pbLines.slice(0, pbLines.length - 1);
    else extras = extras.slice(0, extras.length - 1);
  }
  if (free() / 2 < minR && pbLines.length) pbLines = [];
  const { extrasH, pbH } = heights();
  const r = Math.max(70, Math.min(w * 0.22, free() / 2 - 10));
  const used = r * 2 + 20 + textH + extrasH + pbH;
  const top0 = y + 20 + Math.max(0, (space - used) / 2);
  const my = top0 + r + 10;
  svg += buildMedalSvg(cx, my, r, hero!.tier, hero!.icon);
  let ty = my + r + (square ? 54 : 70);
  svg += `<text x="${cx}" y="${ty}" font-family="${FONT}" font-size="${square ? 44 : 54}" font-weight="900" fill="${TXT}" text-anchor="middle">${esc(hero!.name)}</text>`;
  ty += square ? 40 : 48;
  if (mode === "badges") {
    const pill = `${heroTier.label.toUpperCase()}  ·  ${hero!.points} PTS`;
    const pw = pill.length * 11 + 40;
    svg += `<rect x="${cx - pw / 2}" y="${ty - 25}" width="${pw}" height="36" rx="18" fill="${heroTier.accent}" fill-opacity="0.14" stroke="${heroTier.accent}" stroke-opacity="0.6"/>`;
    svg += `<text x="${cx}" y="${ty - 1}" font-family="${FONT}" font-size="16" font-weight="800" fill="${heroTier.accent}" text-anchor="middle" letter-spacing="2">${pill}</text>`;
    ty += square ? 40 : 50;
    svg += `<text x="${cx}" y="${ty}" font-family="${FONT}" font-size="20" fill="${TXT}" text-anchor="middle" opacity="0.85">${esc(hero!.description)}</text>`;
    const rl = rarityLine(hero!.rarityPercent);
    if (rl) { ty += 32; svg += `<text x="${cx}" y="${ty}" font-family="${FONT}" font-size="17" font-weight="600" fill="${TXT2}" text-anchor="middle">${esc(rl)}</text>`; }
  } else {
    const imp = pbs[0].improvementPercent;
    svg += `<text x="${cx}" y="${ty}" font-family="${FONT}" font-size="20" fill="${TXT}" text-anchor="middle" opacity="0.85">${imp && imp > 0 ? `${imp.toFixed(1)}% faster than your previous best` : "Your fastest yet"}</text>`;
  }
  ty += square ? 40 : 56;

  // Other badges from this run
  if (extras.length) {
    const cw = (w - 120) / extras.length;
    const er = Math.min(cw * 0.3, square ? 42 : 56);
    extras.forEach((bd, i) => {
      const ex = 60 + cw * i + cw / 2, ey = ty + er;
      svg += buildMedalSvg(ex, ey, er, bd.tier, bd.icon);
      wrapText(bd.name, 14, 2).forEach((ln, j) => {
        svg += `<text x="${ex}" y="${ey + er + 26 + j * 19}" font-family="${FONT}" font-size="15" font-weight="700" fill="${TXT}" text-anchor="middle">${esc(ln)}</text>`;
      });
    });
    ty += extrasH;
  }

  // Personal bests
  if (pbLines.length) {
    svg += `<rect x="60" y="${ty}" width="${w - 120}" height="${pbH - 30}" rx="20" fill="${CARD}" stroke="${BDR}"/>`;
    svg += `<text x="88" y="${ty + 34}" font-family="${FONT}" font-size="13" font-weight="700" fill="${TXT2}" letter-spacing="2.5">${mode === "badges" ? "PERSONAL BESTS" : "ALSO A PERSONAL BEST"}</text>`;
    pbLines.forEach((pb, i) => {
      const ly = ty + 72 + i * 46;
      svg += `<g transform="translate(88,${ly - 19}) scale(1)" fill="none" stroke="${TIER_STYLE.gold.accent}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${BADGE_ICON_SVG.trophy}</g>`;
      svg += `<text x="124" y="${ly}" font-family="${FONT}" font-size="21" font-weight="700" fill="${TXT}">${esc(pb.title)}</text>`;
      if (pb.improvementPercent && pb.improvementPercent > 0) {
        svg += `<text x="${w - 88}" y="${ly}" font-family="${FONT}" font-size="19" font-weight="700" fill="${C.green}" text-anchor="end">${pb.improvementPercent.toFixed(1)}% faster</text>`;
      }
    });
  }
  return svg + strip();
}

/** Badges sticker: the badges this run earned (else the best of the cabinet), as medals. */
function buildBadgesSticker(px: number, py: number, s: number, transBg: boolean, run: RunDataForImage): string {
  const w = Math.round(380 * s), h = Math.round(170 * s);
  const fs = (n: number) => Math.round(n * s);
  const b = run.badges;
  const list = b?.earnedOnRun.length ? b.earnedOnRun : (b?.cabinet.top ?? []);
  const title = b?.earnedOnRun.length ? (b.earnedOnRun.length > 1 ? `${b.earnedOnRun.length} BADGES UNLOCKED` : "BADGE UNLOCKED") : "TROPHY CABINET";
  let svg = transBg ? "" : `<rect x="${px}" y="${py}" width="${w}" height="${h}" rx="${fs(18)}" fill="#0B1220" fill-opacity="0.94" filter="url(#softShadow)"/>
    <rect x="${px}" y="${py}" width="${w}" height="${h}" rx="${fs(18)}" fill="none" stroke="rgba(255,255,255,0.12)"/>`;
  svg += `<text x="${px + w / 2}" y="${py + fs(28)}" font-family="${FONT}" font-size="${fs(13)}" font-weight="800" fill="${tierOf(list[0]?.tier ?? "gold").accent}" text-anchor="middle" letter-spacing="${(2.5 * s).toFixed(1)}">${title}</text>`;
  const shown = list.slice(0, 3);
  if (!shown.length) {
    return svg + `<text x="${px + w / 2}" y="${py + h / 2 + fs(10)}" font-family="${FONT}" font-size="${fs(15)}" fill="#94A3B8" text-anchor="middle">No badges yet</text>`;
  }
  const cw = (w - fs(20)) / shown.length;
  const mr = Math.min(cw * 0.3, fs(36));
  shown.forEach((bd, i) => {
    const mx = px + fs(10) + cw * i + cw / 2, my = py + fs(44) + mr;
    svg += buildMedalSvg(mx, my, mr, bd.tier, bd.icon);
    const name = bd.name.length > 16 ? bd.name.slice(0, 15) + "…" : bd.name;
    svg += `<text x="${mx}" y="${my + mr + fs(22)}" font-family="${FONT}" font-size="${fs(13)}" font-weight="700" fill="#F1F5F9" text-anchor="middle">${esc(name)}</text>`;
  });
  return svg;
}

function buildStickerSvg(sticker: PlacedSticker, run: RunDataForImage, canvasW: number, canvasH: number): string {
  let px = Math.round(sticker.x * canvasW);
  let py = Math.round(sticker.y * canvasH);
  const s = sticker.scale || 1;
  const widget = STICKER_WIDGETS.find((wd) => wd.id === sticker.widgetId);
  const sw = Math.round((widget?.width ?? 200) * s);
  const sh = Math.round((widget?.height ?? 100) * s);
  // Keep the whole sticker on the canvas and above the brand banner. It used to be
  // dropped without a word when its bottom crossed the banner.
  px = Math.max(0, Math.min(px, canvasW - sw));
  py = Math.max(0, Math.min(py, canvasH - LOGO_ZONE_H - sh));
  const fontSize = Math.round(30 * s);
  const labelSize = Math.round(11 * s);
  const rx = Math.round(16 * s);

  let value = "";
  let unit = "";
  let label = "";
  let color = C.cyan;

  switch (sticker.widgetId) {
    case "stat-distance":
      value = run.distance?.toFixed(2) || "0"; unit = "km"; label = "DISTANCE"; color = C.cyan; break;
    case "stat-duration":
      value = formatDuration(run.duration || 0); unit = ""; label = "DURATION"; color = C.blue; break;
    case "stat-pace":
      value = run.avgPace || "--:--"; unit = "/km"; label = "AVG PACE"; color = C.orange; break;
    case "stat-heartrate":
      value = run.avgHeartRate?.toString() || "--"; unit = "bpm"; label = "AVG HR"; color = C.red; break;
    case "stat-calories":
      value = run.calories?.toString() || "--"; unit = "kcal"; label = "CALORIES"; color = C.yellow; break;
    case "stat-elevation":
      value = Math.round(elevationRangeFor(run)).toString(); unit = "m"; label = "ELEVATION"; color = C.green; break;
    case "stat-cadence":
      value = run.cadence?.toString() || "--"; unit = "spm"; label = "CADENCE"; color = C.cyan; break;
    case "stat-maxhr":
      value = run.maxHeartRate?.toString() || "--"; unit = "bpm"; label = "MAX HR"; color = C.red; break;
    case "stat-elevation-gain": {
      const { gain, loss } = elevationGainLoss(run, elevationProfile(run));
      value = `+${Math.round(gain ?? 0)} / −${Math.round(loss ?? 0)}`; unit = "m"; label = "ELEV GAIN / LOSS"; color = C.green; break;
    }
    case "chart-elevation":
      return buildElevationChartSticker(px, py, s, sticker.transparentBackground === true, run);
    case "chart-pace":
      return buildPaceChartSticker(px, py, s, sticker.transparentBackground === true, run);
    case "badges-earned":
      return buildBadgesSticker(px, py, s, sticker.transparentBackground === true, run);
    case "chart-heartrate":
      return buildHeartRateChartSticker(px, py, s, sticker.transparentBackground === true, run);
    case "text-custom": {
      const text = sticker.customText || run.name || "My Run";
      const maxW = Math.round(320 * s);
      const padX = Math.round(20 * s);
      const padY = Math.round(14 * s);
      const tFontSize = Math.round(22 * s);
      const bh = tFontSize + padY * 2;
      return `
        <rect x="${px}" y="${py}" width="${maxW}" height="${bh}" rx="${Math.round(12 * s)}" fill="${C.bgCard}" filter="url(#softShadow)" opacity="0.92"/>
        <rect x="${px}" y="${py}" width="${maxW}" height="${bh}" rx="${Math.round(12 * s)}" fill="none" stroke="${C.border}" stroke-width="1"/>
        <text x="${px + padX}" y="${py + padY + tFontSize * 0.75}" font-family="${FONT}" font-size="${tFontSize}" font-weight="700" fill="${C.textDark}">${esc(text)}</text>
      `;
    }
    case "badge-difficulty": {
      const diff = run.difficulty || "moderate";
      const diffColors: Record<string, string> = {
        easy: C.green, moderate: C.yellow, challenging: C.orange, hard: C.orange, extreme: C.red,
      };
      const dc = diffColors[diff] || C.yellow;
      const bw = Math.round(170 * s);
      const bh = Math.round(48 * s);
      return `
        <rect x="${px}" y="${py}" width="${bw}" height="${bh}" rx="${bh / 2}" fill="${C.bgCard}" stroke="${dc}" stroke-width="2" filter="url(#softShadow)"/>
        <text x="${px + bw / 2}" y="${py + bh / 2 + 6}" font-family="${FONT}" font-size="${Math.round(16 * s)}" font-weight="700" fill="${dc}" text-anchor="middle" letter-spacing="2">${esc(diff.toUpperCase())}</text>
      `;
    }
    case "badge-weather": {
      if (!run.weatherData?.temperature) return "";
      const bw = Math.round(190 * s);
      const bh = Math.round(48 * s);
      const weatherText = `${Math.round(run.weatherData.temperature)}°C ${run.weatherData.conditions || ""}`.trim();
      return `
        <rect x="${px}" y="${py}" width="${bw}" height="${bh}" rx="${bh / 2}" fill="${C.bgCard}" stroke="${C.border}" stroke-width="1.5" filter="url(#softShadow)"/>
        <text x="${px + bw / 2}" y="${py + bh / 2 + 6}" font-family="${FONT}" font-size="${Math.round(14 * s)}" font-weight="600" fill="${C.textMid}" text-anchor="middle">${esc(weatherText)}</text>
      `;
    }
    default:
      return "";
  }

  return `
    <rect x="${px}" y="${py}" width="${sw}" height="${sh}" rx="${rx}" fill="${C.bgCard}" filter="url(#softShadow)"/>
    <rect x="${px}" y="${py}" width="${sw}" height="${sh}" rx="${rx}" fill="none" stroke="${C.border}" stroke-width="1"/>
    <line x1="${px + 16}" y1="${py + 3}" x2="${px + sw - 16}" y2="${py + 3}" stroke="${color}" stroke-width="2" opacity="0.3" stroke-linecap="round"/>
    <text x="${px + sw / 2}" y="${py + labelSize + 10}" font-family="${FONT}" font-size="${labelSize}" font-weight="600" fill="${C.textMuted}" text-anchor="middle" letter-spacing="1">${label}</text>
    <text x="${px + sw / 2}" y="${py + sh / 2 + fontSize * 0.35}" font-family="${FONT}" font-size="${fontSize}" font-weight="800" fill="${color}" text-anchor="middle">${esc(value)}</text>
    ${unit ? `<text x="${px + sw / 2}" y="${py + sh - Math.round(10 * s)}" font-family="${FONT}" font-size="${labelSize}" font-weight="500" fill="${C.textMuted}" text-anchor="middle">${esc(unit)}</text>` : ""}
  `;
}

/** Intermediate layers only get composited again, so encode them fast, not small. */
const FAST_PNG = { compressionLevel: 1 } as const;

let cachedLogo: Buffer | null | undefined;
async function getLogoBuffer(): Promise<Buffer | null> {
  if (cachedLogo !== undefined) return cachedLogo;
  cachedLogo = await loadLogoBuffer();
  return cachedLogo;
}

async function loadLogoBuffer(): Promise<Buffer | null> {
  try {
    const logoPath = path.resolve("server/assets/logo.png");
    return await sharp(logoPath).resize(129, 129, { fit: "contain", background: { r: 255, g: 255, b: 255, alpha: 0 } }).png().toBuffer();
  } catch (e: any) {
    try {
      const altPath = path.resolve("attached_assets/logo_1772693744611.png");
      return await sharp(altPath).resize(129, 129, { fit: "contain", background: { r: 255, g: 255, b: 255, alpha: 0 } }).png().toBuffer();
    } catch {
      console.error("Logo not found:", e.message);
      return null;
    }
  }
}

/**
 * Renders the share image. `preview` (the editor's live preview) returns a half-size
 * JPEG, a fraction of the full PNG's bytes, so the editor updates quickly; Download /
 * Share get the full-size PNG.
 */
/**
 * The brand banner (gradient bleed, banner, logo, name, URL) as a full-size transparent PNG laid over
 * the bottom LOGO_ZONE_H of every image. Shared with the Session Ring video, which lays it over each frame.
 */
export async function brandOverlayPng(w: number, h: number): Promise<Buffer> {
  const logoBuffer = await getLogoBuffer();
    // ── Premium brand banner ──────────────────────────────────────────
    const bannerTop = h - LOGO_ZONE_H;
    const gradTop   = bannerTop - LOGO_GRADIENT_H;

    // Logo sits left, vertically centered in the solid banner
    const logoSize  = 96;
    const logoX     = 40;
    const logoY     = bannerTop + Math.round((LOGO_ZONE_H - logoSize) / 2);
    const textX     = logoX + logoSize + 20;

    // Text anchor points
    const midBanner = bannerTop + Math.round(LOGO_ZONE_H / 2);
    const brandTextY = midBanner - 8;
    const brandSubY  = midBanner + 36;
    const urlY       = h - 28;

    const brandSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
      <defs>
        <linearGradient id="brandFade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#0A0A1A" stop-opacity="0"/>
          <stop offset="100%" stop-color="#0A0A1A" stop-opacity="1"/>
        </linearGradient>
        <filter id="cyanGlow">
          <feGaussianBlur stdDeviation="3" result="blur"/>
          <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
        </filter>
      </defs>

      <!-- Gradient bleed — fades content into the banner -->
      <rect x="0" y="${gradTop}" width="${w}" height="${LOGO_GRADIENT_H}" fill="url(#brandFade)"/>

      <!-- Solid banner -->
      <rect x="0" y="${bannerTop}" width="${w}" height="${LOGO_ZONE_H}" fill="#0A0A1A"/>

      <!-- Glowing cyan accent line -->
      <line x1="0" y1="${bannerTop}" x2="${w}" y2="${bannerTop}" stroke="#00D4FF" stroke-width="1.5" opacity="0.55" filter="url(#cyanGlow)"/>

      <!-- Brand name — bold uppercase white -->
      <text x="${textX}" y="${brandTextY}" font-family="${FONT}" font-size="52" font-weight="900" fill="#FFFFFF" letter-spacing="2">Ai Run Coach</text>

      <!-- Tagline — cyan accent -->
      <text x="${textX}" y="${brandSubY}" font-family="${FONT}" font-size="23" font-weight="600" fill="#00D4FF" letter-spacing="1.5" opacity="0.9">YOUR AI-POWERED RUNNING PARTNER</text>

      <!-- URL — subtle, right-aligned -->
      <text x="${w - 40}" y="${urlY}" font-family="${FONT}" font-size="20" font-weight="400" fill="rgba(255,255,255,0.35)" text-anchor="end" letter-spacing="0.5">airuncoach.live</text>
    </svg>`;

    const brandBuffer = await sharp(Buffer.from(brandSvg)).png(FAST_PNG).toBuffer();

    const composites: sharp.OverlayOptions[] = [{ input: brandBuffer, top: 0, left: 0 }];
    if (logoBuffer) {
      const resizedLogo = await sharp(logoBuffer)
        .resize(logoSize, logoSize, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .png(FAST_PNG)
        .toBuffer();
      composites.push({ input: resizedLogo, top: logoY, left: logoX });
    }

    return composites.length === 1 ? brandBuffer : sharp(brandBuffer).composite(composites.slice(1)).png(FAST_PNG).toBuffer();
}

/** The template's SVG body for this request (no brand banner, stickers or photo), background colour applied. */
export async function templateSvg(req: GenerateImageRequest, w: number, h: number): Promise<{ template: ShareTemplate; svg: string }> {
  const template = TEMPLATES.find((t) => t.id === req.templateId)
    ?? (req.templateId === SESSION_RING_TEMPLATE.id ? SESSION_RING_TEMPLATE : undefined)
    ?? (req.templateId === HILL_REPEATS_TEMPLATE.id ? HILL_REPEATS_TEMPLATE : undefined)
    ?? (isYearTemplate(req.templateId) || BADGE_SHOWCASE_SET.has(req.templateId) ? { id: req.templateId } as ShareTemplate : undefined);
  if (!template) throw new Error(`Template not found: ${req.templateId}`);

  let svgContent: string;

  switch (template.id) {
    case "stats-grid":
      svgContent = buildStatsGridSvg(w, h, req.runData, req.userName, req.ringLayout, req.animT);
      break;
    case "run-metrics":
      svgContent = buildRunMetricsSvg(w, h, req.runData, req.userName);
      break;
    case "route-map":
      svgContent = buildRouteMapSvg(w, h, req.runData, req.userName);
      break;
    case "split-summary":
      // A phased session's splits are its reps, not its kilometres.
      svgContent = hasSessionReps(req.runData)
        ? buildIntervalProgressionSvg(w, h, req.runData, req.userName)
        : buildSplitSummarySvg(w, h, req.runData, req.userName);
      break;
    case "achievement":
      svgContent = buildAchievementSvg(w, h, req.runData, req.userName);
      break;
    case "minimal-dark":
      svgContent = buildMinimalSvg(w, h, req.runData, req.userName);
      break;
    case "session-ring": {
      const { buildSessionRingSvg } = await import("./share-session-ring");
      svgContent = buildSessionRingSvg(w, h, req.runData, req.userName, shareDateLine(req.runData), req.animT);
      break;
    }
    case "hill-repeats": {
      const { buildHillRepeatsSvg } = await import("./share-hill-repeats");
      svgContent = buildHillRepeatsSvg(w, h, req.runData, req.userName, shareDateLine(req.runData), req.animT);
      break;
    }
    case "badges-recent":
    case "badges-rarest":
    case "badges-hardest":
    case "badges-gold":
    case "badges-cabinet": {
      const { buildBadgeShowcaseSvg } = await import("./share-badge-showcase");
      svgContent = buildBadgeShowcaseSvg(w, h, template.id, req.runData.badgeShowcase ?? { earned: [], total: 0 }, req.userName, req.animT);
      break;
    }
    case "elevation-profile":
      svgContent = buildElevationProfileSvg(w, h, req.runData, req.userName);
      break;
    case "year-review":
    case "year-highlights":
    case "year-badges":
    case "year-habits": {
      const y = req.runData.year;
      if (!y) throw new Error("Year in Review data missing");
      const build = { "year-review": buildYearReviewSvg, "year-highlights": buildYearHighlightsSvg, "year-badges": buildYearBadgesSvg, "year-habits": buildYearHabitsSvg }[template.id as typeof YEAR_TEMPLATE_IDS[number]];
      svgContent = build(w, h, y, req.userName, req.animT);
      break;
    }
    default:
      svgContent = buildStatsGridSvg(w, h, req.runData, req.userName, req.ringLayout);
  }

  const hasCustomBg = !!req.customBackground;
  const backgroundColor = typeof req.backgroundColor === "string"
    && /^#[0-9A-Fa-f]{6}$/.test(req.backgroundColor)
      ? req.backgroundColor
      : null;

  // Replace the template's base canvas colour before rasterization. This keeps
  // every template layer, ring, and sticker unchanged while allowing a solid
  // user-selected background instead of the default white.
  if (backgroundColor && !hasCustomBg) {
    const bgRectPattern = `<rect width="${w}" height="${h}" fill="`;
    const bgRectIdx = svgContent.indexOf(bgRectPattern);
    if (bgRectIdx >= 0) {
      const fillStart = bgRectIdx + bgRectPattern.length;
      const fillEnd = svgContent.indexOf('"', fillStart);
      if (fillEnd >= 0) {
        svgContent = svgContent.substring(0, fillStart)
          + backgroundColor
          + svgContent.substring(fillEnd);
      }
    }
  }

  if (hasCustomBg) {
    const bgRectPattern = `<rect width="${w}" height="${h}" fill="`;
    const bgRectIdx = svgContent.indexOf(bgRectPattern);
    if (bgRectIdx >= 0) {
      const afterFill = svgContent.indexOf('"/>', bgRectIdx + bgRectPattern.length);
      if (afterFill >= 0) {
        svgContent = svgContent.substring(0, bgRectIdx)
          + `<rect width="${w}" height="${h}" fill="#000000" opacity="0"/>`
          + svgContent.substring(afterFill + 3);
      }
    }
  }

  return { template, svg: svgContent };
}

/** The runner's photo background, sized, blurred and faded as chosen; null without one. */
export async function customBackgroundPng(req: GenerateImageRequest, w: number, h: number): Promise<Buffer | null> {
  if (!req.customBackground) return null;
  try {
      let bgBase64 = req.customBackground!;
      if (bgBase64.startsWith("data:")) {
        bgBase64 = bgBase64.split(",")[1] || bgBase64;
      }
      const bgRaw = Buffer.from(bgBase64, "base64");
      let bgPipeline = sharp(bgRaw).rotate().resize(w, h, { fit: "cover", position: "center" });

      const blurAmount = req.backgroundBlur || 0;
      if (blurAmount > 0) {
        const sigma = Math.max(0.3, blurAmount / 10);
        bgPipeline = bgPipeline.blur(sigma);
      }

      const opacity = Math.min(Math.max(req.backgroundOpacity ?? 1, 0.1), 1);
      let bgBuffer = await bgPipeline.ensureAlpha().png(FAST_PNG).toBuffer();

      if (opacity < 1) {
        const fadeOverlay = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="${C.bg}" opacity="${(1 - opacity).toFixed(2)}"/></svg>`;
        const fadeBuffer = await sharp(Buffer.from(fadeOverlay)).png(FAST_PNG).toBuffer();
        bgBuffer = await sharp(bgBuffer)
          .composite([{ input: fadeBuffer, top: 0, left: 0 }])
          .png(FAST_PNG).toBuffer();
      }

    return bgBuffer;
  } catch (e: any) {
    console.error("Custom background processing error:", e.message);
    return null;
  }
}

export async function generateShareImage(req: GenerateImageRequest, opts: { preview?: boolean } = {}): Promise<Buffer> {
  console.log(`Share image: template=${req.templateId}, gpsTrack=${req.runData.gpsTrack?.length || 0} points, paceData=${req.runData.paceData?.length || 0} splits`);

  const dims = ASPECT_DIMENSIONS[req.aspectRatio] || ASPECT_DIMENSIONS["1:1"];
  const { width: w, height: h } = dims;

  const { template, svg: svgContent } = await templateSvg(req, w, h);
  const hasCustomBg = !!req.customBackground;

  let stickersSvg = "";
  if (req.stickers && req.stickers.length > 0) {
    stickersSvg = req.stickers.map((s) => buildStickerSvg(s, req.runData, w, h)).join("\n");
  }

  const fullSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    ${svgContent}
    ${stickersSvg}
  </svg>`;

  let svgBuffer = await sharp(Buffer.from(fullSvg))
    .png(FAST_PNG)
    .toBuffer();

  const bgPng = hasCustomBg ? await customBackgroundPng(req, w, h) : null;
  if (bgPng) {
    svgBuffer = await sharp(bgPng)
      .composite([{ input: svgBuffer, top: 0, left: 0 }])
      .png(FAST_PNG).toBuffer();
  }

  if (template.id === "route-map" && req.runData.gpsTrack && req.runData.gpsTrack.length > 1) {
    const mapRegionH = getRouteMapHeight(w, h);
    const mapResult = await fetchMapTileWithRoute(req.runData.gpsTrack, w, mapRegionH, req.runData.paceData);
    if (mapResult) {
      try {
        const { buffer: mapBuf, centerLat, centerLng, zoom, reqW, reqH } = mapResult;

        // Layer 1: clean map background — fill (not crop) to avoid geographic shift
        const mapResized = await sharp(mapBuf)
          .resize(w, mapRegionH, { fit: "fill" })
          .png(FAST_PNG).toBuffer();

        // Layer 2: pace-coloured route via Web Mercator projection (full GPS granularity)
        const routeSvgContent = buildMercatorRouteSvg(
          w, mapRegionH,
          req.runData.gpsTrack, req.runData.paceData,
          centerLat, centerLng, zoom, reqW, reqH,
          req.runData.paceSamples
        );
        const routeSvgFull = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${mapRegionH}" viewBox="0 0 ${w} ${mapRegionH}">${routeSvgContent}</svg>`;
        const routeBuffer = await sharp(Buffer.from(routeSvgFull)).png(FAST_PNG).toBuffer();

        // Layer 3: stat cards, pace legend, footer — no route drawn here
        const statsSvg = buildRouteMapSvg(w, h, req.runData, req.userName, true);
        const statsSvgFull = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${statsSvg}${stickersSvg}</svg>`;
        const statsBuffer = await sharp(Buffer.from(statsSvgFull)).png(FAST_PNG).toBuffer();

        console.log(`Map composite: map=${mapResized.length}b route=${routeBuffer.length}b stats=${statsBuffer.length}b`);

        svgBuffer = await sharp({
          create: { width: w, height: h, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 255 } }
        })
          .composite([
            { input: mapResized,  top: 0, left: 0 },
            { input: routeBuffer, top: 0, left: 0 },
            { input: statsBuffer, top: 0, left: 0 },
          ])
          .png(FAST_PNG)
          .toBuffer();
        console.log(`Map composite result: ${svgBuffer.length} bytes`);
      } catch (e: any) {
        console.error("Map composite error:", e.message);
      }
    }
  }

  svgBuffer = await sharp(svgBuffer)
    .composite([{ input: await brandOverlayPng(w, h), top: 0, left: 0 }])
    .png(FAST_PNG)
    .toBuffer();

  // Composite custom image stickers (user-placed photos/logos)
  if (req.customStickers && req.customStickers.length > 0) {
    const protectedY = h - LOGO_ZONE_H;
    const composites: sharp.OverlayOptions[] = [];

    for (const cs of req.customStickers) {
      try {
        let b64 = cs.imageBase64;
        if (b64.startsWith("data:")) b64 = b64.split(",")[1] || b64;
        const rawBuf = Buffer.from(b64, "base64");
        const stickerW = Math.round(cs.width * cs.scale);
        const stickerH = Math.round(cs.height * cs.scale);
        const left = Math.max(0, Math.min(Math.round(cs.x * w), w - stickerW));
        const top = Math.max(0, Math.min(Math.round(cs.y * h), protectedY - stickerH));
        if (stickerW < 1 || stickerH < 1) continue;
        const resized = await sharp(rawBuf)
          .resize(stickerW, stickerH, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
          .ensureAlpha()
          .png(FAST_PNG)
          .toBuffer();
        composites.push({ input: resized, top, left });
      } catch (e: any) {
        console.warn("Custom sticker composite skipped:", e.message);
      }
    }

    if (composites.length > 0) {
      svgBuffer = await sharp(svgBuffer)
        .composite(composites)
        .png(FAST_PNG)
        .toBuffer();
    }
  }

  if (opts.preview) {
    return sharp(svgBuffer).resize(Math.round(w / 2)).jpeg({ quality: 82, mozjpeg: false }).toBuffer();
  }
  return sharp(svgBuffer).png({ compressionLevel: 6 }).toBuffer();
}

function encodePolyline(points: Array<{ lat: number; lng: number }>): string {
  let encoded = "";
  let prevLat = 0;
  let prevLng = 0;
  for (const pt of points) {
    const lat = Math.round(pt.lat * 1e5);
    const lng = Math.round(pt.lng * 1e5);
    let dLat = lat - prevLat;
    let dLng = lng - prevLng;
    prevLat = lat;
    prevLng = lng;
    for (const d of [dLat, dLng]) {
      let v = d < 0 ? ~(d << 1) : d << 1;
      while (v >= 0x20) {
        encoded += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
        v >>= 5;
      }
      encoded += String.fromCharCode(v + 63);
    }
  }
  return encoded;
}

interface MapTileResult {
  buffer: Buffer;
  centerLat: number;
  centerLng: number;
  zoom: number;
  reqW: number;
  reqH: number;
}

/**
 * Fetches a clean map background tile (no route drawn by Google).
 * The route is rendered as a separate Mercator-projected SVG overlay so we
 * get unlimited granularity and full pace-colour accuracy.
 */
const MAP_TILE_TTL_MS = 30 * 60 * 1000;
const MAP_TILE_CACHE_MAX = 40;
const mapTileCache = new Map<string, { buf: Buffer; at: number }>();

async function fetchMapTileWithRoute(
  gpsTrack: Array<{ lat: number; lng: number }>,
  tileW: number, tileH: number,
  _paceData?: Array<{ km: number; pace: string; paceSeconds: number }>
): Promise<MapTileResult | null> {
  const apiKey = process.env.GOOGLE_MAPS_API_KEY || process.env.GOOGLE_API_KEY;
  if (!apiKey) {
    console.error("No Google Maps API key found");
    return null;
  }

  // Coverage canvas: same aspect as the on-image map region, as large as the
  // Static Maps 640-px cap allows for maximum detail.
  let covW = 640;
  let covH = Math.round(640 * tileH / tileW);
  if (covH > 640) { covH = 640; covW = Math.round(640 * tileW / tileH); }

  const { centerLat, centerLng, zoomFrac } = computeMapView(gpsTrack, covW, covH);

  // Static Maps only accepts integer zoom, so request the tile at the integer
  // zoom just below the fractional fit, shrinking the requested size so the
  // tile covers exactly the world area of the fractional zoom. This keeps map
  // labels near native size (no crop-and-upscale blur) and preserves Google's
  // baked-in attribution.
  const zInt = Math.max(1, Math.min(17, Math.floor(zoomFrac)));
  const k = Math.pow(2, zInt - zoomFrac); // ≤ 1
  const sW = Math.min(640, Math.max(2, Math.round(covW * k)));
  // Derive height from width so the tile aspect exactly matches the map
  // region — keeps the overlay's uniform pixRatio valid on both axes.
  const sH = Math.min(640, Math.max(2, Math.round(sW * tileH / tileW)));

  // Logical dimensions of the covered area at the fractional zoom — used by
  // the Mercator route overlay (pixRatio = svgW / reqW).
  const reqW = sW / k;
  const reqH = sH / k;

  // Default Google Maps styling — matches the run summary map in the app.
  // Clean background — no path/markers (route is drawn as an SVG overlay)
  const url = `https://maps.googleapis.com/maps/api/staticmap?size=${sW}x${sH}&scale=2&maptype=roadmap&center=${centerLat.toFixed(6)},${centerLng.toFixed(6)}&zoom=${zInt}&key=${apiKey}`;

  console.log(`Map tile: center=${centerLat.toFixed(4)},${centerLng.toFixed(4)} zoom=${zInt} zoomFrac=${zoomFrac.toFixed(2)} size=${sW}x${sH} urlLen=${url.length}`);

  // The editor re-renders on every change; the map for a run never changes, so reuse it.
  const cached = mapTileCache.get(url);
  if (cached && Date.now() - cached.at < MAP_TILE_TTL_MS) {
    return { buffer: cached.buf, centerLat, centerLng, zoom: zoomFrac, reqW, reqH };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const resp = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!resp.ok) {
      const body = await resp.text().catch(() => "");
      console.error("Map tile fetch failed:", resp.status, resp.statusText, body.substring(0, 200));
      return null;
    }
    const contentType = resp.headers.get("content-type") || "";
    if (!contentType.includes("image")) {
      const body = await resp.text().catch(() => "");
      console.error("Map tile returned non-image:", contentType, body.substring(0, 200));
      return null;
    }
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length < 1000) console.error("Map tile suspiciously small:", buf.length, "bytes");
    console.log(`Map tile fetched: ${buf.length} bytes`);
    mapTileCache.set(url, { buf, at: Date.now() });
    if (mapTileCache.size > MAP_TILE_CACHE_MAX) {
      const oldest = mapTileCache.keys().next().value;
      if (oldest) mapTileCache.delete(oldest);
    }
    return { buffer: buf, centerLat, centerLng, zoom: zoomFrac, reqW, reqH };
  } catch (err: any) {
    console.error("Map tile fetch error:", err.message);
    return null;
  }
}
