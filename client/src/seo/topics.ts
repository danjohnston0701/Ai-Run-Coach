/**
 * Content for the public topic pages (devices, goals, pricing, comparisons) that
 * answer engines quote. Rendered by `pages/marketing/TopicPage.tsx`, pre-rendered
 * with their FAQs as FAQPage JSON-LD (see seo/pages.ts).
 *
 * Plain data, no imports: `server/web-serving.test.ts` reads the paths to check
 * every topic URL is an SPA route.
 *
 * Writing rules:
 * - Open with one quotable sentence that answers the page's question.
 * - Only claim what the apps really do (CLAUDE.md is the reference). Allowances
 *   mirror `server/tier-limits.ts`; change them together. Prices (`PRICES_USD`)
 *   are the US store prices Daniel gave on 2026-12-16; update them with the stores.
 * - Comparisons stay factual and fair, describe other apps by approach rather than
 *   by price or feature lists that go stale, and carry an "as of" month.
 */

export interface TopicSection {
  heading: string;
  paragraphs?: string[];
  bullets?: string[];
}

export interface TopicTable {
  caption: string;
  columns: string[];
  rows: string[][];
}

export interface Topic {
  path: string;
  /** Group for navigation and breadcrumbs. */
  group: "Watches" | "Training plans" | "Compare" | "Pricing";
  /** Short name for links. */
  name: string;
  title: string;
  description: string;
  eyebrow: string;
  h1: string;
  /** The quotable answer, first thing on the page. */
  lead: string;
  sections: TopicSection[];
  tables?: TopicTable[];
  faqs: { q: string; a: string }[];
  /** Paths of related pages to link at the bottom. */
  related: string[];
  /** For comparisons: when the description of the other app was last checked. */
  checked?: string;
}

const TRIAL = "Every new account gets a 30-day free trial with no card needed.";

/** US App Store / Google Play prices. Other countries are priced locally by the stores. */
export const PRICES_USD = {
  lite: { monthly: "6.49", annual: "64.99" },
  liteNoPlans: { monthly: "4.39", annual: "43.99" },
  standard: { monthly: "12.99", annual: "129.99" },
  standardNoPlans: { monthly: "9.99", annual: "99.99" },
} as const;
const P = PRICES_USD;
const perMonth = (annual: string) => `$${(Number(annual) / 12).toFixed(2)} a month`;
const PRICE_LINE = `Lite costs US$${P.lite.monthly} a month or US$${P.lite.annual} a year, and Standard US$${P.standard.monthly} a month or US$${P.standard.annual} a year. Without AI training plans, Lite is US$${P.liteNoPlans.monthly} a month (US$${P.liteNoPlans.annual} a year) and Standard US$${P.standardNoPlans.monthly} a month (US$${P.standardNoPlans.annual} a year).`;

