// Reads a runner's Strava archive (the zip from Strava › Settings › My Account › "Download or
// delete your account" › Request your archive) in the browser and turns its runs and walks into
// the workouts POST /api/runs/import-health takes (source "strava_archive").
//
// This replaced the Strava API import (retired 2026-12-10). The archive is the runner's own
// export, not Strava API data, so the API Agreement's limits don't apply to it.
//
// The archive can be gigabytes (it holds photos too), so it's streamed twice and never held whole:
// pass 1 finds activities.csv, pass 2 inflates only the files of the runs and walks it lists.
// Activity files are FIT, GPX or TCX, usually gzipped. Summary numbers come from activities.csv
// (Strava's own figures, the ones the runner knows); the file gives the start time and the route.
import { Unzip, UnzipInflate, gunzipSync } from "fflate";
import { Decoder, Stream } from "@garmin/fitsdk";

export type ImportTrackPoint = { latitude: number; longitude: number; altitude: number | null; timestamp: number };

export type ImportWorkout = {
  externalId: string;
  activityType: "run" | "walk";
  startTime: string;
  endTime: string;
  durationSeconds: number;
  distanceMeters: number;
  avgHeartRate?: number | null;
  maxHeartRate?: number | null;
  calories?: number | null;
  elevationGainMeters?: number | null;
  cadence?: number | null;
  name?: string | null;
  sourceName?: string | null;
  gpsTrack?: ImportTrackPoint[] | null;
};

/** Strava activity types we import, and what they become. */
const TYPE_MAP: Record<string, "run" | "walk"> = {
  "run": "run", "trail run": "run", "virtual run": "run", "treadmill run": "run",
  "walk": "walk", "hike": "walk",
};

/** Routes are thinned to this many points (plenty for a map; keeps each upload small). */
export const MAX_TRACK_POINTS = 2000;

// ── activities.csv ──────────────────────────────────────────────────────────

/** RFC 4180 CSV (quoted fields, "" escapes, newlines inside quotes). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows;
}

export type ArchiveActivity = {
  id: string;
  date: Date | null;            // start, UTC
  name: string;
  type: "run" | "walk";
  elapsedSeconds: number | null;
  movingSeconds: number | null;
  distanceMeters: number | null;
  elevationGain: number | null;
  avgHeartRate: number | null;
  maxHeartRate: number | null;
  calories: number | null;
  cadence: number | null;       // steps per minute
  filename: string | null;      // e.g. "activities/1234567.fit.gz"
};

const MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

/** "Mar 5, 2024, 7:12:33 AM" (Strava writes UTC). Other formats → null (the file's time is used). */
export function parseStravaDate(s: string): Date | null {
  const m = s.trim().match(/^([A-Za-z]{3})[a-z]* (\d{1,2}), (\d{4}),? (\d{1,2}):(\d{2}):(\d{2})\s*([AP]M)?$/i);
  if (!m) return null;
  const month = MONTHS[m[1].toLowerCase()];
  if (month === undefined) return null;
  let hour = +m[4];
  if (m[7]) { const pm = m[7].toUpperCase() === "PM"; if (hour === 12) hour = pm ? 12 : 0; else if (pm) hour += 12; }
  return new Date(Date.UTC(+m[3], month, +m[2], hour, +m[5], +m[6]));
}

