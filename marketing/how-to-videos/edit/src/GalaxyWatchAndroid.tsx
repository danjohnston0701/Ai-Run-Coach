// Galaxy Watch + Android how-to (16:9). Script: ../../galaxywatch-android/SCRIPT.md. Phone = Android
// emulator, watch = Wear OS emulator running the Wear app's video mode (WearVideoDemoMode.kt). Both
// play the same deterministic run, so the numbers match at the same elapsed second.
// 2026-12-02 re-film (v2): Android 2.0.96 + Wear 1.0.14 — "Send to Samsung Watch", the location line,
// the new Connected Devices card and Run Summary. The phone's Waiting screen shows a Garmin-worded
// "Haven't heard from your watch yet … IQ!" note from 44.0 to 45.9 (video mode keeps the watch quiet
// until START), so scene 6 cuts around it.
import React from "react";
import { AbsoluteFill } from "remotion";
import { AndroidPhone, Caption, Enter, GalaxyBackPress, GalaxyWatch, Seg, Tap, androidWidthFor, galaxyWatchBox } from "./components";
import { BRAND, FONT } from "./components";
import { CoachCue, Duo, EndCard, FPS, Pocket, Push, Scene, SceneTrack, Solo, scenesDuration } from "./kit";

const C = "clips/galaxywatch-android/";
const A = {
  devices: C + "phone-devices-v2.mp4", // dashboard → Profile 10.8 → Connected Devices 17.8 → Samsung card 28 → Get Watch App 36.8 → install screen
  start: C + "phone-start-v2.mp4", // Run Without Route 11.1 → Send to Samsung Watch 18.9 → (Start Run flash 19.75–20.6) → Waiting 20.75 → (IQ! note 44.0–45.9) → live 46.1
  mid: C + "phone-mid-v2.mp4", // elapsed ≈ t + 201; 1 km coach message from 128.0
  end: C + "phone-end-v2.mp4", // elapsed ≈ t + 1560; 26:39 at ~39.5, stops at 41.8, (overlay glitch 42–48), Run Insights 49
  summary: C + "phone-summary-v2.mp4", // Run Insights; Summary tab map 24–31, km split bars 32–36
};
const W = {
  main: C + "watch-main-v2.mp4", // pairing 0 → linked 4 → prepared 44.0 → GPS → ready 49 → START 58.3
  mid: C + "watch-mid-v2.mp4", // same window as phone-mid
  finish: C + "watch-finish-v2.mp4", // 26:27 run → bottom button 12.2 (26:39, 5.00 km) → Finish Run 15.3 → Yes 17.4 → FINISHED
  solo: C + "watch-solo-v2.mp4", // no phone → Continue without coaching 4.3 → GPS → ready → START 16.3
};
/** Phone-screen tap positions (px in the 1080×2400 recording). */
const T = {
  profileTab: { x: 980, y: 2160 },
  connectedDevices: { x: 360, y: 1600 },
  getWatchApp: { x: 540, y: 1408 },
  runWithoutRoute: { x: 540, y: 1828 },
  prepareForWatch: { x: 540, y: 1800 }, // "Send to Samsung Watch"
};
/** Watch-screen tap positions (px in the 454×454 recording). */
const WT = {
  start: { x: 227, y: 288 },
  continue: { x: 227, y: 280 },
  finishRun: { x: 227, y: 338 },
  yes: { x: 227, y: 215 },
};
const CUE =
  "Great job on completing kilometer 1, Daniel! You hit a split pace of 5 minutes and 21 seconds per kilometer, which is just one second off your target pace of 5 minutes and 20 seconds per kilometer — you're right on track!";

const PH = 930;
const PW = androidWidthFor(PH);
const WD = 500; // watch case diameter beside the phone
const WB = galaxyWatchBox(WD);
const duo = { watchH: WB.h, watchW: WB.w, phoneH: PH, phoneW: PW };
const BIG = 600; // case diameter when the watch is shown alone
const BIGB = galaxyWatchBox(BIG);

/** A smaller Tap ripple for the watch screen. */
const WatchTap: React.FC<{ x: number; y: number; at: number }> = (p) => (
  <div style={{ transform: "scale(0.5)", transformOrigin: `${p.x}px ${p.y}px`, position: "absolute", inset: 0 }}>
    <Tap {...p} />
  </div>
);

