// Builds a synthetic Strava archive (FIT, gzipped GPX, plain TCX, a ride, a manual run, a photo)
// and runs it through client/src/lib/strava-archive.ts.  npx tsx tools/strava/archive-test.ts
import { zipSync, gzipSync, strToU8 } from "fflate";
import { Encoder, Profile } from "@garmin/fitsdk";
import { readStravaArchive, parseStravaDate } from "../../client/src/lib/strava-archive";

// FIT run: 2026-11-01 06:00:00Z, 30 records 10 s apart, moving north-east.
const enc: any = new Encoder();
const start = new Date("2026-11-01T06:00:00Z");
enc.onMesg(Profile.MesgNum.FILE_ID, { type: "activity", manufacturer: "garmin", product: 0, timeCreated: start, serialNumber: 1 });
for (let i = 0; i < 30; i++) {
  const ts = new Date(start.getTime() + i * 10000);
  enc.onMesg(Profile.MesgNum.RECORD, { timestamp: ts, positionLat: Math.round((-45.87 + i * 0.0003) / (180 / 2 ** 31)), positionLong: Math.round((170.5 + i * 0.0003) / (180 / 2 ** 31)), enhancedAltitude: 20 + i, heartRate: 140 + i });
}
enc.onMesg(Profile.MesgNum.SESSION, { timestamp: new Date(start.getTime() + 300000), startTime: start, sport: "running", totalElapsedTime: 300, totalTimerTime: 290, totalDistance: 1200, avgHeartRate: 150, maxHeartRate: 169, totalCalories: 90, totalAscent: 29, avgCadence: 84 });
const fit = enc.close();

const gpx = `<?xml version="1.0"?><gpx><trk><trkseg>
<trkpt lat="-45.80" lon="170.40"><ele>5</ele><time>2026-10-01T18:00:00Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>130</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions></trkpt>
<trkpt lat="-45.801" lon="170.401"><ele>6</ele><time>2026-10-01T18:20:00Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>140</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions></trkpt>
</trkseg></trk></gpx>`;
const tcx = `<TrainingCenterDatabase><Activities><Activity Sport="Running"><Lap StartTime="2026-09-01T07:00:00Z"><TotalTimeSeconds>600</TotalTimeSeconds><DistanceMeters>2000</DistanceMeters><Calories>150</Calories><Track>
<Trackpoint><Time>2026-09-01T07:00:00Z</Time><Position><LatitudeDegrees>-45.9</LatitudeDegrees><LongitudeDegrees>170.5</LongitudeDegrees></Position><AltitudeMeters>10</AltitudeMeters><HeartRateBpm><Value>120</Value></HeartRateBpm></Trackpoint>
<Trackpoint><Time>2026-09-01T07:10:00Z</Time><Position><LatitudeDegrees>-45.91</LatitudeDegrees><LongitudeDegrees>170.51</LongitudeDegrees></Position><AltitudeMeters>12</AltitudeMeters><HeartRateBpm><Value>150</Value></HeartRateBpm></Trackpoint>
</Track></Lap></Activity></Activities></TrainingCenterDatabase>`;
const header = `Activity ID,Activity Date,Activity Name,Activity Type,Activity Description,Elapsed Time,Distance,Max Heart Rate,Relative Effort,Commute,Activity Private Note,Activity Gear,Filename,Athlete Weight,Bike Weight,Elapsed Time,Moving Time,Distance,Max Speed,Average Speed,Elevation Gain,Elevation Loss,Average Heart Rate,Calories,Average Cadence`;
const csv = [header,
  `111,"Nov 1, 2026, 6:00:00 AM",Sunday long run,Run,"",300,1.20,169,10,false,,,activities/111.fit.gz,,,300,290,1200.5,4,4,29,20,150,90,84`,
  `222,"Oct 1, 2026, 6:00:00 PM","Evening walk, with ""quotes""",Walk,,1200,,,,false,,,activities/222.gpx.gz,,,1200,1150,,,,,,,,`,
  `333,"Sep 1, 2026, 7:00:00 AM",Track session,Run,,600,2.00,,,false,,,activities/333.tcx,,,600,600,2000,,,,,,,`,
  `444,"Aug 1, 2026, 7:00:00 AM",Ride,Ride,,3600,30,,,false,,,activities/444.fit.gz,,,3600,3500,30000,,,,,,,`,
  `555,"Jul 4, 2026, 12:30:00 PM",Manual treadmill,Run,,1800,5.00,,,false,,,,,,1800,1800,5000,,,,,140,350,`,
].join("\n");
const zip = zipSync({
  "activities.csv": strToU8(csv),
  "activities/111.fit.gz": gzipSync(fit), "activities/222.gpx.gz": gzipSync(strToU8(gpx)),
  "activities/333.tcx": strToU8(tcx), "activities/444.fit.gz": gzipSync(fit),
  "media/photo.jpg": new Uint8Array(500000),
});
if (process.argv[2]) { (await import("fs")).writeFileSync(process.argv[2], zip); console.log("wrote", process.argv[2]); }
console.log("date parse:", parseStravaDate("Mar 5, 2024, 12:12:33 AM")?.toISOString(), parseStravaDate("Mar 5, 2024, 7:12:33 PM")?.toISOString());
const r = await readStravaArchive(new Blob([zip as any]), () => {});
console.log("runsAndWalks", r.runsAndWalks, "skipped", r.skipped);
for (const w of r.workouts) console.log(JSON.stringify({ ...w, gpsTrack: w.gpsTrack ? `${w.gpsTrack.length} pts, first ${JSON.stringify(w.gpsTrack[0])}` : null }));
