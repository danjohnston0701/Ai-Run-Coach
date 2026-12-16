/**
 * Search/answer-engine metadata for the public pages.
 *
 * `script/prerender.mjs` renders each page here to static HTML at build time
 * (dist/public/_pages/), with this title, description, canonical URL and JSON-LD,
 * and writes sitemap.xml. The server (`server/web-serving.ts`) serves that HTML
 * to everyone, so crawlers that don't run JavaScript (GPTBot, ClaudeBot,
 * PerplexityBot…) see the real page. Every other route gets the plain SPA shell
 * with `X-Robots-Tag: noindex`.
 *
 * Adding a public page: add it here and to `PAGE_LOADERS` in App.tsx. Device, goal,
 * pricing and comparison pages are data in seo/topics.ts and need nothing else
 * here; they still need their path in SPA_ROUTES (server/web-serving.ts). Blog posts
 * are data in seo/blog.ts and need nothing else anywhere.
 */
import { APP_STORE_URL, GARMIN_STORE_URL, PLAY_STORE_URL } from "@/components/brand/Logo";
import { PRICES_USD, TOPICS, topicByPath } from "@/seo/topics";
import { BLOG_INDEX, BLOG_POSTS, postByPath } from "@/seo/blog";

export const SITE_URL = "https://airuncoach.live";
export const SITE_NAME = "Ai Run Coach";
export const OG_IMAGE = `${SITE_URL}/opengraph.png`;

/**
 * Other ways people write the name. Metadata only (JSON-LD alternateName, keywords,
 * llms.txt) so searches for these spellings still find us; everything people
 * read on the page says "Ai Run Coach".
 */
export const ALTERNATE_NAMES = ["AI Run Coach", "AiRunCoach", "AIRunCoach", "Run Coach AI", "AI Running Coach", "airuncoach.live"];
export const KEYWORDS = [
  ...ALTERNATE_NAMES,
  "AI running coach",
  "AI running coach app",
  "running app",
  "running coach app",
  "AI personal trainer for running",
  "voice coaching running app",
  "adaptive running training plan",
  "5K training plan",
  "half marathon training plan",
  "marathon training plan",
  "Garmin running app",
  "Apple Watch running app",
  "Galaxy Watch running app",
];

export type PageKey = "landing" | "privacy" | "terms" | "support" | "topic" | "blog" | "blogPost";

export interface SeoPage {
  path: string;
  page: PageKey;
  title: string;
  description: string;
  /** Canonical path when this URL duplicates another page. */
  canonical?: string;
  /** Left out of sitemap.xml (duplicates). */
  sitemap?: boolean;
  changefreq?: "weekly" | "monthly" | "yearly";
  /** sitemap.xml lastmod (ISO date); the build date when missing. */
  lastmod?: string;
  priority?: number;
}

const LANDING_TITLE = "Ai Run Coach — AI running coach app with live voice coaching";
const LANDING_DESCRIPTION =
  "Ai Run Coach is an AI running coach app that talks you through every run in real time — pace, heart rate, hills and cadence — then builds adaptive training plans from 5K to marathon. iPhone, Android, Apple Watch, Garmin and Galaxy Watch. 30 days free.";

export const SEO_PAGES: SeoPage[] = [
  { path: "/", page: "landing", title: LANDING_TITLE, description: LANDING_DESCRIPTION, changefreq: "weekly", priority: 1 },
  { path: "/features", page: "landing", title: LANDING_TITLE, description: LANDING_DESCRIPTION, canonical: "/", sitemap: false },
  {
    path: "/support",
    page: "support",
    title: "Support & FAQ — Ai Run Coach",
    description: "Answers to common Ai Run Coach questions — GPS, Garmin sync, voice coaching, subscriptions and your account — and a form to contact the team.",
    changefreq: "monthly",
    priority: 0.6,
  },
  {
    path: "/privacy",
    page: "privacy",
    title: "Privacy Policy — Ai Run Coach",
    description: "How Ai Run Coach collects, uses and protects your running, health and account data.",
    changefreq: "yearly",
    priority: 0.3,
  },
  {
    path: "/terms",
    page: "terms",
    title: "Terms of Use — Ai Run Coach",
    description: "The terms and conditions for using the Ai Run Coach apps and website.",
    changefreq: "yearly",
    priority: 0.3,
  },
  ...TOPICS.map(
    (t): SeoPage => ({
      path: t.path,
      page: "topic",
      title: t.title,
      description: t.description,
      changefreq: "monthly",
      priority: t.group === "Compare" ? 0.7 : 0.8,
    }),
  ),
  {
    path: BLOG_INDEX.path,
    page: "blog",
    title: BLOG_INDEX.title,
    description: BLOG_INDEX.description,
    changefreq: "weekly",
    priority: 0.6,
    lastmod: BLOG_POSTS.map((p) => p.updated ?? p.published).sort().at(-1),
  },
  ...BLOG_POSTS.map(
    (p): SeoPage => ({
      path: p.path,
      page: "blogPost",
      title: `${p.title} | Ai Run Coach`,
      description: p.description,
      changefreq: "monthly",
      priority: 0.6,
      lastmod: p.updated ?? p.published,
    }),
  ),
];

const organization = {
  "@type": "Organization",
  "@id": `${SITE_URL}/#organization`,
  name: SITE_NAME,
  alternateName: ALTERNATE_NAMES,
  url: SITE_URL,
  logo: `${SITE_URL}/logo-runner-300x300.png`,
  email: "support@airuncoach.live",
  sameAs: [APP_STORE_URL, PLAY_STORE_URL, GARMIN_STORE_URL],
};