/** The watch with an optional bottom-button press, which sits outside the screen. */
const Watch: React.FC<{ src: string; segs: Seg[]; d: number; back?: number; children?: React.ReactNode }> = ({ src, segs, d, back, children }) => (
  <div style={{ position: "relative" }}>
    <GalaxyWatch src={src} segs={segs} height={d}>{children}</GalaxyWatch>
    {back !== undefined && <GalaxyBackPress at={back} height={d} />}
  </div>
);

/** One watch, large, with the caption on the left. */
const WatchSolo: React.FC<{ caption: React.ReactNode; children: React.ReactNode }> = ({ caption, children }) => (
  <AbsoluteFill>
    <div style={{ position: "absolute", left: 160, top: 0, bottom: 0, width: 760, display: "flex", alignItems: "center" }}>{caption}</div>
    <div style={{ position: "absolute", left: 1120, top: (1080 - BIGB.h) / 2 }}>{children}</div>
  </AbsoluteFill>
);

const PlayBadge: React.FC = () => (
  <div
    style={{
      fontFamily: FONT,
      display: "flex",
      alignItems: "center",
      gap: 14,
      padding: "14px 30px",
      borderRadius: 16,
      border: "1.5px solid rgba(255,255,255,0.35)",
      background: "#000",
      color: BRAND.text,
    }}
  >
    <svg width="34" height="38" viewBox="0 0 34 38">
      <path d="M2 2 L20 19 L2 36 Z" fill="#00D4FF" />
      <path d="M2 2 L26 15 L20 19 Z" fill="#2ED48A" />
      <path d="M2 36 L26 23 L20 19 Z" fill="#FF3355" />
      <path d="M26 15 L32 19 L26 23 L20 19 Z" fill="#FFC94D" />
    </svg>
    <div>
      <div style={{ fontSize: 15, letterSpacing: 1.5, color: BRAND.muted }}>FREE ON</div>
      <div style={{ fontSize: 28, fontWeight: 700, marginTop: -2 }}>Google Play · Galaxy Watch4+</div>
    </div>
  </div>
);

// Scene 8's phone: the last seconds live (26:35 → 5.00 km as the watch finishes), Run Insights,
// then the km splits.
const FINISH_SEGS: Seg[] = [
  { from: 37.3, to: 41.6 },
  { from: 49.5, to: 53.6 },
  { from: 32.0, to: 35.2, src: A.summary },
];

