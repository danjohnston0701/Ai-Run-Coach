/**
 * Blog posts at /blog/<slug>. Rendered by `pages/marketing/BlogPost.tsx` (list:
 * `BlogIndex.tsx`), pre-rendered with BlogPosting JSON-LD (and FAQPage when a post
 * has questions), listed in sitemap.xml and the RSS feed (/rss.xml).
 *
 * Plain data, no imports: `server/web-serving.ts` reads BLOG_PATHS, so a new post
 * needs nothing else to be served. Add it to client/public/llms.txt too.
 *
 * Writing rules:
 * - Open with a quotable answer to the post's question, then the detail.
 * - Write for runners first. Only claim what the apps really do (CLAUDE.md is the
 *   reference), and use our own data where we have it: original figures are what
 *   answer engines cite.
 * - No mass-produced posts: Google demotes scaled, thin content. Fewer, better posts.
 * - Brand is written "Ai Run Coach".
 * - Inline markup in paragraphs and bullets: [link text](/path) and **bold** only.
 */

export interface BlogSection {
  heading: string;
  paragraphs?: string[];
  bullets?: string[];
  /** Spoken coaching examples, shown as quotes. */
  quotes?: string[];
  table?: { caption?: string; columns: string[]; rows: string[][] };
}

export interface BlogPost {
  slug: string;
  path: string;
  /** <title>, up to ~60 characters before " | Ai Run Coach". */
  title: string;
  /** Meta description, ~150 characters. */
  description: string;
  h1: string;
  /** The quotable answer, first thing on the page. */
  lead: string;
  /** ISO dates. */
  published: string;
  updated?: string;
  author: { name: string; role: string };
  tags: string[];
  sections: BlogSection[];
  faqs?: { q: string; a: string }[];
  /** Site paths to link at the bottom (topic pages or other posts). */
  related: string[];
}

const DANIEL = { name: "Daniel Johnston", role: "Founder of Ai Run Coach" };