export const TOPICS: Topic[] = [
  /* ── Pricing ─────────────────────────────────────────────────────────── */
  {
    path: "/pricing",
    group: "Pricing",
    name: "Pricing",
    title: "Ai Run Coach pricing — free trial, Lite and Standard plans",
    description: `Ai Run Coach is free to download with a 30-day free trial, no card needed. Then Lite from US$${P.liteNoPlans.monthly} a month or Standard from US$${P.standardNoPlans.monthly} a month, with or without AI training plans.`,
    eyebrow: "Pricing",
    h1: "Ai Run Coach pricing",
    lead: `Ai Run Coach is free to download and every new account gets a 30-day free trial with no card needed. After that, Lite costs US$${P.lite.monthly} a month and Standard US$${P.standard.monthly} a month, or less without AI training plans (from US$${P.liteNoPlans.monthly} a month), and paying yearly saves about 17%.`,
    sections: [
      {
        heading: "How the free trial works",
        paragraphs: [
          "The trial starts when you create an account and lasts 30 days. We never ask for payment details during it, so nothing is charged when it ends: your account simply asks you to pick a plan to keep the AI features.",
          "The trial includes live AI coaching, an AI training plan (its first four sessions), AI route generation, post-run analysis and AI-designed one-off sessions, so you can try everything before you decide.",
        ],
      },
      {
        heading: "Lite or Standard",
        paragraphs: [
          "Lite suits runners who run a few times a week. Standard is for higher mileage, several plans a year and more routes. Both include every feature; they differ in how much AI coaching, analysis and planning you get each month.",
          "Each comes in two versions: with AI training plans, or without them for runners who follow their own plan or a club's and only want the live coaching and analysis. The version without AI plans costs less.",
          "The prices on this page are US prices. In other countries the App Store and Google Play set the price in your local currency, and the app shows it before you subscribe. Subscriptions are billed through the store and can be cancelled there at any time.",
        ],
      },
      {
        heading: "Free forever",
        bullets: [
          "The Garmin, Apple Watch and Galaxy Watch apps (no separate purchase).",
          "Recording runs and walks, your run history, splits and personal bests.",
          "Sharing your run live with friends and family in their browser.",
          "Importing your past runs from Apple Health, Health Connect or a Strava archive.",
        ],
      },
    ],
    tables: [
      {
        caption: "Prices (US dollars)",
        columns: ["", "Monthly", "Yearly", "Yearly works out at"],
        rows: [
          ["Lite", `$${P.lite.monthly}`, `$${P.lite.annual}`, perMonth(P.lite.annual)],
          ["Lite without AI plans", `$${P.liteNoPlans.monthly}`, `$${P.liteNoPlans.annual}`, perMonth(P.liteNoPlans.annual)],
          ["Standard", `$${P.standard.monthly}`, `$${P.standard.annual}`, perMonth(P.standard.annual)],
          ["Standard without AI plans", `$${P.standardNoPlans.monthly}`, `$${P.standardNoPlans.annual}`, perMonth(P.standardNoPlans.annual)],
        ],
      },
      {
      caption: "Monthly allowances by plan (with AI training plans)",
      columns: ["", "Free trial (30 days)", "Lite", "Standard"],
      rows: [
        ["AI-coached running", "50 km", "100 km a month", "400 km a month"],
        ["AI training plans", "1 (first 4 sessions)", "1 a month", "3 a month"],
        ["AI route generation", "5", "10 a month", "30 a month"],
        ["Post-run AI analysis", "15", "20 a month", "75 a month"],
        ["AI-designed one-off sessions", "4", "5 a month", "15 a month"],
      ],
      },
    ],
    faqs: [
      { q: "Is Ai Run Coach free?", a: `Ai Run Coach is free to download. ${TRIAL} After that, the AI coaching, plans and analysis need a Lite or Standard subscription. Recording runs, your history and the watch apps stay free.` },
      { q: "How much does Ai Run Coach cost?", a: `${PRICE_LINE} Every account starts with a 30-day free trial, no card needed. Outside the US, the App Store and Google Play set the price in local currency.` },
      { q: "Do I need a credit card for the free trial?", a: "No. The 30-day trial is handled on our side and never asks for payment details, so you can't be charged when it ends." },
      { q: "What is the difference between Lite and Standard?", a: "Both include every feature. Standard gives four times the AI-coached distance of Lite (400 km a month versus 100 km), three training plans a month instead of one, and more routes, analyses and one-off sessions." },
      { q: "Can I subscribe without AI training plans?", a: "Yes. Lite and Standard both come in a cheaper version without AI training plans, for runners who already follow a plan and want the live coaching and post-run analysis." },
      { q: "How do I cancel?", a: "Subscriptions are managed by the App Store or Google Play. Cancel in your Apple ID or Google Play subscription settings; you keep access until the end of the period you paid for." },
    ],
    related: ["/compare/runna", "/compare/strava", "/couch-to-5k", "/garmin"],
  },

  /* ── Watches ─────────────────────────────────────────────────────────── */
  {
    path: "/garmin",
    group: "Watches",
    name: "Garmin",
    title: "AI running coach for Garmin watches — Ai Run Coach",
    description:
      "Ai Run Coach is a free Garmin Connect IQ app that gives you live AI voice coaching from your Garmin's own GPS and heart rate. Works with Forerunner, fēnix, epix, Venu, vívoactive, Instinct and more.",
    eyebrow: "Garmin",
    h1: "An AI running coach for your Garmin watch",
    lead: "Ai Run Coach turns your Garmin into a live AI running coach: a free Connect IQ watch app records the run with your Garmin's own GPS and heart rate, and your coach talks you through it in your headphones, based on what the watch measures.",
    sections: [
      {
        heading: "How it works",
        paragraphs: [
          "Install the free Ai Run Coach app from the Garmin Connect IQ Store and link it to the phone app. Prepare a run, a plan session or a route on your phone and send it to your watch with one tap; the watch app opens and is ready to start.",
          "Press start on the watch. Your Garmin records distance, pace, heart rate, cadence and altitude, and sends them to your phone, which speaks the coaching through your headphones. When you stop, the run is saved with the watch's numbers as the record.",
        ],
      },
      {
        heading: "What you see on the watch",
        bullets: [
          "Pace, distance, time, heart rate and heart-rate zone on clear data screens.",
          "For interval sessions, the current rep, what's left of it and what comes next.",
          "Your coach's prompts at the right moment: pace, heart-rate zone, hills, splits and the finish.",
        ],
      },
      {
        heading: "Supported Garmin watches",
        paragraphs: [
          "More than 80 Garmin watches running Connect IQ 3.2 or later, including the Forerunner, fēnix, epix, Enduro, Instinct, Venu, vívoactive and MARQ families. The Connect IQ Store listing shows whether yours is supported.",
        ],
      },
      {
        heading: "Garmin Connect and Garmin Coach",
        paragraphs: [
          "Garmin's own Garmin Coach and daily suggested workouts give you a plan on the watch. Ai Run Coach adds what they don't: a coach that speaks to you during the run about what is happening right now, written analysis after it, and a plan built from your own recent running. You can also link Garmin Connect so runs recorded with Garmin's own activity app arrive in Ai Run Coach too.",
        ],
      },
    ],
    faqs: [
      { q: "Does Ai Run Coach work with Garmin?", a: "Yes. Ai Run Coach has a free Garmin Connect IQ watch app for more than 80 Garmin models, including Forerunner, fēnix, epix, Venu, vívoactive and Instinct. The watch records the run and your phone speaks the live coaching." },
      { q: "Do I need my phone with me?", a: "Yes, carry your phone. The watch measures the run, and the phone app turns those numbers into spoken coaching in your headphones and saves the run. If the watch loses signal, the phone can take over." },
      { q: "Is the Garmin app free?", a: "The Connect IQ app is free. The AI coaching itself comes with the Ai Run Coach trial or subscription." },
      { q: "Can I send training plan sessions to my Garmin?", a: "Yes. Open a plan session on your phone and choose Send to Garmin Watch. The watch shows each phase of the session, such as warm-up, reps and recoveries, and your coach calls them out." },
    ],
    related: ["/apple-watch", "/galaxy-watch", "/half-marathon-training-plan", "/pricing"],
  },
  {
    path: "/apple-watch",
    group: "Watches",
    name: "Apple Watch",
    title: "AI running coach for Apple Watch — Ai Run Coach",
    description:
      "Ai Run Coach includes an Apple Watch app: start a coached run from your wrist, see pace, heart rate and intervals, and hear live AI coaching through your iPhone or your watch.",
    eyebrow: "Apple Watch",
    h1: "An AI running coach on your Apple Watch",
    lead: "Ai Run Coach includes an Apple Watch app with the iPhone app: start a coached run from your wrist, follow pace, heart rate and intervals on the watch, and hear live AI voice coaching based on your Apple Watch's heart rate and motion.",
    sections: [
      {
        heading: "How it works",
        paragraphs: [
          "The Apple Watch app installs with the iPhone app. Prepare a run or a plan session on your iPhone and tap Send to Apple Watch, or start from the watch. Your Apple Watch records heart rate and the workout, and everything lands in the same run history, insights and Apple Health.",
          "You choose where the coach speaks: through your iPhone, or from the Apple Watch itself (Settings › Coaching Voice).",
        ],
      },
      {
        heading: "On your wrist",
        bullets: [
          "Pace, distance, time, heart rate and heart-rate zone.",
          "The current rep and what comes next in interval sessions.",
          "A tap on the wrist when your coach has something to say.",
        ],
      },
    ],
    faqs: [
      { q: "Does Ai Run Coach have an Apple Watch app?", a: "Yes. The Apple Watch app is included with the iPhone app at no extra cost. It records your heart rate and workout and shows pace, distance and intervals while your coach talks you through the run." },
      { q: "Can the coaching play from the Apple Watch?", a: "Yes. In the app's Coaching Voice setting you can choose iPhone or Apple Watch as the speaker for your coach." },
      { q: "Does it save runs to Apple Health?", a: "Yes. Runs recorded with Ai Run Coach are saved to Apple Health, and you can import past runs from Apple Health recorded by other apps." },
    ],
    related: ["/garmin", "/galaxy-watch", "/couch-to-5k", "/pricing"],
  },
  {
    path: "/galaxy-watch",
    group: "Watches",
    name: "Galaxy Watch",
    title: "AI running coach for Samsung Galaxy Watch and Wear OS — Ai Run Coach",
    description:
      "Ai Run Coach has a Wear OS app for Samsung Galaxy Watch 4 and later: start a coached run on your watch, see pace, heart rate and intervals, and hear live AI coaching through your Android phone.",
    eyebrow: "Galaxy Watch · Wear OS",
    h1: "An AI running coach for Galaxy Watch",
    lead: "Ai Run Coach includes a Wear OS app for Samsung Galaxy Watch 4 and later: your watch records heart rate and the run, and the Android app turns it into live AI voice coaching in your headphones.",
    sections: [
      {
        heading: "How it works",
        paragraphs: [
          "Install Ai Run Coach on your Android phone, then add the watch app on your Galaxy Watch from Google Play (the phone app opens the listing on your watch). Prepare a run or plan session on your phone, tap Send to Samsung Watch and the watch app opens ready to start.",
          "The watch measures heart rate, pace and distance and sends them to the phone, which speaks the coaching. The run is saved to the same history and insights as your phone runs.",
        ],
      },
      {
        heading: "On your wrist",
        bullets: [
          "Pace, distance, time, heart rate and heart-rate zone, readable at any font size.",
          "The current rep, what's left of it and what comes next in interval sessions.",
        ],
      },
    ],
    faqs: [
      { q: "Does Ai Run Coach work with Samsung Galaxy Watch?", a: "Yes. Ai Run Coach has a Wear OS app for Galaxy Watch 4 and later, included with the Android app. The watch records the run and your phone speaks the live coaching." },
      { q: "Does it work with other Wear OS watches?", a: "The watch app is a standard Wear OS app built and tested for Galaxy Watch. Other Wear OS 3+ watches paired with an Android phone may work but haven't been tested." },
      { q: "Does it work with an iPhone?", a: "No. Galaxy Watch and Wear OS watches pair with Android phones. On iPhone, use the Apple Watch app or the Garmin app." },
    ],
    related: ["/garmin", "/apple-watch", "/10k-training-plan", "/pricing"],
  },

  /* ── Training plans ──────────────────────────────────────────────────── */
  {
    path: "/couch-to-5k",
    group: "Training plans",
    name: "Couch to 5K",
    title: "Couch to 5K app with a live AI coach — Ai Run Coach",
    description:
      "Start running with an AI coach in your ear. Ai Run Coach builds a beginner walk-run plan from an easy first orientation run and talks you through every session until you can run 5K.",
    eyebrow: "Beginners · Couch to 5K",
    h1: "Couch to 5K, with a coach in your ear",
    lead: "Ai Run Coach is a couch to 5K app that starts with an easy orientation run to see where you are, builds a walk-run plan from it, and talks you through every walk and run interval until you can run 5K without stopping.",
    sections: [
      {
        heading: "How the beginner plan works",
        bullets: [
          "Your first session is an easy orientation run, not a test. Your coach uses it to set the starting point, so the plan never guesses.",
          "Sessions are walk-run intervals that grow gradually. Your coach calls every switch between walking and running, so you never need to watch the clock.",
          "Rest days are built in: never more than two running days in a row, and never back-to-back hard days.",
          "Missed a week? The plan moves back with you instead of leaving you behind.",
        ],
      },
      {
        heading: "Coached as you go",
        paragraphs: [
          "During each session your coach tells you when to run and when to walk, how long is left, and whether to ease off. If your heart rate climbs too high, it tells you to slow down. A calm, encouraging coaching style suits most beginners, and you can choose the voice and personality.",
        ],
      },
      {
        heading: "Walking first?",
        paragraphs: [
          "If running isn't the goal yet, Ai Run Coach also coaches walks, with plans for general fitness, building endurance or coming back from an injury.",
        ],
      },
    ],
    faqs: [
      { q: "What is the best couch to 5K app?", a: "Look for one that adapts to you. Ai Run Coach starts with an orientation run, builds a walk-run plan from your own pace, and speaks to you live through every interval, adjusting when you miss sessions." },
      { q: "How long does it take to go from couch to 5K?", a: "Most beginner plans take 8 to 12 weeks with three sessions a week. Ai Run Coach sets the length from your goal and starting point, and you can choose a plan of up to 20 weeks." },
      { q: "Can I do couch to 5K if I can't run at all yet?", a: "Yes. The plan starts with walk-run intervals and short running spells, and your coach tells you when to switch. If you prefer, start with a walking plan first." },
      { q: "Is it free?", a: `${TRIAL} The trial includes the first four sessions of an AI training plan and live coaching.` },
    ],
    related: ["/10k-training-plan", "/walking", "/apple-watch", "/pricing"],
  },
  {
    path: "/10k-training-plan",
    group: "Training plans",
    name: "10K training plan",
    title: "10K training plan built by AI from your own runs — Ai Run Coach",
    description:
      "Get a personalised 10K training plan from Ai Run Coach: paces and heart-rate zones from your own recent runs, safe weekly progression and live voice coaching in every session.",
    eyebrow: "10K",
    h1: "A 10K training plan that fits your running",
    lead: "Ai Run Coach builds a 10K training plan from your last 30 days of running: it sets your starting volume and long run from what you already do, gives you easy, tempo and interval paces from your best recent effort, and coaches every session live.",
    sections: [
      {
        heading: "What's in the plan",
        bullets: [
          "Easy runs, one long run a week, and at most two quality sessions (tempo, intervals, hills or fartlek).",
          "Weekly volume and long-run increases capped so the load builds safely, with lighter recovery weeks.",
          "Paces from your own best recent effort, and heart-rate zones if you run with a watch or chest strap.",
          "Your club runs or regular sessions stay on their day and count toward your week.",
        ],
      },
      {
        heading: "A target time or a race date",
        paragraphs: [
          "Add a race and a goal time and the plan ends in race week, up to 20 weeks out. Without a race, choose the length and the plan builds steadily toward a realistic 10K by the end.",
        ],
      },
    ],
    faqs: [
      { q: "How long should a 10K training plan be?", a: "Usually 6 to 12 weeks, depending on your current running. Ai Run Coach sets the starting load from your last 30 days of runs and lets you choose up to 20 weeks, or ends the plan on your race day." },
      { q: "How many days a week should I run for a 10K?", a: "Three to five. Ai Run Coach plans around the days you choose and never schedules three running days in a row." },
      { q: "Does the plan change if I miss sessions?", a: "Yes. Runs recorded anywhere complete the matching session, and if you miss a week the remaining sessions move back a week." },
    ],
    related: ["/couch-to-5k", "/half-marathon-training-plan", "/garmin", "/pricing"],
  },
  {
    path: "/half-marathon-training-plan",
    group: "Training plans",
    name: "Half marathon training plan",
    title: "Half marathon training plan with AI coaching — Ai Run Coach",
    description:
      "A personalised half marathon training plan that ends on race day: built from your own runs, safe long-run progression, race-pace work and live AI voice coaching in every session.",
    eyebrow: "Half marathon",
    h1: "A half marathon training plan that ends on race day",
    lead: "Ai Run Coach builds a half marathon training plan around your race: it counts back from race day, starts from your current weekly volume and long run, and progresses them safely to the 21.1 km start line with live coaching in every session.",
    sections: [
      {
        heading: "Built around your race",
        bullets: [
          "Add your race and target time; a race within 20 weeks sets the plan length so it ends in race week, with a taper.",
          "A race further away becomes a long-term goal: the plan builds your base first instead of peaking too early.",
          "Long runs grow gradually and stay the longest session of the week; recovery weeks cut both volume and long run.",
        ],
      },
      {
        heading: "Coached on race-specific sessions",
        paragraphs: [
          "Tempo runs, intervals and long runs each get their own phase-by-phase coaching: your coach calls the warm-up, every rep and recovery, holds you to your target pace and tells you how far is left. Easy days stay easy: if you run them at tempo pace, your coach says so.",
        ],
      },
    ],
    faqs: [
      { q: "How many weeks do I need to train for a half marathon?", a: "Typically 10 to 16 weeks for a runner who already runs regularly. Ai Run Coach counts back from your race date (up to 20 weeks) and starts from your current running." },
      { q: "What should my longest run be before a half marathon?", a: "Many runners peak at 16 to 19 km. Ai Run Coach grows your long run from where it is now, with capped weekly increases, so the peak fits your starting point and the time available." },
      { q: "Can Ai Run Coach help me hit a target time?", a: "Yes. Add a target time and the plan sets paces from your best recent effort; during the race-pace sessions your coach tells you if you're ahead of or behind target." },
    ],
    related: ["/marathon-training-plan", "/10k-training-plan", "/garmin", "/compare/runna"],
  },
  {
    path: "/marathon-training-plan",
    group: "Training plans",
    name: "Marathon training plan",
    title: "Marathon training plan with an AI coach — Ai Run Coach",
    description:
      "Train for a marathon with a plan built from your own running and a coach in your ear: safe long-run and volume progression, race-pace sessions, recovery weeks and a taper to race day.",
    eyebrow: "Marathon",
    h1: "Marathon training with a coach on every run",
    lead: "Ai Run Coach builds a marathon training plan from your current running and your race date, progresses your weekly volume and long run within safe limits, and coaches every session live, from easy runs to race-pace long runs.",
    sections: [
      {
        heading: "How the plan is built",
        bullets: [
          "Starting volume and long run come from your last 30 days of runs, never invented figures.",
          "Week-on-week volume and long-run growth are capped, with deload weeks lower in both.",
          "At most two quality sessions a week, and never three running days in a row.",
          "A race within 20 weeks ends the plan in race week; a later race starts with a base-building phase.",
        ],
      },
      {
        heading: "On the long runs",
        paragraphs: [
          "Your coach tracks the whole run, not just the last split: pace drift, heart-rate drift on the hills, and how far is left. Afterwards it explains what went well and what to change.",
        ],
      },
    ],
    faqs: [
      { q: "How long is a marathon training plan?", a: "Usually 16 to 20 weeks for runners who already run regularly. Ai Run Coach plans up to 20 weeks ending on your race day, or a base-building phase when the race is further away." },
      { q: "Is an AI marathon plan safe?", a: "Every Ai Run Coach plan is checked against load rules before you see it: capped weekly and long-run increases, rest days, recovery weeks and a limit on hard sessions. Sessions that break a rule are corrected automatically." },
      { q: "Can I keep my club runs?", a: "Yes. Tell the app about your regular sessions; they stay on their day and count toward your weekly volume." },
    ],
    related: ["/half-marathon-training-plan", "/garmin", "/compare/runna", "/pricing"],
  },
  {
    path: "/walking",
    group: "Training plans",
    name: "Walking coach",
    title: "AI walking coach app — walks, walk-runs and fitness plans | Ai Run Coach",
    description:
      "Ai Run Coach coaches walks as well as runs: live voice coaching on pace and heart rate, walk-run intervals, and plans for general fitness, endurance or coming back from injury.",
    eyebrow: "Walking",
    h1: "An AI coach for walking, too",
    lead: "Ai Run Coach is an AI walking coach as well as a running coach: it coaches walks and walk-runs live with walking-specific prompts, and builds plans for general fitness, endurance or an injury comeback without ever asking you to race.",
    sections: [
      {
        heading: "Walks are coached as walks",
        paragraphs: [
          "Choose Free Walk or a walk session and your coach talks about walking pace, posture and effort, never running splits. Walk-run sessions call every switch between walking and running.",
        ],
      },
      {
        heading: "Plans for goals that aren't races",
        bullets: [
          "General fitness, building endurance, weight management or coming back from injury.",
          "Effort and time on your feet rather than race paces and time trials.",
          "An optional target date sets the plan's length.",
        ],
      },
    ],
    faqs: [
      { q: "Can I use Ai Run Coach just for walking?", a: "Yes. Ai Run Coach coaches walks with walking-specific prompts, records them in your history and can build a walking or walk-run plan for fitness or endurance." },
      { q: "What is a walk-run plan?", a: "A plan that alternates walking and running intervals, so beginners and returning runners build up gradually. Your coach tells you when to switch." },
    ],
    related: ["/couch-to-5k", "/apple-watch", "/pricing", "/10k-training-plan"],
  },

  /* ── Comparisons ─────────────────────────────────────────────────────── */
  {
    path: "/compare/runna",
    group: "Compare",
    name: "Ai Run Coach vs Runna",
    title: "Ai Run Coach vs Runna — which running coach app is right for you?",
    description:
      "Ai Run Coach and Runna both build personalised running plans. Runna focuses on structured plans and workouts; Ai Run Coach adds a live AI coach that talks about what is happening in your run.",
    eyebrow: "Compare",
    h1: "Ai Run Coach vs Runna",
    lead: "Runna and Ai Run Coach both build personalised training plans. The main difference is during the run: Runna guides you through structured workouts with pace prompts, while Ai Run Coach speaks as a live AI coach that reacts to your pace, heart rate, hills and route as they happen, and also coaches walks.",
    checked: "December 2026",
    sections: [
      {
        heading: "Where they're alike",
        bullets: [
          "Personalised plans for 5K to marathon, with paces from your own running.",
          "Interval, tempo and long-run sessions with audio guidance.",
          "Garmin and Apple Watch support.",
        ],
      },
      {
        heading: "Where Ai Run Coach is different",
        bullets: [
          "Live coaching generated for the moment: hills ahead, heart-rate drift, a pace that's drifted, the final 500 m, rather than set workout prompts.",
          "Choose your coach's voice, accent and personality, from zen to tough love.",
          "Galaxy Watch (Wear OS) app, as well as Garmin and Apple Watch.",
          "Walking and walk-run coaching, and plans for goals that aren't races.",
          "Turn-by-turn route navigation and AI-generated routes, group runs and live run sharing.",
          "A 30-day free trial with no card needed.",
        ],
      },
      {
        heading: "Who might prefer Runna",
        paragraphs: [
          "Runna is a well-established plan app with a large library of plans and an active community, and it's part of Strava. If you mainly want a structured plan delivered to your watch and don't need a coach talking to you, it's a strong choice.",
        ],
      },
    ],
    faqs: [
      { q: "Is Ai Run Coach a good Runna alternative?", a: "Yes, especially if you want a coach that talks to you during the run. Ai Run Coach builds personalised plans like Runna, and adds live AI voice coaching that reacts to your pace, heart rate and terrain, plus walking coaching and a Galaxy Watch app." },
      { q: "Which is cheaper, Ai Run Coach or Runna?", a: `Ai Run Coach costs US$${P.lite.monthly} a month for Lite or US$${P.standard.monthly} for Standard (from US$${P.liteNoPlans.monthly} without AI plans), after a 30-day free trial with no card needed. Runna's price varies by country and changes over time, so check it in the Runna app.` },
      { q: "Can I use Ai Run Coach with Garmin like Runna?", a: "Yes. Ai Run Coach has its own free Garmin Connect IQ app: send a session to the watch, run it there, and hear the coaching through your phone." },
    ],
    related: ["/compare/strava", "/compare/nike-run-club", "/half-marathon-training-plan", "/pricing"],
  },
  {
    path: "/compare/strava",
    group: "Compare",
    name: "Ai Run Coach vs Strava",
    title: "Ai Run Coach vs Strava — AI coach or social tracker?",
    description:
      "Strava is a social network and activity tracker for runners and cyclists. Ai Run Coach is an AI running coach that talks you through every run and builds your training plan.",
    eyebrow: "Compare",
    h1: "Ai Run Coach vs Strava",
    lead: "Strava is the social network for runners and cyclists: you record activities, follow friends, compete on segments and analyse your training. Ai Run Coach is a coach: it talks to you during every run, explains it afterwards and builds the plan for the next one.",
    checked: "December 2026",
    sections: [
      {
        heading: "Different jobs",
        paragraphs: [
          "Strava is best at the social side of running: a feed of friends' activities, clubs, segments and leaderboards across running, cycling and other sports. Ai Run Coach focuses on coaching one runner (or walker) at a time, before, during and after each run.",
        ],
      },
      {
        heading: "What Ai Run Coach adds",
        bullets: [
          "A live AI voice coach during the run: pace, heart-rate zones, hills, splits, intervals and turn-by-turn navigation.",
          "Adaptive training plans built from your own recent running, with every session coached phase by phase.",
          "Written post-run analysis, and Run Compare to see why one run was faster than another.",
          "Group runs with individual coaching and live run sharing in a browser.",
        ],
      },
      {
        heading: "Using both",
        paragraphs: [
          "Many runners keep Strava for the social side. To bring your history into Ai Run Coach, import your Strava data export on the web, or import runs from Apple Health or Health Connect.",
        ],
      },
    ],
    faqs: [
      { q: "Is Ai Run Coach like Strava?", a: "Not really. Strava is a social activity tracker; Ai Run Coach is a running coach app that speaks to you during the run, analyses it afterwards and builds adaptive plans. Many runners use both." },
      { q: "Can I import my Strava runs into Ai Run Coach?", a: "Yes. Request your data archive from Strava and upload it on airuncoach.live/import/strava. Your runs are read in your browser and your history arrives in Ai Run Coach." },
      { q: "Does Ai Run Coach have segments or a social feed?", a: "No feed or segments. Ai Run Coach has friends, group runs with a shared leaderboard and live run sharing." },
    ],
    related: ["/compare/runna", "/compare/nike-run-club", "/pricing", "/garmin"],
  },
  {
    path: "/compare/nike-run-club",
    group: "Compare",
    name: "Ai Run Coach vs Nike Run Club",
    title: "Ai Run Coach vs Nike Run Club — guided runs or a live AI coach?",
    description:
      "Nike Run Club offers free pre-recorded guided runs and a handful of plans. Ai Run Coach gives live AI coaching that reacts to your run and builds a plan from your own running.",
    eyebrow: "Compare",
    h1: "Ai Run Coach vs Nike Run Club",
    lead: "Nike Run Club is a free app with pre-recorded audio-guided runs and a small set of training plans. Ai Run Coach is a live AI coach: what it says is generated for your run as it happens, and your plan is built from your own recent running.",
    checked: "December 2026",
    sections: [
      {
        heading: "Pre-recorded versus live",
        paragraphs: [
          "Nike Run Club's guided runs are recorded in advance by coaches and athletes, so everyone hears the same thing at the same point. Ai Run Coach knows your target, heart-rate zones, the hill ahead and how your last run on the route went, and speaks up when something changes.",
        ],
      },
      {
        heading: "What Ai Run Coach adds",
        bullets: [
          "Plans built from your last 30 days of running, adjusted when you miss sessions.",
          "Interval sessions where your coach calls every rep and recovery.",
          "Written post-run analysis and run comparison.",
          "Garmin, Apple Watch and Galaxy Watch apps.",
        ],
      },
      {
        heading: "Who might prefer Nike Run Club",
        paragraphs: [
          "If you want a free app with motivating guided runs and don't need a personalised plan, Nike Run Club is a good place to start.",
        ],
      },
    ],
    faqs: [
      { q: "Is Ai Run Coach better than Nike Run Club?", a: "They suit different runners. Nike Run Club is free with pre-recorded guided runs; Ai Run Coach is a paid AI coach with a free trial that speaks live about your run and builds a personalised, adaptive plan." },
      { q: "Is there a free trial?", a: TRIAL },
    ],
    related: ["/compare/runna", "/compare/strava", "/couch-to-5k", "/pricing"],
  },
];

