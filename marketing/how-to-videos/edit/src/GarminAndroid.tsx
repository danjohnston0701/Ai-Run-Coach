// Garmin + Android how-to (16:9). Script: ../../garmin-android/SCRIPT.md. Phone = Android emulator,
// watch = the Garmin + iPhone video's Connect IQ takes (same deterministic run, so the numbers match
// at the same elapsed second).
import React from "react";
import { AbsoluteFill, Img, Sequence, staticFile } from "remotion";
import { AndroidPhone, Caption, Enter, Seg, Tap, Watch, WATCH, WatchPress, androidWidthFor } from "./components";
import { CoachCue, Duo, EndCard, FPS, Pocket, Push, Scene, SceneTrack, Solo, scenesDuration } from "./kit";
import { CLIPS as G } from "./clips";

// 2026-12-02 re-film (v2): Android 2.0.96 — session-type setup screen, "Send to Garmin Watch",
// new Run Summary cards. Watch clips are the Garmin + iPhone v2 takes.
//   phone-mid t ↔ elapsed t + 199 s; watch-run-1 t ↔ elapsed t + 218 s (so watch = phone − 19)
const A = {
  devices: "clips/garmin-android/phone-devices-v2.mp4", // dashboard → Profile 7.7 → Connected Devices 16.2 → Get Watch App 26.3 → install 32
  start: "clips/garmin-android/phone-start-v2.mp4", // Run Without Route 8.4 → setup → Send to Garmin Watch 13.8 → (Start Run flash 14–15.5) → Waiting 15.6 → live 30.0
  mid: "clips/garmin-android/phone-mid-v2.mp4", // elapsed 3:19–7:49; 1 km coach message from 129.7
  end: "clips/garmin-android/phone-end-v2.mp4", // elapsed = t + 1561; 26:35 at 34 → 26:40 → Run Saving 46 → Run Complete 54
  summary: "clips/garmin-android/phone-summary-v2.mp4", // map 17–20, km split bars 22–24, Graphs 34–40, effort trace 50, pulse 54
  aiReview: "clips/garmin-android/phone-summary-ai-v2.png", // AI review, Performance Score 84
};
/** Phone-screen tap positions (px in the 1080×2400 recording). */
const T = {
  profileTab: { x: 980, y: 2150 },
  connectedDevices: { x: 360, y: 1544 },
  getWatchApp: { x: 540, y: 1324 },
  runWithoutRoute: { x: 540, y: 1830 },
  prepareForWatch: { x: 540, y: 1800 }, // "Send to Garmin Watch"
};
const CUE =
  "Great job on that first kilometer, Daniel! You just clocked a split pace of 5 minutes and 20 seconds per kilometer, which is right on target. You're nailing your pacing!";

const PH = 930;
const PW = androidWidthFor(PH);
const WH = 800;
const WW = (WATCH.w * WH) / WATCH.h;
const duo = { watchH: WH, watchW: WW, phoneH: PH, phoneW: PW };

// Scene 8's phone: the last seconds live (handing over as the watch finishes), then the summary.
// End clip: elapsed = t + 1561 (26:35 at 34), the same moment as the iPhone edit's phone/watch pairing.
const FINISH_SEGS: Seg[] = [
  { from: 34.0, to: 39.2 }, // 26:35 → 5.00 km, finished on the watch
  { from: 54.5, to: 56.0 }, // Run Insights — Run Complete, 5.00 km · 26:40
  { from: 18.5, to: 20.0, src: A.summary }, // route map round the lake
  { from: 22.5, to: 24.0, src: A.summary }, // km split bars
  { from: 50.0, to: 51.5, src: A.summary }, // effort trace
  { from: 41.0, to: 42.6, src: A.summary }, // (under the AI review still)
];
const AI_AT = 11.2; // seconds into scene 8 when the AI review still covers the phone

