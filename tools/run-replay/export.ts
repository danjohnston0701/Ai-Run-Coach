// Export a saved run as a replay file for the Android debug replay (RunTrackingService.startReplay).
//   npx tsx tools/run-replay/export.ts <runId> <out.csv>
// One line per GPS point: "t_ms,lat,lng,alt,hr,cadence", t from the first point. Read-only.
// Push it to the emulator and point the app at it:
//   adb push out.csv /data/local/tmp/replay.csv
//   adb shell run-as live.airuncoach.airuncoach cp /data/local/tmp/replay.csv files/replay.csv
//   set user_prefs `debug_replay_path` = /data/data/live.airuncoach.airuncoach/files/replay.csv
// then start the session on the phone as normal ("Start on Phone").
import "dotenv/config";
import { writeFileSync } from "fs";
import { db } from "../../server/db";
import { runs } from "../../shared/schema";
import { eq } from "drizzle-orm";

async function main() {
  const [runId, out] = process.argv.slice(2);
  if (!runId || !out) throw new Error("usage: export.ts <runId> <out.csv>");
  const [run] = await db.select({ gpsTrack: runs.gpsTrack }).from(runs).where(eq(runs.id, runId)).limit(1);
  let track: any = run?.gpsTrack;
  if (typeof track === "string") track = JSON.parse(track);
  if (!Array.isArray(track) || track.length < 2) throw new Error("run has no GPS track");
  const t0 = Number(track[0].timestamp);
  const lines = track
    .filter((p: any) => Number.isFinite(p.latitude) && Number.isFinite(p.longitude) && Number.isFinite(Number(p.timestamp)))
    .map((p: any) => [Number(p.timestamp) - t0, p.latitude, p.longitude, Number(p.altitude ?? 0).toFixed(1), Math.round(p.heartRate ?? 0), Math.round(p.cadence ?? 0)].join(","));
  writeFileSync(out, lines.join("\n") + "\n");
  console.log(`${lines.length} points, ${Math.round((Number(track[track.length - 1].timestamp) - t0) / 1000)} s → ${out}`);
  process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