const SCENES: Scene[] = [
  {
    dur: 8.0,
    vo: "vo/galaxywatch-android/scene-01.mp3",
    el: (
      <Push dur={8.0} from={1.0} to={1.07}>
        <Duo
          {...duo}
          watch={<Enter delay={0.1}><Watch src={W.main} segs={[{ from: 72.2, to: 80.2 }]} d={WD} /></Enter>}
          phone={<Enter delay={0.3}><AndroidPhone src={A.start} segs={[{ from: 60.0, to: 68.0 }]} height={PH} /></Enter>}
        />
      </Push>
    ),
  },
  {
    dur: 12.0,
    vo: "vo/galaxywatch-android/scene-02.mp3",
    el: (
      <Solo
        deviceH={960}
        caption={<Caption step="Step 1 · Once" title="Add the watch app" sub="Profile → Connected Devices → Get Watch App" />}
        device={
          <Enter>
            <AndroidPhone
              src={A.devices}
              height={960}
              segs={[
                { from: 8.9, to: 11.0 }, // dashboard → Profile (10.8)
                { from: 16.8, to: 18.9 }, // → Connected Devices (17.8)
                { from: 18.9, to: 31.5, rate: 3.0 }, // scroll to the Samsung card
                { from: 35.6, to: 42.8, rate: 1.4 }, // Get Watch App (36.8) → install screen
              ]}
            >
              <Tap {...T.profileTab} at={1.9} />
              <Tap {...T.connectedDevices} at={3.1} />
              <Tap {...T.getWatchApp} at={9.1} />
            </AndroidPhone>
          </Enter>
        }
      />
    ),
  },
  {
    dur: 12.6,
    vo: "vo/galaxywatch-android/scene-03.mp3",
    el: (
      <WatchSolo caption={<Caption step="Step 2 · Automatic" title="It links itself" sub="Open the app on both — then prepare on your phone for live coaching" />}>
        <Enter><Watch src={W.main} segs={[{ from: 0.5, to: 13.1 }]} d={BIG} /></Enter>
      </WatchSolo>
    ),
  },
  {
    dur: 19.3,
    vo: "vo/galaxywatch-android/scene-04.mp3",
    el: (
      <Duo
        {...duo}
        caption={<Caption step="Every run" title="Set up your run, then Send to Samsung Watch" sub="First time: allow precise location while using the app" size={48} />}
        watch={<Enter><Watch src={W.main} segs={[{ from: 33.3, to: 52.6 }]} d={WD} /></Enter>}
        phone={
          <Enter delay={0.2}>
            <AndroidPhone
              src={A.start}
              height={PH}
              segs={[
                { from: 9.2, to: 19.6 }, // 5 km · 26:40 → Run Without Route (11.1) → Send to Samsung Watch (18.9)
                { from: 20.8, to: 29.7 }, // Waiting for Watch (skips the Start Run flash)
              ]}
            >
              <Tap {...T.runWithoutRoute} at={1.9} />
              <Tap {...T.prepareForWatch} at={9.55} />
            </AndroidPhone>
          </Enter>
        }
      />
    ),
  },
  {
    dur: 7.2,
    vo: "vo/galaxywatch-android/scene-05.mp3",
    el: (
      <Solo
        deviceH={960}
        caption={<Caption step="Then" title="Keep your phone with you" sub="Your coach talks to you through your headphones" />}
        device={<Pocket>{(dim) => <AndroidPhone src={A.start} height={960} segs={[{ from: 22.0, to: 29.2 }]} dim={dim} />}</Pocket>}
      />
    ),
  },
  {
    dur: 8.0,
    vo: "vo/galaxywatch-android/scene-06.mp3",
    el: (
      <Duo
        {...duo}
        caption={<Caption step="Start" title="Tap Start Run on the watch" sub="Your phone starts at the same moment" size={48} />}
        watch={
          <Enter>
            <Watch src={W.main} segs={[{ from: 52.3, to: 60.3 }]} d={WD}>
              <WatchTap {...WT.start} at={6.0} />
            </Watch>
          </Enter>
        }
        phone={<Enter delay={0.2}><AndroidPhone src={A.start} height={PH} segs={[{ from: 34.0, to: 39.9 }, { from: 46.0, to: 48.1 }]} /></Enter>}
      />
    ),
  },
  {
    dur: 10.4,
    vo: "vo/galaxywatch-android/scene-07.mp3",
    el: (
      <Push dur={10.4} from={1.0} to={1.04}>
        <Duo
          {...duo}
          caption={<CoachCue title="Your coach uses your watch's data" cue={CUE} />}
          watch={<Watch src={W.mid} segs={[{ from: 127.1, to: 137.5 }]} d={WD} />}
          phone={<AndroidPhone src={A.mid} height={PH} segs={[{ from: 127.0, to: 137.4 }]} />}
        />
      </Push>
    ),
  },
  {
    dur: 11.6,
    vo: "vo/galaxywatch-android/scene-08.mp3",
    el: (
      <Duo
        {...duo}
        caption={<Caption step="Finish" title="Pause with the bottom button, then Finish Run" sub="Splits, charts and your coach's review on your phone" size={46} />}
        watch={
          <Enter>
            <Watch src={W.finish} segs={[{ from: 10.5, to: 22.1 }]} d={WD} back={1.7}>
              <WatchTap {...WT.finishRun} at={4.6} />
              <WatchTap {...WT.yes} at={6.7} />
            </Watch>
          </Enter>
        }
        phone={<Enter delay={0.2}><AndroidPhone src={A.end} height={PH} segs={FINISH_SEGS} /></Enter>}
      />
    ),
  },
  {
    dur: 9.0,
    vo: "vo/galaxywatch-android/scene-09.mp3",
    el: (
      <WatchSolo caption={<Caption step="No phone? No problem" title="The watch records on its own" sub="Tap Continue without coaching — it uploads when you're back" />}>
        <Enter>
          <Watch src={W.solo} segs={[{ from: 1.0, to: 6.0 }, { from: 14.0, to: 18.0 }]} d={BIG}>
            <WatchTap {...WT.continue} at={3.2} />
            <WatchTap {...WT.start} at={7.3} />
          </Watch>
        </Enter>
      </WatchSolo>
    ),
  },
  {
    dur: 5.8,
    vo: "vo/galaxywatch-android/scene-10.mp3",
    el: <EndCard footer={<PlayBadge />} />,
  },
];

export const galaxyWatchAndroidDuration = scenesDuration(SCENES);
export const GalaxyWatchAndroid: React.FC = () => <SceneTrack scenes={SCENES} />;