const toNum = (s: string | undefined): number | null => {
  if (s == null) return null;
  const t = s.trim().replace(/,(?=\d{3}\b)/g, "");
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

export function readActivitiesCsv(text: string): ArchiveActivity[] {
  const rows = parseCsv(text.replace(/^﻿/, ""));
  if (rows.length < 2) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const first = (name: string) => header.indexOf(name);
  const all = (name: string) => header.map((h, i) => (h === name ? i : -1)).filter((i) => i >= 0);
  const col = {
    id: first("activity id"), date: first("activity date"), name: first("activity name"), type: first("activity type"),
    elapsed: first("elapsed time"), moving: first("moving time"), distances: all("distance"),
    elevation: first("elevation gain"), avgHr: first("average heart rate"), maxHr: first("max heart rate"),
    calories: first("calories"), cadence: first("average cadence"), filename: first("filename"),
  };
  if (col.id < 0 || col.type < 0) return [];
  const out: ArchiveActivity[] = [];
  for (const r of rows.slice(1)) {
    const type = TYPE_MAP[(r[col.type] ?? "").trim().toLowerCase()];
    if (!type) continue;
    // "Distance" appears twice: first in km (the runner's display units), later in metres.
    const dMetres = col.distances.length > 1 ? toNum(r[col.distances[1]]) : null;
    const dFirst = col.distances.length ? toNum(r[col.distances[0]]) : null;
    const cadence = col.cadence >= 0 ? toNum(r[col.cadence]) : null;
    out.push({
      id: (r[col.id] ?? "").trim(),
      date: col.date >= 0 ? parseStravaDate(r[col.date] ?? "") : null,
      name: (col.name >= 0 ? r[col.name] : "")?.trim() ?? "",
      type,
      elapsedSeconds: col.elapsed >= 0 ? toNum(r[col.elapsed]) : null,
      movingSeconds: col.moving >= 0 ? toNum(r[col.moving]) : null,
      distanceMeters: dMetres ?? (dFirst != null ? dFirst * 1000 : null),
      elevationGain: col.elevation >= 0 ? toNum(r[col.elevation]) : null,
      avgHeartRate: col.avgHr >= 0 ? toNum(r[col.avgHr]) : null,
      maxHeartRate: col.maxHr >= 0 ? toNum(r[col.maxHr]) : null,
      calories: col.calories >= 0 ? toNum(r[col.calories]) : null,
      // Strava stores run cadence per leg (strides/min); the app uses steps/min.
      cadence: cadence ? Math.round(cadence < 120 ? cadence * 2 : cadence) : null,
      filename: col.filename >= 0 ? ((r[col.filename] ?? "").trim() || null) : null,
    });
  }
  return out.filter((a) => a.id);
}

// ── Activity files ──────────────────────────────────────────────────────────

export type ParsedFile = {
  start: Date | null;
  end: Date | null;
  points: ImportTrackPoint[];
  distanceMeters: number | null;
  timerSeconds: number | null;
  avgHeartRate: number | null;
  maxHeartRate: number | null;
  calories: number | null;
  ascent: number | null;
  cadence: number | null;
};

const SEMI = 180 / 2 ** 31;

function parseFit(bytes: Uint8Array): ParsedFile {
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const decoder = new Decoder(Stream.fromArrayBuffer(buf));
  const { messages } = decoder.read() as { messages: any };
  const s: any = (messages.sessionMesgs ?? [])[0] ?? {};
  const points: ImportTrackPoint[] = [];
  let firstTs: Date | null = null, lastTs: Date | null = null;
  for (const r of (messages.recordMesgs ?? []) as any[]) {
    const ts = r.timestamp instanceof Date ? r.timestamp : null;
    if (ts) { firstTs ??= ts; lastTs = ts; }
    if (typeof r.positionLat === "number" && typeof r.positionLong === "number" && ts) {
      const alt = r.enhancedAltitude ?? r.altitude;
      points.push({ latitude: r.positionLat * SEMI, longitude: r.positionLong * SEMI, altitude: typeof alt === "number" ? alt : null, timestamp: ts.getTime() });
    }
  }
  const start = s.startTime instanceof Date ? s.startTime : firstTs;
  const elapsed = typeof s.totalElapsedTime === "number" ? s.totalElapsedTime : null;
  const cad = typeof s.avgCadence === "number" ? s.avgCadence + (typeof s.avgFractionalCadence === "number" ? s.avgFractionalCadence : 0) : null;
  return {
    start,
    end: start && elapsed != null ? new Date(start.getTime() + elapsed * 1000) : lastTs,
    points,
    distanceMeters: typeof s.totalDistance === "number" ? s.totalDistance : null,
    timerSeconds: typeof s.totalTimerTime === "number" ? s.totalTimerTime : null,
    avgHeartRate: s.avgHeartRate ?? null,
    maxHeartRate: s.maxHeartRate ?? null,
    calories: s.totalCalories ?? null,
    ascent: s.totalAscent ?? null,
    cadence: cad ? Math.round(cad * 2) : null, // FIT running cadence is strides/min
  };
}

const tag = (xml: string, name: string) => {
  const m = xml.match(new RegExp(`<(?:\\w+:)?${name}>\\s*([^<]*?)\\s*</(?:\\w+:)?${name}>`));
  return m ? m[1] : null;
};

function parseXmlTrack(xml: string, kind: "gpx" | "tcx"): ParsedFile {
  const points: ImportTrackPoint[] = [];
  const hrs: number[] = [];
  let firstTs: number | null = null, lastTs: number | null = null;
  const re = kind === "gpx"
    ? /<trkpt\b([^>]*)>([\s\S]*?)<\/trkpt>/g
    : /<Trackpoint>([\s\S]*?)<\/Trackpoint>/g;
  for (const m of xml.matchAll(re)) {
    const body = kind === "gpx" ? m[2] : m[1];
    const time = tag(body, "[Tt]ime");
    const t = time ? Date.parse(time) : NaN;
    if (!Number.isFinite(t)) continue;
    firstTs ??= t; lastTs = t;
    let lat: number | null = null, lon: number | null = null, alt: number | null = null;
    if (kind === "gpx") {
      lat = Number(m[1].match(/lat="([-\d.]+)"/)?.[1] ?? NaN);
      lon = Number(m[1].match(/lon="([-\d.]+)"/)?.[1] ?? NaN);
      alt = Number(tag(body, "ele") ?? NaN);
      const hr = Number(tag(body, "hr") ?? NaN);
      if (hr > 0) hrs.push(hr);
    } else {
      lat = Number(tag(body, "LatitudeDegrees") ?? NaN);
      lon = Number(tag(body, "LongitudeDegrees") ?? NaN);
      alt = Number(tag(body, "AltitudeMeters") ?? NaN);
      const hr = Number(body.match(/<HeartRateBpm>[\s\S]*?<Value>(\d+)<\/Value>/)?.[1] ?? NaN);
      if (hr > 0) hrs.push(hr);
    }
    if (Number.isFinite(lat) && Number.isFinite(lon) && !(lat === 0 && lon === 0)) {
      points.push({ latitude: lat!, longitude: lon!, altitude: Number.isFinite(alt) ? alt : null, timestamp: t });
    }
  }
  let distance: number | null = null, calories: number | null = null, timer: number | null = null;
  if (kind === "tcx") {
    for (const lap of xml.matchAll(/<Lap\b[\s\S]*?<\/Lap>/g)) {
      const d = Number(lap[0].match(/<DistanceMeters>([\d.]+)<\/DistanceMeters>\s*(?:<MaximumSpeed>|<Calories>)/)?.[1] ?? tag(lap[0], "DistanceMeters") ?? NaN);
      const c = Number(tag(lap[0], "Calories") ?? NaN);
      const s = Number(tag(lap[0], "TotalTimeSeconds") ?? NaN);
      if (Number.isFinite(d)) distance = (distance ?? 0) + d;
      if (Number.isFinite(c)) calories = (calories ?? 0) + c;
      if (Number.isFinite(s)) timer = (timer ?? 0) + s;
    }
  }
  return {
    start: firstTs != null ? new Date(firstTs) : null,
    end: lastTs != null ? new Date(lastTs) : null,
    points, distanceMeters: distance, timerSeconds: timer,
    avgHeartRate: hrs.length ? Math.round(hrs.reduce((a, b) => a + b, 0) / hrs.length) : null,
    maxHeartRate: hrs.length ? Math.max(...hrs) : null,
    calories, ascent: null, cadence: null,
  };
}

/** Parse one activity file from the archive (gzipped or not). Null if unreadable. */
export function parseActivityFile(filename: string, raw: Uint8Array): ParsedFile | null {
  try {
    const gz = filename.endsWith(".gz");
    const bytes = gz ? gunzipSync(raw) : raw;
    const base = gz ? filename.slice(0, -3) : filename;
    const ext = base.slice(base.lastIndexOf(".") + 1).toLowerCase();
    if (ext === "fit") return parseFit(bytes);
    if (ext === "gpx" || ext === "tcx") return parseXmlTrack(new TextDecoder().decode(bytes), ext);
    return null;
  } catch {
    return null;
  }
}

function haversine(a: ImportTrackPoint, b: ImportTrackPoint): number {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad, dLon = (b.longitude - a.longitude) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function thinTrack(points: ImportTrackPoint[], max = MAX_TRACK_POINTS): ImportTrackPoint[] {
  if (points.length <= max) return points;
  const step = points.length / max;
  const out: ImportTrackPoint[] = [];
  for (let i = 0; i < max; i++) out.push(points[Math.floor(i * step)]);
  out[out.length - 1] = points[points.length - 1];
  return out;
}

/** One archive activity (+ its file, if any) → the workout the server takes. Null if unusable. */
export function toWorkout(a: ArchiveActivity, file: ParsedFile | null): ImportWorkout | null {
  const start = file?.start ?? a.date;
  if (!start) return null;
  const trackDistance = file && file.points.length > 1
    ? file.points.slice(1).reduce((sum, p, i) => sum + haversine(file.points[i], p), 0) : null;
  const distance = a.distanceMeters ?? file?.distanceMeters ?? trackDistance;
  const elapsed = a.elapsedSeconds ?? (file?.end ? (file.end.getTime() - start.getTime()) / 1000 : null);
  const moving = a.movingSeconds ?? file?.timerSeconds ?? elapsed;
  if (!distance || !elapsed || !moving) return null;
  return {
    externalId: a.id,
    activityType: a.type,
    startTime: start.toISOString(),
    endTime: new Date(start.getTime() + elapsed * 1000).toISOString(),
    durationSeconds: Math.round(moving),
    distanceMeters: distance,
    avgHeartRate: a.avgHeartRate ?? file?.avgHeartRate ?? null,
    maxHeartRate: a.maxHeartRate ?? file?.maxHeartRate ?? null,
    calories: a.calories ?? file?.calories ?? null,
    elevationGainMeters: a.elevationGain ?? file?.ascent ?? null,
    cadence: a.cadence ?? file?.cadence ?? null,
    name: a.name || null,
    sourceName: "Strava",
    gpsTrack: file && file.points.length > 1 ? thinTrack(file.points) : null,
  };
}

// ── Streaming the zip ────────────────────────────────────────────────────────

/**
 * Stream a zip, inflating only the entries `want` accepts; `onEntry` gets each one whole.
 * Everything else is skipped without being decompressed.
 */
export async function streamZip(
  blob: Blob,
  want: (name: string) => boolean,
  onEntry: (name: string, data: Uint8Array) => void,
  onProgress?: (bytesRead: number) => void,
): Promise<void> {
  const unzip = new Unzip();
  unzip.register(UnzipInflate);
  const pending: Promise<void>[] = [];
  unzip.onfile = (f) => {
    if (!want(f.name)) return;
    const chunks: Uint8Array[] = [];
    pending.push(new Promise<void>((resolve, reject) => {
      f.ondata = (err, chunk, final) => {
        if (err) { reject(err); return; }
        chunks.push(chunk);
        if (final) {
          const total = chunks.reduce((n, c) => n + c.length, 0);
          const out = new Uint8Array(total);
          let off = 0;
          for (const c of chunks) { out.set(c, off); off += c.length; }
          onEntry(f.name, out);
          resolve();
        }
      };
      f.start();
    }));
  };
  const reader = blob.stream().getReader();
  let read = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) { unzip.push(new Uint8Array(0), true); break; }
    read += value.length;
    unzip.push(value, false);
    onProgress?.(read);
  }
  await Promise.all(pending);
}

