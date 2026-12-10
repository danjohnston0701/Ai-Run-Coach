// Apple Watch + iPhone how-to (16:9). Script: ../../applewatch-iphone/SCRIPT.md. Phone = iPhone 17 Pro
// simulator, watch = a paired Apple Watch Series 11 simulator (WatchVideoDemoMode).
// 2026-12-02 re-film (v2), iOS 1.8.40: "Send to Apple Watch", new Run Summary. Phone and watch run
// clips come from the same take (14:07), cut at the old clips' elapsed times; phone-start is padded
// 2.3 s and watch-start 7.6 s (first frame held) so START keeps its old in-points. The setup steps
// (scene 4) come from a separate phone take (14:49) so the dashboard's "Most recent run" card shows
// the 5 km run rather than a 0.2 km test run.
import React from "react";
import { AbsoluteFill, Img, Sequence, staticFile } from "remotion";
import { AppleWatch, Caption, Enter, Phone, Tap, ZoomTo, appleWatchBox, phoneWidthFor } from "./components";
import { CoachCue, Duo, EndCard, Pocket, Push, Scene, SceneTrack, Solo, FPS, scenesDuration } from "./kit";

const D = "clips/applewatch-iphone/";
const C = {
  // phone
  devices: D + "phone-devices-v2.mp4", // dashboard → Profile 13.3 → Connected Devices 23.3 → Apple Watch card 27–38
  prepare: D + "phone-prepare-v2.mp4", // dashboard scroll 16.5 → Run Without Route 21.2 → setup 22.0 → Send to Apple Watch 24.95 → Waiting 25.5
  start: D + "phone-start-v2.mp4", // Waiting for Watch → live at 48.6
  mid: D + "phone-mid-v2.mp4", // elapsed = t + 281; 1 km coach message from 47.5
  end: D + "phone-end-v2.mp4", // elapsed = t + 1561; paused 38.0, Run Saving 42.5, summary 47
  summary: D + "phone-summary-v2.mp4", // Run Insights: route map 18.2–20.5, km splits ~22–28, graphs ~35–45
  // AI review, framed from "Areas to improve" down: the opening paragraph said "a minute to spare"
  // for a 26:40 run on a 26:40 target (fixed in f45795dc, not yet deployed).
  aiReview: D + "phone-summary-ai-v2.png",
  // watch
  wStart: D + "watch-start-v2.mp4", // "Prepare on your iPhone" 0–40.8 → COACHED RUN · READY 40.8–53.9 → START 53.9
  wMid: D + "watch-mid-v2.mp4", // same elapsed as phone-mid at the same t
  wEnd: D + "watch-end-v2.mp4", // same elapsed as phone-end; PAUSED 37.9, STOP 43.7, DONE 44.0
};
/** Phone taps (px in the 1206×2622 recording); watch taps (px in the 416×496 watch framebuffer). */
const T = {
  profileTab: { x: 1022, y: 2452 },
  connectedDevices: { x: 600, y: 1747 },
  runWithoutRoute: { x: 603, y: 1253 },
  prepareForWatch: { x: 603, y: 2073 }, // "Send to Apple Watch"
  watchStart: { x: 208, y: 452 },
  watchStop: { x: 312, y: 390 },
};
const CUE =
  "Alright, Daniel! You're cruising along at a pace of 5 minutes and 20 seconds per kilometer after 1 kilometre, and your cadence is a solid 171 steps per minute. Stay focused and keep that awesome momentum going!";

const PH = 930;
const PW = phoneWidthFor(PH);
const WCASE = 470; // Apple Watch case height
const WBOX = appleWatchBox(WCASE);
const duo = { watchH: WBOX.h, watchW: WBOX.w, phoneH: PH, phoneW: PW };
const BIG = 560; // case height when the watch is shown alone
const BIGBOX = appleWatchBox(BIG);

/** A smaller version of the Tap ripple, sized for the watch screen. */
const WatchTap: React.FC<{ x: number; y: number; at: number }> = (p) => (
  <div style={{ transform: "scale(0.45)", transformOrigin: `${p.x}px ${p.y}px`, position: "absolute", inset: 0 }}>
    <Tap {...p} />
  </div>
);

/** Shows the AI review still over the phone screen from `at` seconds into the scene. */
const AiReview: React.FC<{ at: number }> = ({ at }) => (
  <Sequence from={Math.round(at * FPS)} layout="none">
    <Img src={staticFile(C.aiReview)} style={{ position: "absolute", left: 0, top: 0, width: 1206, height: 2622 }} />
  </Sequence>
);