const website = {
  "@type": "WebSite",
  "@id": `${SITE_URL}/#website`,
  url: SITE_URL,
  name: SITE_NAME,
  alternateName: ALTERNATE_NAMES,
  publisher: { "@id": `${SITE_URL}/#organization` },
};

const app = {
  "@type": "MobileApplication",
  "@id": `${SITE_URL}/#app`,
  name: SITE_NAME,
  alternateName: ALTERNATE_NAMES,
  url: SITE_URL,
  description: LANDING_DESCRIPTION,
  applicationCategory: "HealthApplication",
  applicationSubCategory: "Running coach",
  operatingSystem: "iOS, Android, watchOS, Wear OS, Garmin Connect IQ",
  image: OG_IMAGE,
  installUrl: [APP_STORE_URL, PLAY_STORE_URL, GARMIN_STORE_URL],
  downloadUrl: [APP_STORE_URL, PLAY_STORE_URL],
  publisher: { "@id": `${SITE_URL}/#organization` },
  featureList: [
    "Real-time AI voice coaching during runs and walks",
    "Pace, heart-rate zone, hill, cadence and target-time guidance",
    "Turn-by-turn route navigation and route generation",
    "Adaptive AI training plans from 5K to marathon",
    "Post-run AI analysis, splits, personal bests and race predictions",
    "Apple Watch, Garmin and Galaxy Watch apps",
    "Group runs and live run sharing",
  ],
  // Free download with a 30-day trial, then subscriptions (US prices; other countries are priced by the stores).
  offers: [
    { "@type": "Offer", name: "Free trial", price: "0", priceCurrency: "USD", description: "Free download with a 30-day free trial, no card needed." },
    ...(
      [
        ["Lite", PRICES_USD.lite],
        ["Lite without AI training plans", PRICES_USD.liteNoPlans],
        ["Standard", PRICES_USD.standard],
        ["Standard without AI training plans", PRICES_USD.standardNoPlans],
      ] as const
    ).flatMap(([name, p]) => [
      { "@type": "Offer", name: `${name} (monthly)`, price: p.monthly, priceCurrency: "USD", url: `${SITE_URL}/pricing` },
      { "@type": "Offer", name: `${name} (yearly)`, price: p.annual, priceCurrency: "USD", url: `${SITE_URL}/pricing` },
    ]),
  ],
};

/** JSON-LD graph for a page. FAQ entries become an FAQPage where given. */
export function structuredData(page: SeoPage, faqs?: { q: string; a: string }[]) {
  const url = SITE_URL + (page.canonical ?? page.path);
  const graph: Record<string, unknown>[] = [organization, website];
  if (page.page === "landing") graph.push(app);
  graph.push({
    "@type": "WebPage",
    "@id": `${url}#webpage`,
    url,
    name: page.title,
    description: page.description,
    isPartOf: { "@id": `${SITE_URL}/#website` },
    ...(page.page === "landing" || page.page === "topic" ? { about: { "@id": `${SITE_URL}/#app` } } : {}),
  });
  const topic = page.page === "topic" ? topicByPath(page.path) : undefined;
  if (topic) {
    graph.push(app);
    graph.push({
      "@type": "BreadcrumbList",
      "@id": `${url}#breadcrumb`,
      itemListElement: [
        { "@type": "ListItem", position: 1, name: SITE_NAME, item: `${SITE_URL}/` },
        { "@type": "ListItem", position: 2, name: topic.name, item: url },
      ],
    });
  }
  if (page.page === "blog") {
    graph.push({
      "@type": "Blog",
      "@id": `${url}#blog`,
      url,
      name: "The Ai Run Coach blog",
      publisher: { "@id": `${SITE_URL}/#organization` },
      blogPost: BLOG_POSTS.map((p) => ({ "@type": "BlogPosting", headline: p.h1, url: SITE_URL + p.path, datePublished: p.published })),
    });
  }
  const post = page.page === "blogPost" ? postByPath(page.path) : undefined;
  if (post) {
    graph.push({
      "@type": "BlogPosting",
      "@id": `${url}#article`,
      headline: post.h1,
      description: post.description,
      url,
      mainEntityOfPage: { "@id": `${url}#webpage` },
      datePublished: post.published,
      dateModified: post.updated ?? post.published,
      author: { "@type": "Person", name: post.author.name, jobTitle: post.author.role, worksFor: { "@id": `${SITE_URL}/#organization` } },
      publisher: { "@id": `${SITE_URL}/#organization` },
      image: OG_IMAGE,
      keywords: post.tags.join(", "),
      about: { "@id": `${SITE_URL}/#app` },
    });
    graph.push({
      "@type": "BreadcrumbList",
      "@id": `${url}#breadcrumb`,
      itemListElement: [
        { "@type": "ListItem", position: 1, name: SITE_NAME, item: `${SITE_URL}/` },
        { "@type": "ListItem", position: 2, name: "Blog", item: `${SITE_URL}/blog` },
        { "@type": "ListItem", position: 3, name: post.h1, item: url },
      ],
    });
    graph.push(app);
  }
  if (faqs?.length) {
    graph.push({
      "@type": "FAQPage",
      "@id": `${url}#faq`,
      mainEntity: faqs.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
    });
  }
  return { "@context": "https://schema.org", "@graph": graph };
}
