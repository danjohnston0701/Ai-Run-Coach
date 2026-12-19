/**
 * Share videos (2026-12-19): the share editor's "Video" choice for the animated templates
 * (VIDEO_TEMPLATE_IDS: Session Ring, Hill Repeats, Run Rings and the four Year in Review cards).
 *
 * Each frame is the template's SVG at time t (`templateSvg` with `animT`, the same code as the still
 * image, so the last frame IS the image), laid over the runner's photo background when there is one,
 * rasterised by sharp to raw RGB and piped into ffmpeg, which lays the brand banner (drawn once) over
 * every frame and encodes H.264 (yuv420p, faststart: plays in Instagram, WhatsApp, TikTok and both
 * phones' galleries). Stickers stay on the image only.
 *
 * Rendering takes 5–20 s, so callers go through `startShareVideo`: one render at a time per process,
 * identical requests share one, and finished videos are kept on disk (keyed on everything that
 * changes a frame) with a sidecar naming the owner, which the download checks.
 */
import { spawn } from "child_process";
import { createHash } from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import sharp from "sharp";
import { ASPECT_DIMENSIONS, brandOverlayPng, customBackgroundPng, templateSvg, RUN_RINGS_ANIM_SECONDS, type GenerateImageRequest } from "./share-image-service";
import { SESSION_RING_ANIM_SECONDS } from "./share-session-ring";
import { HILL_REPEATS_ANIM_SECONDS } from "./share-hill-repeats";
import { YEAR_CARD_ANIM_SECONDS } from "./year-in-review-cards";
import { BADGE_SHOWCASE_ANIM_SECONDS, isBadgeShowcase } from "./share-badge-showcase";

/** Bump when any animation changes, so cached videos are made again. */
export const SHARE_VIDEO_VERSION = 2;
const FPS = 30;
const CACHE_DIR = path.join(os.tmpdir(), "airuncoach-share-videos");
const CACHE_MAX_FILES = 300;

/** Seconds of video per template: the animation plus its hold on the finished frame. */
export function videoSeconds(templateId: string): number {
  if (templateId === "session-ring") return SESSION_RING_ANIM_SECONDS;
  if (templateId === "hill-repeats") return HILL_REPEATS_ANIM_SECONDS;
  if (templateId === "stats-grid") return RUN_RINGS_ANIM_SECONDS;
  if (isBadgeShowcase(templateId)) return BADGE_SHOWCASE_ANIM_SECONDS;
  return YEAR_CARD_ANIM_SECONDS;
}

export interface ShareVideoInput {
  ownerId: string;
  /** For the log and the file name: the run id, "year-2026" or "badges". */
  label: string;
  request: GenerateImageRequest;
}

type JobState = { status: "rendering"; startedAt: number; promise: Promise<string> } | { status: "failed"; error: string; at: number };
const jobs = new Map<string, JobState>();
let queue: Promise<unknown> = Promise.resolve();

/** Everything that changes a frame → one key. Stickers aren't drawn in videos, so they're left out. */
export function shareVideoKey(input: ShareVideoInput): string {
  const r = input.request;
  const bg = r.customBackground ? createHash("sha1").update(r.customBackground).digest("hex") : null;
  const basis = JSON.stringify([SHARE_VIDEO_VERSION, input.ownerId, r.templateId, r.aspectRatio, r.runData, r.userName ?? "",
    r.ringLayout ?? null, r.backgroundColor ?? null, bg, bg ? r.backgroundOpacity ?? null : null, bg ? r.backgroundBlur ?? null : null]);
  return createHash("sha1").update(basis).digest("hex").slice(0, 32);
}

const fileFor = (key: string) => path.join(CACHE_DIR, `${key}.mp4`);
const ownerFileFor = (key: string) => path.join(CACHE_DIR, `${key}.owner`);
const validKey = (key: string) => /^[a-f0-9]{32}$/.test(key);

export function cachedShareVideo(key: string): string | null {
  if (!validKey(key)) return null;
  const f = fileFor(key);
  return fs.existsSync(f) ? f : null;
}

/** The finished video for `key` if `userId` made it. */
export function shareVideoFileFor(key: string, userId: string): string | null {
  const f = cachedShareVideo(key);
  if (!f) return null;
  try { return fs.readFileSync(ownerFileFor(key), "utf8").trim() === userId ? f : null; } catch { return null; }
}

/**
 * Starts (or joins) the render. Returns the state right now: "ready", "rendering", or "failed"
 * (reported once; the next request tries again).
 */