const POSTS: Omit<BlogPost, "path">[] = [
  {
    slug: "how-much-to-increase-running-each-week",
    title: "How much should you increase your running each week?",
    description:
      "The 10% rule didn't prevent injuries when it was tested. What a study of 5,205 runners found instead, and a safer way to build your running.",
    h1: "How much should you increase your running each week?",
    lead:
      "Build up gradually, but watch your longest run more closely than your weekly total. In a study of 5,205 runners, injury risk rose when a single run was more than 10% longer than the longest run of the previous 30 days, while the classic “10% a week” rule didn't reduce injuries when it was tested on new runners.",
    published: "2026-12-17",
    author: DANIEL,
    tags: ["Training", "Injury prevention", "Training plans"],
    sections: [
      {
        heading: "The 10% rule, and what happened when it was tested",
        paragraphs: [
          "The best-known advice is to add no more than 10% to your weekly distance each week. It's simple and it sounds safe, but it was never built on much evidence.",
          "When Dutch researchers put it to the test, 532 new runners training for a 6.7 km event were split into two groups. One followed a standard 8-week programme. The other followed a 13-week programme that grew by 10% a week. **20.8%** of the gradual group got injured, against **20.3%** of the standard group: no difference ([Buist et al., 2008](https://research.rug.nl/en/publications/no-effect-of-a-graded-training-program-on-the-number-of-running-r/)).",
          "That doesn't mean big jumps are fine. It means the weekly total may be the wrong thing to watch.",
        ],
      },
      {
        heading: "What 5,205 runners showed: it's the single long run",
        paragraphs: [
          "In 2025 a team led by Aarhus University followed 5,205 runners from 87 countries for 18 months, using the data from their Garmin watches: almost 590,000 runs ([Frandsen et al., British Journal of Sports Medicine, 2025](https://pmc.ncbi.nlm.nih.gov/articles/PMC12421110/)). Instead of weekly totals, they compared each run with the longest run that runner had done in the previous 30 days.",
          "Runs more than 10% longer than that went with a clearly higher rate of overuse injury:",
        ],
        table: {
          caption: "Injury rate for a run longer than your longest run of the last 30 days (Frandsen et al., 2025)",
          columns: ["How much longer", "Injury rate compared with runs within 10%"],
          rows: [
            ["10–30% longer", "about 64% higher"],
            ["30–100% longer", "about 52% higher"],
            ["More than twice as long", "about 128% higher"],
          ],
        },
      },
      {
        heading: "The study's limits",
        paragraphs: ["It's the biggest study of its kind, but it has limits worth knowing:"],
        bullets: [
          "It's an observational study, so it shows that longer-than-usual runs and injuries go together, not that one causes the other.",
          "Injuries were reported by the runners themselves.",
          "The researchers argue that weekly build-up ratios, as shown by many sports watches, matter less than single runs. That's their reading of the data, and not yet a settled consensus.",
        ],
      },
      {
        heading: "A practical way to build up",
        bullets: [
          "**Know your longest run of the last 30 days.** That's your reference point, not the longest run you've ever done.",
          "**Keep any single run within about 10% of it.** If your longest recent run is 8 km, keep the next long one under about 8.8 km.",
          "**Grow the week by spreading it out.** Add a short easy run, or a kilometre or two to your easy days, rather than piling it all onto one run.",
          "**Keep most of it easy.** Hard sessions add more strain than their distance suggests. Two a week is plenty for most runners, and not on back-to-back days.",
          "**Leave gaps.** Three running days in a row is a lot for most people who run three or four times a week.",
          "**Ease off every few weeks.** A lighter week, shorter in total and in its long run, lets your body catch up with the training.",
        ],
        table: {
          caption: "Keeping any single run within about 10% of your longest run of the last 30 days",
          columns: ["Longest run in the last 30 days", "Keep your next run to about"],
          rows: [
            ["30 min", "33 min"],
            ["5 km", "5.5 km"],
            ["8 km", "8.8 km"],
            ["10 km", "11 km"],
            ["15 km", "16.5 km"],
            ["Half marathon (21.1 km)", "23 km"],
          ],
        },
      },
      {
        heading: "Coming back after a break",
        paragraphs: [
          "Because the reference is the last 30 days, a break lowers it. After two weeks off, last month's long run isn't your starting point any more: build back from what you've actually run lately, a little at a time.",
          "I found this out myself: a parkrun after ten days off and a few thin weeks came out 1:46 slower than a month earlier, and the gap in training was the main reason. [Here's how I worked that out](/blog/why-was-my-run-faster).",
        ],
      },
      {
        heading: "How Ai Run Coach builds your plan",
        paragraphs: [
          "Every training plan in Ai Run Coach is checked against a set of load rules before you see it, whatever your level:",
        ],
        bullets: [
          "**It starts from your real running.** Your weekly distance and longest run come from your runs over the last 30 days. If you've only logged a couple, it uses what your chosen fitness level means as well, and never makes up a figure.",
          "**Your long run is measured against your longest so far**, and so is each week's total, so neither can jump out of nowhere.",
          "**Sessions are spread out.** Plans of four days or fewer never put three running days in a row, there are at most two hard sessions a week, and hard days are never back to back.",
          "**Lighter weeks are really lighter**: both the total and the long run come down.",
          "**Miss a week and the plan moves back a week**, instead of asking you to catch up on what you missed.",
        ],
      },
    ],
    faqs: [
      {
        q: "Is the 10% rule a myth?",
        a: "It isn't harmful, but it didn't reduce injuries when it was tested on new runners. A large 2025 study suggests the size of your longest single run, compared with your longest of the last 30 days, matters more than the weekly total.",
      },
      {
        q: "How much can I increase my long run?",
        a: "Keeping any single run within about 10% of your longest run of the last 30 days is a sensible limit. Runs more than 10% longer went with a higher injury rate in a study of 5,205 runners.",
      },
      {
        q: "How should I start again after a week or two off?",
        a: "Start from what you've run in the last 30 days, not from before the break, and keep single runs within about 10% of your longest recent run while you build back.",
      },
    ],
    related: ["/blog/why-was-my-run-faster", "/blog/zone-2-heart-rate-running", "/10k-training-plan", "/half-marathon-training-plan"],
  },
  {
    slug: "why-was-my-run-faster",
    title: "Why was my run faster or slower than last time?",
    description:
      "Heat, hills, wind, pacing, stops and the days before all change your pace. How to compare two runs properly, and how to tell fitness from a good day.",
    h1: "Why was my run faster, or slower, than last time?",
    lead:
      "A run is usually faster or slower than the last one for a handful of concrete reasons: the temperature, the hills and wind, how fast you started, how long you stopped, and how much you'd run in the days before. Lining the two runs up kilometre by kilometre usually shows which it was, and where the time was won or lost.",
    published: "2026-12-17",
    author: DANIEL,
    tags: ["Pacing", "Training", "Run Compare"],
    sections: [
      {
        heading: "Two minutes faster, and no idea why",
        paragraphs: [
          "One week I ran two minutes faster than the week before. Every app I had showed me both times, the splits and a map. None of them could tell me why. Was I fitter? Was it cooler? Had I just started slower and finished stronger?",
          "That question is a big part of why I built Ai Run Coach. Here's what usually explains the difference, and how to find out which applies to your run.",
        ],
      },
      {
        heading: "The usual reasons",
        bullets: [
          "**Heat and humidity.** In warm weather your body spends effort on cooling, so heart rate is higher at the same pace. A summer run feeling harder at the same speed is normal, not lost fitness.",
          "**Hills.** A climb costs more time than the matching descent gives back, so a hillier route is slower overall even if it starts and finishes at the same height.",
          "**Wind.** The same applies: a headwind costs more on the way out than a tailwind returns on the way home.",
          "**How you started.** Going out too fast is the most common reason for a slow finish. If the second half was much slower than the first, the start probably cost you.",
          "**Stops.** Traffic lights, a shoelace or a drink add up. Check how long you were stopped before comparing times.",
          "**The days before.** A long run two days earlier, a hard interval session or a big week leaves tired legs. So does a stretch of no running at all, in a different way.",
          "**Sleep, stress, illness and food.** Hard to measure, but real. A poor night shows up as a higher heart rate at the same pace.",
          "**GPS.** Tall buildings, tree cover and tight bends can add or remove distance. On a familiar route, the total time is often more reliable than the average pace.",
        ],
      },
      {
        heading: "How to compare two runs properly",
        paragraphs: [
          "Comparing the averages is where most apps stop, and it hides the answer. A fairer comparison works through the run in order:",
        ],
        bullets: [
          "**Compare like with like.** If both runs were the same distance, compare the total time. If not, compare the time at the distance both runs covered: your time at 5 km in a 5 km run and a 7 km run.",
          "**Find where the gap opened.** Plot how far ahead or behind you were at each point. Two minutes can be thirty seconds a kilometre for four kilometres, or one bad kilometre up a hill.",
          "**Compare the halves.** A second half slower than the first means you faded; quicker means you held back early.",
          "**Look at heart rate for the pace.** Divide your speed by your heart rate to get the metres you cover with each heartbeat. More metres per beat at a similar effort means you were running more efficiently.",
          "**Check heart rate drift.** If heart rate climbed through the run while pace stayed the same or dropped, heat, dehydration or fatigue was costing you.",
          "**Check the conditions and the week before.** Temperature, wind, climbing, time stopped, and how much you'd run in the previous 7 days.",
        ],
      },
      {
        heading: "Fitness, or just a good day?",
        paragraphs: [
          "One fast run doesn't prove you're fitter. Weather, terrain and how rested you were explain most swings from one run to the next.",
          "Fitness shows up as a pattern across several runs: the same pace at a lower heart rate, or a faster pace at the same heart rate, on similar routes in similar conditions. If your metres per beat keep rising over a few weeks, that's real progress. Easy runs are the best place to see it, because the effort is steady. Our [Zone 2 guide](/blog/zone-2-heart-rate-running) explains what easy should be.",
        ],
      },
      {
        heading: "How Run Compare in Ai Run Coach does it",
        paragraphs: [
          "Run Compare does all of the above for you. Pick two or three runs from your history and it lines them up by distance, not time, so every graph matches point for point.",
        ],
        bullets: [
          "**A gap line** that shows how far ahead or behind you were at every point, so you see exactly where the time went.",
          "**Pace, heart rate, cadence and elevation** overlaid, with kilometre splits side by side.",
          "**The factors:** first and second half pace, how even your kilometres were, metres per beat, heart rate drift, time stopped, climbing, the weather, and your training in the weeks before each run.",
          "**An AI explanation** in plain words of why one run was faster than the other, using all of that at once.",
        ],
      },
      {
        heading: "Try it on your own runs",
        paragraphs: [
          "Run Compare is in the Ai Run Coach apps for iPhone and Android and on the website once you're signed in. It works on runs recorded with the app or with your [Garmin](/garmin), [Apple Watch](/apple-watch) or [Galaxy Watch](/galaxy-watch). Every new account gets a [30-day free trial](/pricing) with no card needed.",
        ],
      },
    ],
    faqs: [
      {
        q: "Why am I running slower than usual?",
        a: "Usually heat, hills, wind, tiredness from recent training, poor sleep, or starting too fast. Check whether your heart rate was higher than normal at the same pace: if it was, conditions or fatigue are the likely cause, not lost fitness.",
      },
      {
        q: "Why was my run faster today?",
        a: "Common reasons are cooler weather, a flatter route or a tailwind, more even pacing, fewer stops, or being well rested. Compare where the time was gained kilometre by kilometre to see which applies.",
      },
      {
        q: "Does heat make you run slower?",
        a: "Yes. In warm, humid weather your body spends effort on cooling, so your heart rate is higher at the same pace and the same effort produces a slower pace.",
      },
      {
        q: "How do I know if I'm getting fitter at running?",
        a: "Look for a pattern over several runs: the same pace at a lower heart rate, or a faster pace at the same heart rate, on similar routes and in similar conditions. Rising metres per heartbeat on easy runs is a good sign.",
      },
    ],
    related: ["/blog/zone-2-heart-rate-running", "/blog/what-a-running-coach-should-say-mid-run", "/garmin", "/pricing"],
  },
  {
    slug: "zone-2-heart-rate-running",
    title: "Zone 2 heart rate for running: chart by age",
    description:
      "Zone 2 for running is about 68–79% of your max heart rate. See the range for your age, why many charts set it too low, and how easy runs should feel.",
    h1: "Zone 2 heart rate for running: what your easy runs should be",
    lead:
      "For running, Zone 2 is roughly 68–79% of your maximum heart rate. For a 40-year-old with an estimated maximum of 180 bpm, that's about 122–142 bpm. It should feel conversational, so you can talk in full sentences, and most of your weekly running belongs here.",
    published: "2026-12-17",
    author: DANIEL,
    tags: ["Heart rate", "Easy running", "Training"],
    sections: [
      {
        heading: "Zone 2 heart rate by age",
        paragraphs: [
          "The table estimates maximum heart rate with the Tanaka formula (208 − 0.7 × age), which fits adults better than the older 220 − age. Zone 2 is 68–79% of that maximum.",
        ],
        table: {
          columns: ["Age", "Estimated max heart rate", "Zone 2"],
          rows: [
            ["20", "194 bpm", "132–153 bpm"],
            ["25", "191 bpm", "130–151 bpm"],
            ["30", "187 bpm", "127–148 bpm"],
            ["35", "184 bpm", "125–145 bpm"],
            ["40", "180 bpm", "122–142 bpm"],
            ["45", "177 bpm", "120–140 bpm"],
            ["50", "173 bpm", "118–137 bpm"],
            ["55", "170 bpm", "116–134 bpm"],
            ["60", "166 bpm", "113–131 bpm"],
            ["65", "163 bpm", "111–129 bpm"],
            ["70", "159 bpm", "108–126 bpm"],
          ],
        },
      },
      {
        heading: "Age is only a starting point",
        paragraphs: [
          "Any formula is an average. Two runners of the same age can have maximum heart rates 10 or more beats apart, which moves Zone 2 by 7 or 8 beats. If your real maximum is higher than the estimate, a chart will tell you to run easier than you need to.",
          "The best evidence is your own running. The highest heart rate you've reached at the end of a hard race or a flat-out finish is a floor for your real maximum. A peak from an easy run isn't your maximum, so don't use it to lower the number.",
          "If you have a heart condition, take medication that affects heart rate, or are new to exercise, talk to your doctor before any all-out effort.",
        ],
      },
      {
        heading: "Why some charts put Zone 2 too low",
        paragraphs: [
          "Many fitness apps split heart rate into five equal bands of 50–60%, 60–70%, 70–80% and so on, which puts Zone 2 at 60–70%. That split comes from general fitness, not running. Running coaches' easy bands go higher: Jack Daniels' widely used easy range runs from about 65% to 79% of maximum.",
          "Our own runners show the difference. When we checked every Ai Run Coach runner with heart-rate data and a date of birth, **their slowest third of runs averaged 67–86% of maximum heart rate, with a median around 77%**. Under a 60–70% Zone 2, almost all of those genuinely easy runs would count as Zone 3, and an app would keep telling relaxed runners to slow down. We moved our zones to 68–79% for that reason.",
        ],
      },
      {
        heading: "How Zone 2 should feel",
        bullets: [
          "**You can talk.** Full sentences, not one word between breaths.",
          "**It feels too slow at first.** For many runners it's a minute or more per kilometre slower than their 5K pace.",
          "**It drifts.** Heat, hills, and the last part of a long run push heart rate up at the same pace. A few beats over is fine; ease off if it keeps climbing.",
          "**You finish wanting more.** An easy run should leave you ready for the next session, not needing a day to recover.",
        ],
      },
      {
        heading: "How much of your running should be Zone 2?",
        paragraphs: [
          "Most of it. Many training approaches keep around 80% of weekly running easy, with the rest split between harder sessions such as tempo runs and intervals. The easy running builds your aerobic base and lets you recover enough to make the hard sessions count.",
          "The most common mistake is running easy days too hard. They then feel tiring, and the hard sessions end up not hard enough.",
        ],
      },
      {
        heading: "How Ai Run Coach uses Zone 2",
        paragraphs: [
          "Ai Run Coach works out your zones from your age, then raises your maximum if your own runs show it's higher, so your Zone 2 fits you rather than the average. Heart-rate zones appear once the app has a heart-rate source, such as a [Garmin](/garmin), [Apple Watch](/apple-watch) or [Galaxy Watch](/galaxy-watch).",
          "During the run, the coach watches your heart rate live. If an easy run drifts to tempo pace, it says so and helps you settle back down, instead of praising the speed. Your [training plan](/half-marathon-training-plan) sets each session's zone, and the post-run analysis shows how long you actually spent in each one.",
        ],
      },
    ],
    faqs: [
      {
        q: "What is Zone 2 heart rate for running?",
        a: "About 68–79% of your maximum heart rate. With the Tanaka estimate (208 − 0.7 × age), that's roughly 122–142 bpm at age 40 and 118–137 bpm at age 50. It should feel conversational.",
      },
      {
        q: "Is Zone 2 the same as an easy run?",
        a: "Yes, for most runners. An easy or recovery run should sit in Zone 2, or just below it for recovery runs, at an effort where you can talk in full sentences.",
      },
      {
        q: "Why is my Zone 2 pace so slow?",
        a: "Easy pace is often a minute or more per kilometre slower than 5K pace, and heat and hills slow it further. Check that your zones use your real maximum heart rate: if your maximum is higher than the age estimate, your Zone 2 is higher too.",
      },
      {
        q: "How much running should be in Zone 2?",
        a: "Most of it. Many training approaches keep around 80% of weekly running easy and the rest for harder sessions like tempo runs and intervals.",
      },
    ],
    related: ["/blog/why-was-my-run-faster", "/blog/what-a-running-coach-should-say-mid-run", "/half-marathon-training-plan", "/garmin"],
  },
  {
    slug: "what-a-running-coach-should-say-mid-run",
    title: "Why “speed up” isn't coaching: what to hear mid-run",
    description:
      "Most running apps that talk to you play stock lines. What useful mid-run coaching sounds like, why it needs your live data, and how Ai Run Coach does it.",
    h1: "Why “speed up” isn't coaching",
    lead:
      "Useful mid-run coaching tells you what is happening on this run and what to do about it in the next few minutes: whether you're on pace for your goal, whether the effort fits the session, and what's coming up. A stock line like “speed up” can't do that, because it doesn't know why you slowed down.",
    published: "2026-12-17",
    author: DANIEL,
    tags: ["Coaching", "Ai Run Coach"],
    sections: [
      {
        heading: "The problem with stock cues",
        paragraphs: [
          "Plenty of running apps talk to you as you run. Most pick from a fixed set of lines, triggered when a number crosses a line: pace below target plays “speed up”, heart rate above a limit plays “slow down”.",
          "The trigger only sees one number. It doesn't know you're halfway up a steep hill, jogging the recovery between intervals, or two kilometres into a long run where slower is exactly right. A coach running beside you would never tell you to speed up on a 6% climb. A threshold does it every time.",
          "I built Ai Run Coach because I kept hearing those lines and ignoring them. I wanted a coach that knew what was actually happening on my run.",
        ],
      },
      {
        heading: "What a good coach actually says",
        paragraphs: ["Here's the kind of thing that helps, and what each line has to know:"],
        quotes: [
          "You're 12 seconds a kilometre behind goal pace, but this is the steepest part of the climb. Hold the effort and let the pace come back on the flat.",
          "Heart rate is 158, that's zone 4. This is an easy run: ease off until it settles.",
          "Third rep in 1:52, two seconds quicker than the last. Jog the recovery, don't chase it.",
          "You're on track for 25 minutes. 500 metres to go: this is where you can push.",
        ],
      },
      {
        heading: "Coaching needs context, all at once",
        paragraphs: [
          "Every one of those lines combines several things: your live pace and heart rate, the gradient under your feet, what kind of session it is, your target, and where you are in the run. Take one away and the advice goes wrong. The same slow kilometre is a problem in a race, fine on a hill, and exactly right in a recovery run.",
          "That's why the coaching can't be pre-written. There are too many combinations, and the useful thing to say depends on all of them.",
        ],
      },
      {
        heading: "How Ai Run Coach coaches you live",
        paragraphs: [
          "Ai Run Coach generates each piece of coaching with AI at the moment it's needed, from your live pace, heart rate, cadence, the gradient of the hill you're on (measured over the last 100 metres), your route and the session you're doing.",
          "With a [Garmin](/garmin), [Apple Watch](/apple-watch) or [Galaxy Watch](/galaxy-watch), it uses the watch's own data while you run, not after you sync. You hear how you're tracking against your goal during the run, while you can still do something about it.",
        ],
        bullets: [
          "**It knows the session.** An easy run that drifts to tempo pace is told to settle; a race finish gets pushed.",
          "**It respects the hills.** It talks about effort on a climb instead of pace.",
          "**It's on time or not at all.** A halfway check-in that would arrive late is skipped, so you never hear “halfway” at 60%.",
          "**It sounds like your coach.** You choose the voice, the accent and the personality, from calm to tough love.",
        ],
      },
      {
        heading: "After the run, and the next one",
        paragraphs: [
          "The same AI explains each run afterwards: what went well, what to work on, and why one run was faster than another. It builds your [training plan](/marathon-training-plan) from your own running and adapts it after every session, from [couch to 5K](/couch-to-5k) to marathon.",
          "Real-time coaching generated for your run and a plan that adapts to it, in one app, is what we set out to build. Try it on your next run: every new account gets a [30-day free trial](/pricing) with no card needed.",
        ],
      },
    ],
    faqs: [
      {
        q: "Do running apps give real-time coaching?",
        a: "Many speak during a run, but most play stock lines triggered by a single number, such as pace or heart rate. Ai Run Coach generates each piece of coaching with AI from your live pace, heart rate, cadence, the hill you're on, your route and the session you're doing.",
      },
      {
        q: "Does Ai Run Coach work without a watch?",
        a: "Yes. The phone's GPS gives pace, distance, route and hills. Heart-rate coaching needs a heart-rate source such as a Garmin, Apple Watch or Galaxy Watch.",
      },
      {
        q: "Can I change how the coach sounds?",
        a: "Yes. You choose the coach's voice, accent and personality, from calm and encouraging to tough love.",
      },
    ],
    related: ["/blog/zone-2-heart-rate-running", "/compare/runna", "/garmin", "/pricing"],
  },
];

