import express from "express";
import type { Application } from "express";
import * as fs from "node:fs";
import * as path from "node:path";
import { BLOG_PATHS } from "../client/src/seo/blog";

// Routes the web app (client/src/App.tsx) handles. Anything else gets the app's
// own 404 page with a real 404 status, so search engines don't index made-up URLs.
// A route missing here still works in the browser (the app is served either way);
// it only gets the wrong status code, so keep this in step with App.tsx.
const SPA_ROUTES: RegExp[] = [
  /^\/(login|forgot-password|reset-password|privacy|terms|support|features)$/,
  // Topic pages (client/src/seo/topics.ts; a test checks this list covers them).
  /^\/(pricing|garmin|apple-watch|galaxy-watch|couch-to-5k|10k-training-plan|half-marathon-training-plan|marathon-training-plan|walking)$/,
  /^\/compare\/(runna|strava|nike-run-club)$/,
  /^\/blog$/,
  /^\/observe\/[^/]+$/,
  /^\/run-video\/[^/]+$/,
  /^\/admin(\/(ai-config|costs|dev-updates|push))?$/,
  /^\/join\/[^/]+$/,
  /^\/import\/strava$/,
  /^\/teams$/,
  /^\/coach(\/[^/]+\/(players|runs)\/[^/]+)?$/,
  /^\/(dashboard|runs|training|goals|my-data|group-runs|friends|routes|notifications|settings)$/,
  /^\/(runs|training|group-runs)\/[^/]+$/,
  /^\/training\/new$/,
  // Legacy redirects handled in the app.
  /^\/(history|profile|setup|events|route-preview|run)$/,
  /^\/(history|event|friend)\/[^/]+$/,
  /^\/notifications\/manage$/,
];

export function isSpaRoute(p: string) {
  const clean = p.length > 1 ? p.replace(/\/+$/, "") : p;
  return clean === "/" || BLOG_PATHS.includes(clean) || SPA_ROUTES.some((r) => r.test(clean));
}

// One web server path for every device and environment. There is no Expo
// manifest, development proxy, or testing-page fallback.
export function configureWebServing(app: Application, root = process.cwd()) {
  const webDistPath = path.resolve(root, "dist", "public");
  const webIndexPath = path.join(webDistPath, "index.html");
  const pagesDir = path.join(webDistPath, "_pages");

  // Pre-rendered public pages (script/prerender.mjs): path → static HTML file.
  // Read per request while missing, so a build finishing after startup is picked up.
  let prerendered: Record<string, string> | null = null;
  const prerenderedFile = (p: string): string | null => {
    if (!prerendered) {
      try {
        prerendered = JSON.parse(fs.readFileSync(path.join(pagesDir, "manifest.json"), "utf8"));
      } catch {
        return null;
      }
    }
    const file = prerendered![p.length > 1 ? p.replace(/\/+$/, "") : p];
    return file ? path.join(pagesDir, file) : null;
  };

  app.get("/manifest", (_req, res) => {
    res.status(410).json({ error: "Mobile testing manifests are no longer available" });
  });

  // Keep unknown API requests separate from the web app, including all methods.
  // Actual API handlers have already been registered before this middleware.
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Not found" });
  });

  // The pre-rendered pages are only reachable through their real URLs.
  app.use("/_pages", (_req, res) => {
    res.status(404).send("Not found");
  });

  app.use("/assets", express.static(path.resolve(root, "assets")));
  app.use("/logos", express.static(path.resolve(root, "attached_assets/generated_images")));
  app.use(express.static(webDistPath, { index: false }));

  app.get("*", (req, res) => {
    // Missing assets should not receive HTML disguised as a JS/image response.
    if (req.path.startsWith("/assets/") || req.path.startsWith("/logos/")) {
      return res.status(404).send("Not found");
    }
    if (!fs.existsSync(webIndexPath)) {
      res.setHeader("Cache-Control", "no-store");
      return res.status(503).type("text").send("The website build is unavailable. Please try again later.");
    }
    res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");

    const page = prerenderedFile(req.path);
    if (page && fs.existsSync(page)) return res.sendFile(page);

    // Only the pre-rendered pages are meant for search results.
    res.setHeader("X-Robots-Tag", "noindex");
    if (!isSpaRoute(req.path)) res.status(404);
    return res.sendFile(webIndexPath);
  });
}
