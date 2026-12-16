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
    related: ["/blog/what-a-running-coach-should-say-mid-run", "/half-marathon-training-plan", "/garmin", "/apple-watch"],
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