const SCENES: Scene[] = [
  {
    dur: 8.0,
    vo: "vo/garmin-android/scene-01.mp3",
    el: (
      <Push dur={8.0} from={1.0} to={1.07}>
        <Duo
          {...duo}
          watch={<Enter delay={0.1}><Watch src={G.watchRun1} segs={[{ from: 82.3, to: 92.3 }]} height={WH} /></Enter>}
          phone={<Enter delay={0.3}><AndroidPhone src={A.mid} segs={[{ from: 101.3, to: 111.3 }]} height={PH} /></Enter>}
        />
      </Push>
    ),
  },
  {
    dur: 12.0,
    vo: "vo/garmin-android/scene-02.mp3",
    el: (
      <Solo
        deviceH={960}
        caption={
          <div>
            <Caption step="Step 1 · Once" title="Add the watch app" sub="Profile → Connected Devices → Get Watch App" />
            <Enter delay={1.2} style={{ marginTop: 40 }}>
              <Img src={staticFile("brand/available-connect-iq-badge.png")} style={{ height: 64 }} />
            </Enter>
          </div>
        }
        device={
          <Enter>
            <AndroidPhone
              src={A.devices}
              height={960}
              segs={[
                { from: 6.4, to: 8.4 }, // dashboard → Profile (7.7)
                { from: 14.4, to: 16.8 }, // → Connected Devices (16.2)
                { from: 16.8, to: 23.8, rate: 3.5 }, // scroll to the Garmin card
                { from: 24.2, to: 27.6 }, // Get Watch App (26.3) → Garmin watch app screen
                { from: 27.6, to: 33.0, rate: 2.5 }, // → Install on Garmin Watch
              ]}
            >
              <Tap {...T.profileTab} at={1.3} />
              <Tap {...T.connectedDevices} at={3.8} />
              <Tap {...T.getWatchApp} at={8.5} />
            </AndroidPhone>
          </Enter>
        }
      />
    ),
  },
  {
    dur: 10.4,
    vo: "vo/garmin-android/scene-03.mp3",
    el: (
      <AbsoluteFill>
        <div style={{ position: "absolute", left: 160, top: 0, bottom: 0, width: 760, display: "flex", alignItems: "center" }}>
          <Caption step="Step 2 · Automatic" title="It links itself" sub="Through the Garmin Connect app — no code to type" />
        </div>
        <div style={{ position: "absolute", left: 1100, top: (1080 - 880) / 2 }}>
          <Enter><Watch src={G.watchStart} segs={[{ from: 17.0, to: 27.4 }]} height={880} /></Enter>
        </div>
      </AbsoluteFill>
    ),
  },
  {
    dur: 19.0,
    vo: "vo/garmin-android/scene-04.mp3",
    el: (
      <Duo
        {...duo}
        caption={<Caption step="Every run" title="Set up your run, then Send to Garmin Watch" sub="First time: allow precise location while using the app" size={48} />}
        watch={<Enter><Watch src={G.watchStart} segs={[{ from: 17.0, to: 36.0 }]} height={WH} /></Enter>}
        phone={
          <Enter delay={0.2}>
            <AndroidPhone
              src={A.start}
              height={PH}
              segs={[
                { from: 2.0, to: 9.0 }, // 5 km · 26:40 → Run Without Route (8.4)
                { from: 9.0, to: 14.0, rate: 0.8 }, // setup (session type) → Send to Garmin Watch (13.8)
                { from: 15.6, to: 21.4 }, // Waiting for Watch (skips a 1.5 s Start Run flash)
              ]}
            >
              <Tap {...T.runWithoutRoute} at={6.4} />
              <Tap {...T.prepareForWatch} at={13.0} />
            </AndroidPhone>
          </Enter>
        }
      />
    ),
  },
  {
    dur: 7.4,
    vo: "vo/garmin-android/scene-05.mp3",
    el: (
      <Solo
        deviceH={960}
        caption={<Caption step="Then" title="Keep your phone with you" sub="Your coach talks to you through your headphones" />}
        device={<Pocket>{(dim) => <AndroidPhone src={A.start} height={960} segs={[{ from: 21.4, to: 28.8 }]} dim={dim} />}</Pocket>}
      />
    ),
  },
  {
    dur: 9.4,
    vo: "vo/garmin-android/scene-06.mp3",
    el: (
      <Duo
        {...duo}
        caption={<Caption step="Start" title="Press START on the watch" sub="Your phone starts at the same moment" size={48} />}
        watch={
          <Enter>
            <Watch src={G.watchStart} segs={[{ from: 29.0, to: 34.0, rate: 2.5 }, { from: 39.5, to: 51.7 }]} height={WH}>
              <WatchPress at={5.9} height={WH} />
            </Watch>
          </Enter>
        }
        phone={<Enter delay={0.2}><AndroidPhone src={A.start} height={PH} segs={[{ from: 24.0, to: 33.4 }]} /></Enter>}
      />
    ),
  },
  {
    dur: 10.6,
    vo: "vo/garmin-android/scene-07.mp3",
    el: (
      <Push dur={10.6} from={1.0} to={1.04}>
        <Duo
          {...duo}
          caption={<CoachCue title="Your coach uses your watch's data" cue={CUE} />}
          watch={<Watch src={G.watchRun1} segs={[{ from: 110.0, to: 121.0 }]} height={WH} />}
          phone={<AndroidPhone src={A.mid} height={PH} segs={[{ from: 129.0, to: 140.0 }]} />}
        />
      </Push>
    ),
  },
  {
    dur: 12.8,
    vo: "vo/garmin-android/scene-08.mp3",
    el: (
      <Duo
        {...duo}
        caption={<Caption step="Finish" title="Finish on the watch, review on your phone" sub="Splits, charts and your coach's review" size={48} />}
        watch={<Enter><Watch src={G.watchFinish} segs={[{ from: 53.6, to: 66.4 }]} height={WH} /></Enter>}
        phone={
          <Enter delay={0.2}>
            <AndroidPhone src={A.end} height={PH} segs={FINISH_SEGS}>
              <Sequence from={Math.round(AI_AT * FPS)} layout="none">
                <Img src={staticFile(A.aiReview)} style={{ position: "absolute", left: 0, top: 0, width: 1080, height: 2400 }} />
              </Sequence>
            </AndroidPhone>
          </Enter>
        }
      />
    ),
  },
  {
    dur: 7.6,
    vo: "vo/garmin-android/scene-09.mp3",
    el: (
      <AbsoluteFill>
        <div style={{ position: "absolute", left: 160, top: 0, bottom: 0, width: 760, display: "flex", alignItems: "center" }}>
          <Caption step="No phone? No problem" title="The watch records on its own" sub="Everything uploads when you're back in range" />
        </div>
        <div style={{ position: "absolute", left: 1100, top: (1080 - 880) / 2 }}>
          <Enter><Watch src={G.watchRun2} segs={[{ from: 4, to: 13 }]} height={880} /></Enter>
        </div>
      </AbsoluteFill>
    ),
  },
  { dur: 6.2, vo: "vo/garmin-android/scene-10.mp3", el: <EndCard badge="brand/available-connect-iq-badge.png" /> },
];

export const garminAndroidDuration = scenesDuration(SCENES);
export const GarminAndroid: React.FC = () => <SceneTrack scenes={SCENES} />;