export function startShareVideo(input: ShareVideoInput): { key: string; status: "ready" | "rendering" | "failed"; error?: string } {
  const key = shareVideoKey(input);
  if (cachedShareVideo(key)) return { key, status: "ready" };
  const job = jobs.get(key);
  if (job?.status === "rendering") return { key, status: "rendering" };
  if (job?.status === "failed") { jobs.delete(key); return { key, status: "failed", error: job.error }; }

  const startedAt = Date.now();
  // One render at a time: each keeps every core busy for a while.
  const promise = queue.then(() => renderShareVideo(input, key));
  queue = promise.catch(() => undefined);
  jobs.set(key, { status: "rendering", startedAt, promise });
  promise.then(
    () => { jobs.delete(key); console.log(`[ShareVideo] ${input.request.templateId} ${input.request.aspectRatio} ${input.label} ready in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`); },
    (e: any) => { jobs.set(key, { status: "failed", error: String(e?.message || e), at: Date.now() }); console.error(`[ShareVideo] ${input.request.templateId} failed ${input.label}:`, e?.message || e); },
  );
  return { key, status: "rendering" };
}

/** Waits up to `ms` for a render in progress; true if the video is ready. */
export async function waitForShareVideo(key: string, ms: number): Promise<boolean> {
  const job = jobs.get(key);
  if (job?.status !== "rendering") return !!cachedShareVideo(key);
  const timeout = new Promise<null>((r) => setTimeout(() => r(null), ms));
  try { return (await Promise.race([job.promise, timeout])) != null; } catch { return false; }
}

async function renderShareVideo(input: ShareVideoInput, key: string): Promise<string> {
  const req = input.request;
  const { width: w, height: h } = ASPECT_DIMENSIONS[req.aspectRatio] || ASPECT_DIMENSIONS["9:16"];
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  pruneCache();
  const bannerFile = path.join(CACHE_DIR, `banner-${w}x${h}.png`);
  if (!fs.existsSync(bannerFile)) fs.writeFileSync(bannerFile, await brandOverlayPng(w, h));
  const underlay = await customBackgroundPng(req, w, h);

  const outFile = fileFor(key);
  const tmpOut = `${outFile}.${process.pid}.${Date.now()}.part.mp4`;
  const ff = spawn("ffmpeg", [
    "-y", "-loglevel", "error",
    "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${w}x${h}`, "-framerate", String(FPS), "-i", "pipe:0",
    "-i", bannerFile,
    "-filter_complex", "[0:v][1:v]overlay=0:0:format=auto,format=yuv420p",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-profile:v", "high", "-movflags", "+faststart",
    tmpOut,
  ], { stdio: ["pipe", "ignore", "pipe"] });
  let stderr = "";
  ff.stderr.on("data", (d) => { stderr += d.toString(); });
  const exited = new Promise<void>((resolve, reject) => {
    ff.on("error", (e) => reject(new Error(`ffmpeg could not start: ${e.message}`)));
    ff.on("close", (code) => code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(0, 400)}`)));
  });
  // ffmpeg dying mid-stream surfaces as EPIPE on stdin; the exit code carries the real reason.
  ff.stdin.on("error", () => undefined);

  const frames = Math.round(videoSeconds(req.templateId) * FPS) + 1;
  try {
    for (let i = 0; i < frames; i++) {
      // The last frame is drawn as the still image (animT undefined), so the video ends on it exactly.
      const { svg: body } = await templateSvg({ ...req, animT: i === frames - 1 ? undefined : i / FPS }, w, h);
      const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`);
      const raw = underlay
        ? await sharp(underlay).composite([{ input: svg, top: 0, left: 0 }]).removeAlpha().raw().toBuffer()
        : await sharp(svg).flatten({ background: "#FFFFFF" }).removeAlpha().raw().toBuffer();
      if (!ff.stdin.write(raw)) await new Promise<void>((r) => ff.stdin.once("drain", () => r()));
      if (ff.exitCode != null) break;
    }
    ff.stdin.end();
    await exited;
    fs.writeFileSync(ownerFileFor(key), input.ownerId);
    fs.renameSync(tmpOut, outFile);
    return outFile;
  } catch (e) {
    try { ff.kill("SIGKILL"); } catch { /* already gone */ }
    try { fs.unlinkSync(tmpOut); } catch { /* never written */ }
    throw e;
  }
}

function pruneCache() {
  try {
    const files = fs.readdirSync(CACHE_DIR).filter((f) => f.endsWith(".mp4") && !f.includes(".part."))
      .map((f) => ({ f, t: fs.statSync(path.join(CACHE_DIR, f)).mtimeMs })).sort((a, b) => b.t - a.t);
    for (const { f } of files.slice(CACHE_MAX_FILES)) {
      fs.unlinkSync(path.join(CACHE_DIR, f));
      try { fs.unlinkSync(path.join(CACHE_DIR, f.replace(/\.mp4$/, ".owner"))); } catch { /* none */ }
    }
  } catch { /* best effort */ }
}