/** Questions answered on the home page (FAQPage JSON-LD on "/"). */
export const LANDING_FAQS: { q: string; a: string }[] = [
  {
    q: "What is Ai Run Coach?",
    a: "Ai Run Coach is an AI running coach app for iPhone and Android. It talks you through every run in real time about your pace, heart rate, hills and cadence, explains each run afterwards and builds adaptive training plans from 5K to marathon.",
  },
  {
    q: "What is the best AI running coach app?",
    a: "The best one coaches you during the run, not just before and after. Ai Run Coach speaks live coaching generated for the moment, builds plans from your own running with safe load rules, and works with Garmin, Apple Watch and Galaxy Watch.",
  },
  {
    q: "Does Ai Run Coach work with Garmin, Apple Watch and Galaxy Watch?",
    a: "Yes. There's a free Garmin Connect IQ app for more than 80 Garmin watches, an Apple Watch app included with the iPhone app, and a Wear OS app for Galaxy Watch 4 and later included with the Android app.",
  },
  {
    q: "Is there a free trial?",
    a: TRIAL,
  },
  {
    q: "Can Ai Run Coach build a half marathon or marathon plan?",
    a: "Yes. Add your race and target time and the plan ends in race week (up to 20 weeks out), starting from your last 30 days of running and progressing volume and long runs within safe limits.",
  },
  {
    q: "Does it coach walking and run/walk?",
    a: "Yes. Walks get walking-specific coaching, walk-run sessions call every switch, and beginners start with an orientation run and a walk-run plan.",
  },
];

export const TOPIC_PATHS = TOPICS.map((t) => t.path);

export function topicByPath(path: string): Topic | undefined {
  const clean = path.length > 1 ? path.replace(/\/+$/, "") : path;
  return TOPICS.find((t) => t.path === clean);
}