const baseName = (p: string) => p.slice(p.lastIndexOf("/") + 1);

/**
 * Read the archive: activities.csv first, then the files of its runs and walks.
 * Returns the workouts newest first, plus counts for the summary.
 */
export async function readStravaArchive(
  blob: Blob,
  onProgress?: (phase: "index" | "files", fraction: number) => void,
): Promise<{ workouts: ImportWorkout[]; runsAndWalks: number; skipped: number }> {
  let csv: string | null = null;
  await streamZip(blob, (n) => baseName(n) === "activities.csv", (_n, d) => { csv = new TextDecoder().decode(d); },
    (b) => onProgress?.("index", b / blob.size));
  if (csv == null) throw new Error("This doesn't look like a Strava archive: there's no activities.csv in it.");
  const activities = readActivitiesCsv(csv);
  const byFile = new Map<string, ArchiveActivity>();
  for (const a of activities) if (a.filename) byFile.set(baseName(a.filename), a);

  const files = new Map<string, ParsedFile>();
  if (byFile.size) {
    await streamZip(blob, (n) => byFile.has(baseName(n)), (n, d) => {
      const a = byFile.get(baseName(n))!;
      const parsed = parseActivityFile(n, d);
      if (parsed) files.set(a.id, parsed);
    }, (b) => onProgress?.("files", b / blob.size));
  }
  const workouts: ImportWorkout[] = [];
  let skipped = 0;
  for (const a of activities) {
    const w = toWorkout(a, files.get(a.id) ?? null);
    if (w) workouts.push(w); else skipped++;
  }
  workouts.sort((x, y) => y.startTime.localeCompare(x.startTime));
  return { workouts, runsAndWalks: activities.length, skipped };
}
