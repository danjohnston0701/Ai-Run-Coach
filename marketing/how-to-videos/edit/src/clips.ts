// Source clips (public/clips, hard links into ../takes) and the in/out points picked from them.
// Times are seconds into each clip. Phone clips are the simulator recordings re-encoded to a
// constant 30 fps (takes/cfr) — the raw simctl files are variable-rate and seek unreliably.
//
// Run shots are aligned by run-elapsed time: the watch and phone use the same deterministic
// speed/HR/cadence formula, so at the same elapsed second they show the same numbers.
//   phone-mid t  ↔ elapsed t + 224 s       watch-run-1 t ↔ elapsed t + 218 s  (so watch = phone + 6)
// 2026-12-01 re-film (v2 clips): "Send to Garmin Watch", new Run Summary cards, new watch screens.
export const CLIPS = {
  phonePair: "clips/phone-pairing-v2.mp4", // 2026-12-01 re-film: dashboard → Profile → Connected Devices → pair → code → linked
  phoneStart: "clips/phone-start-v2.mp4", // dashboard → Run Setup → Prepare for Watch → Waiting → live at 56.3
  phoneMid: "clips/phone-mid-v2.mp4", // live run, elapsed 3:43–7:43 (1 km coach message at 103.5–115)
  phoneEnd: "clips/phone-end-v2.mp4", // live 26:28 at 44 → 26:39 at 55 → Run Saving (then the failed-upload screen — don't use)
  phoneSummary: "clips/phone-summary-v2.mp4", // Run Insights → Summary tab (map, splits) → Graphs
  phoneSummaryAi: "clips/phone-summary-ai-v2.mp4", // AI review: Performance Score 85/100
  watchStart: "clips/watch-start-v2.mp4", // code 0–17.5 → prepare on phone 18–31.5 → GPS 32–39 → ready → START 47.5
  watchRun1: "clips/watch-run-1-v2.mp4", // elapsed 3:41–5:45
  watchRun2: "clips/watch-run-2-v2.mp4", // elapsed ~15:32 → 15:59
  watchFinish: "clips/watch-finish-v2.mp4", // fast-forwarded: 26:31 at 49.5 → FINISHED at 58.0 (no prompt text)

  phoneLive: 49.5, // phone-start: flips from Waiting for Watch to the live run
  watchStartPress: 43.5, // watch-start: START pressed
  coachCue:
    "Hey Daniel, you're cruising at 5 minutes and 20 seconds per kilometre after one kilometre, and your cadence is a solid 170 steps per minute. Keep that rhythm going!",
};

/** Phone-screen tap positions (px in the 1206×2622 recording). */
export const TAPS = {
  profileTab: { x: 1008, y: 2445 },
  connectedDevices: { x: 600, y: 1747 },
  getWatchApp: { x: 594, y: 1149 },
  pairGarmin: { x: 594, y: 1329 },
  enterCode: { x: 601, y: 2296 },
  linkWatch: { x: 601, y: 1643 },
  runWithoutRoute: { x: 603, y: 1253 },
  prepareForWatch: { x: 603, y: 2073 }, // "Send to Garmin Watch"
};