/** Newest first. */
export const BLOG_POSTS: BlogPost[] = POSTS.map((p) => ({ ...p, path: `/blog/${p.slug}` })).sort((a, b) =>
  b.published.localeCompare(a.published),
);

export const BLOG_PATHS = BLOG_POSTS.map((p) => p.path);

export const BLOG_INDEX = {
  path: "/blog",
  title: "Running coaching blog — Ai Run Coach",
  description:
    "Practical running advice from the team behind Ai Run Coach: heart-rate zones, pacing, training plans and what good coaching sounds like, with data from real runs.",
};

export function postByPath(path: string): BlogPost | undefined {
  const clean = path.length > 1 ? path.replace(/\/+$/, "") : path;
  return BLOG_POSTS.find((p) => p.path === clean);
}

/** "17 December 2026" from an ISO date, without the time zone shifting it. */
export function formatPostDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  return `${d} ${months[m - 1]} ${y}`;
}

/** Rough reading time from all the post's text. */
export function readingMinutes(post: BlogPost): number {
  const text = [
    post.lead,
    ...post.sections.flatMap((s) => [s.heading, ...(s.paragraphs ?? []), ...(s.bullets ?? []), ...(s.quotes ?? [])]),
    ...(post.faqs ?? []).flatMap((f) => [f.q, f.a]),
  ].join(" ");
  return Math.max(1, Math.round(text.split(/\s+/).length / 220));
}