const SCENES: Scene[] = [
  {
    dur: 7.4,
    vo: "vo/applewatch-iphone/scene-01.mp3",
    el: (
      <Push dur={7.4} from={1.0} to={1.07}>
        <Duo
          {...duo}
          watch={<Enter delay={0.1}><AppleWatch src={C.wMid} segs={[{ from: 30, to: 40 }]} height={WCASE} /></Enter>}
          phone={<Enter delay={0.3}><Phone src={C.mid} segs={[{ from: 30, to: 40 }]} height={PH} /></Enter>}
        />
      </Push>
    ),
  },
  {
    dur: 16.4,
    vo: "vo/applewatch-iphone/scene-02.mp3",
    el: (
      <Solo
        deviceH={960}
        caption={<Caption step="Step 1 · Once" title="Get the app on your watch" sub="Usually automatic. If not: Watch app on your iPhone → Available Apps → Install" />}
        device={
          <Enter>
            <ZoomTo at={11.6} x={0.5} y={0.42} scale={1.14}>
              <Phone
                src={C.devices}
                height={960}
                segs={[
                  { from: 11.3, to: 14.3 }, // dashboard → Profile (13.3)
                  { from: 18.3, to: 23.8 }, // scroll → Connected Devices (23.3)
                  { from: 23.8, to: 27.2, rate: 1.6 }, // scroll to the Apple Watch card
                  { from: 27.2, to: 37.9 }, // Apple Watch · Connected
                ]}
              >
                <Tap {...T.profileTab} at={2.0} />
                <Tap {...T.connectedDevices} at={8.0} />
              </Phone>
            </ZoomTo>
          </Enter>
        }
      />
    ),
  },
  {
    dur: 8.0,
    vo: "vo/applewatch-iphone/scene-03.mp3",
    el: (
      <Solo
        deviceH={BIGBOX.h}
        left={1180}
        caption={<Caption step="Step 2" title="Open Ai Run Coach on your watch" sub="It asks you to prepare on your iPhone — that switches on live coaching" />}
        device={<Enter><AppleWatch src={C.wStart} segs={[{ from: 2, to: 10.5 }]} height={BIG} /></Enter>}
      />
    ),
  },
  {
    dur: 19.1,
    vo: "vo/applewatch-iphone/scene-04.mp3",
    el: (
      <Duo
        {...duo}
        caption={<Caption step="Every run" title="Set up your run, then Send to Apple Watch" sub="First time: allow location While Using the App" size={48} />}
        // READY 2.7 s after the Send tap, as recorded (scene 10.55)
        watch={<Enter><AppleWatch src={C.wStart} segs={[{ from: 30.25, to: 49.35 }]} height={WCASE} /></Enter>}
        phone={
          <Enter delay={0.2}>
            <Phone
              src={C.prepare}
              height={PH}
              segs={[
                { from: 16.5, to: 21.4 }, // 5 km · 26:40 → Run Without Route (21.2)
                { from: 22.0, to: 25.1 }, // Run Setup → Send to Apple Watch (24.95)
                { from: 25.1, to: 36.2 }, // Waiting for Watch
              ]}
            >
              <Tap {...T.runWithoutRoute} at={4.7} />
              <Tap {...T.prepareForWatch} at={7.85} />
            </Phone>
          </Enter>
        }
      />
    ),
  },
  {
    dur: 7.2,
    vo: "vo/applewatch-iphone/scene-05.mp3",
    el: (
      <Solo
        deviceH={960}
        caption={<Caption step="Then" title="Keep your phone with you" sub="Your coach talks to you through your headphones" />}
        device={<Pocket>{(dim) => <Phone src={C.start} height={960} segs={[{ from: 38.0, to: 45.2 }]} dim={dim} />}</Pocket>}
      />
    ),
  },
  {
    dur: 6.6,
    vo: "vo/applewatch-iphone/scene-06.mp3",
    el: (
      <Duo
        {...duo}
        caption={<Caption step="Start" title="Tap Start Coached Run" sub="Your phone starts at the same moment" size={48} />}
        watch={
          <Enter>
            <AppleWatch src={C.wStart} segs={[{ from: 49.9, to: 56.5 }]} height={WCASE}>
              <WatchTap {...T.watchStart} at={3.9} />
            </AppleWatch>
          </Enter>
        }
        phone={<Enter delay={0.2}><Phone src={C.start} height={PH} segs={[{ from: 44.6, to: 51.2 }]} /></Enter>}
      />
    ),
  },
  {
    dur: 10.4,
    vo: "vo/applewatch-iphone/scene-07.mp3",
    el: (
      <Push dur={10.4} from={1.0} to={1.04}>
        <Duo
          {...duo}
          caption={<CoachCue title="Your coach uses your watch's data" cue={CUE} />}
          watch={<AppleWatch src={C.wMid} segs={[{ from: 46.5, to: 58.5 }]} height={WCASE} />}
          phone={<Phone src={C.mid} height={PH} segs={[{ from: 46.5, to: 58.5 }]} />}
        />
      </Push>
    ),
  },
  {
    dur: 13.2,
    vo: "vo/applewatch-iphone/scene-08.mp3",
    el: (
      <Duo
        {...duo}
        caption={<Caption step="Finish" title="Pause and stop on the watch" sub="Splits, charts and your coach's review on your phone" size={48} />}
        watch={
          <Enter>
            {/* watch 1.5 s behind the phone clip, so STOP lands just before the phone's Run Saving */}
            <AppleWatch src={C.wEnd} segs={[{ from: 37.5, to: 46.5 }, { from: 46.5, to: 50.7 }]} height={WCASE}>
              <WatchTap {...T.watchStop} at={6.2} />
            </AppleWatch>
          </Enter>
        }
        phone={
          <Enter delay={0.2}>
            <Phone
              src={C.end}
              height={PH}
              segs={[
                { from: 36.0, to: 45.6 }, // last seconds live → paused (38.0) → Run Saving (42.5)
                { from: 18.3, to: 20.4, src: C.summary }, // route map
              ]}
            >
              <AiReview at={11.7} />
            </Phone>
          </Enter>
        }
      />
    ),
  },
  {
    dur: 8.4,
    vo: "vo/applewatch-iphone/scene-09.mp3",
    el: (
      <Solo
        deviceH={BIGBOX.h}
        left={1180}
        caption={<Caption step="No phone? No problem" title="The watch records on its own" sub="Tap Continue without coaching — it syncs when you're back" />}
        device={<Enter><AppleWatch src={C.wStart} segs={[{ from: 12, to: 20.4 }]} height={BIG} /></Enter>}
      />
    ),
  },
  { dur: 6.2, vo: "vo/applewatch-iphone/scene-10.mp3", el: <EndCard /> },
];

export const appleWatchIphoneDuration = scenesDuration(SCENES);
export const AppleWatchIphone: React.FC = () => <SceneTrack scenes={SCENES} />;
