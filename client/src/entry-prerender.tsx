/**
 * Build-time renderer for the public pages (see seo/pages.ts and script/prerender.mjs).
 * Runs in Node via Vite's SSR build: no browser APIs at module level or during render.
 */
import type { ComponentType } from "react";
import { renderToString } from "react-dom/server";
import { Router } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import Landing from "@/pages/marketing/Landing";
import PrivacyPolicy from "@/pages/PrivacyPolicy";
import TermsOfUse from "@/pages/TermsOfUse";
import Support, { FAQS } from "@/pages/Support";
import TopicPage from "@/pages/marketing/TopicPage";
import { LANDING_FAQS, topicByPath } from "@/seo/topics";
import BlogIndex from "@/pages/marketing/BlogIndex";
import BlogPostPage from "@/pages/marketing/BlogPost";
import { BLOG_POSTS, BLOG_INDEX, postByPath } from "@/seo/blog";
import { SEO_PAGES, SITE_URL, OG_IMAGE, KEYWORDS, structuredData, type PageKey, type SeoPage } from "@/seo/pages";

const COMPONENTS: Record<PageKey, ComponentType> = {
  landing: Landing,
  privacy: PrivacyPolicy,
  terms: TermsOfUse,
  support: Support,
  topic: TopicPage,
  blog: BlogIndex,
  blogPost: BlogPostPage,
};

export { SEO_PAGES, SITE_URL, BLOG_POSTS, BLOG_INDEX };

function esc(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** The page's body HTML. */
export function renderBody(page: SeoPage): string {
  const C = COMPONENTS[page.page];
  return renderToString(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <Router ssrPath={page.path}>
          <C />
        </Router>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

/** Tags for <head>: title, description, canonical, Open Graph, Twitter, JSON-LD. */
export function renderHead(page: SeoPage): string {
  const url = SITE_URL + (page.canonical ?? page.path);
  const post = page.page === "blogPost" ? postByPath(page.path) : undefined;
  const faqs =
    page.page === "support" ? FAQS : page.page === "landing" ? LANDING_FAQS : page.page === "blogPost" ? post?.faqs : topicByPath(page.path)?.faqs;
  const isBlog = page.page === "blog" || page.page === "blogPost";
  const jsonLd = JSON.stringify(structuredData(page, faqs)).replace(/</g, "\\u003c");
  return [
    `<title>${esc(page.title)}</title>`,
    `<meta name="description" content="${esc(page.description)}" />`,
    ...(page.page === "landing" ? [`<meta name="keywords" content="${esc(KEYWORDS.join(", "))}" />`] : []),
    `<link rel="canonical" href="${url}" />`,
    `<meta property="og:site_name" content="Ai Run Coach" />`,
    `<meta property="og:type" content="${post ? "article" : "website"}" />`,
    ...(post
      ? [
          `<meta property="article:published_time" content="${post.published}" />`,
          `<meta property="article:modified_time" content="${post.updated ?? post.published}" />`,
          `<meta name="author" content="${esc(post.author.name)}" />`,
        ]
      : []),
    ...(isBlog ? [`<link rel="alternate" type="application/rss+xml" title="The Ai Run Coach blog" href="${SITE_URL}/rss.xml" />`] : []),
    `<meta property="og:url" content="${url}" />`,
    `<meta property="og:title" content="${esc(page.title)}" />`,
    `<meta property="og:description" content="${esc(page.description)}" />`,
    `<meta property="og:image" content="${OG_IMAGE}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${esc(page.title)}" />`,
    `<meta name="twitter:description" content="${esc(page.description)}" />`,
    `<meta name="twitter:image" content="${OG_IMAGE}" />`,
    `<script type="application/ld+json">${jsonLd}</script>`,
  ].join("\n    ");
}
