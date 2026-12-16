import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import express from "express";
import { configureWebServing, isSpaRoute } from "./web-serving";
import { TOPIC_PATHS } from "../client/src/seo/topics";
import { BLOG_PATHS } from "../client/src/seo/blog";

const html = '<html><div id="root">Ai Run Coach web app</div></html>';
const prerenderedSupport = '<html><div id="root" data-prerendered="/support">Support FAQ</div></html>';
let root: string;
let server: Server;
let base: string;

before(async () => {
  root = mkdtempSync(join(tmpdir(), "airuncoach-web-serving-"));
  for (const dir of ["dist/public/assets", "static-build/ios", "attached_assets/generated_images", "assets"]) {
    mkdirSync(join(root, dir), { recursive: true });
  }
  writeFileSync(join(root, "dist/public/index.html"), html);
  writeFileSync(join(root, "dist/public/assets/app.js"), "window.webApp = true;");
  // Leftover files must never bring the retired testing app back.
  writeFileSync(join(root, "dist/index.html"), "Download Expo Go");
  writeFileSync(join(root, "static-build/index.html"), "Download Expo Go");
  writeFileSync(join(root, "static-build/ios/manifest.json"), '{"retiredExpoManifest":true}');
  writeFileSync(join(root, "assets/guide.txt"), "native app guide");
  writeFileSync(join(root, "attached_assets/generated_images/logo.txt"), "logo");
  mkdirSync(join(root, "dist/public/_pages"), { recursive: true });
  writeFileSync(join(root, "dist/public/_pages/support.html"), prerenderedSupport);
  writeFileSync(join(root, "dist/public/_pages/manifest.json"), JSON.stringify({ "/support": "support.html" }));
  writeFileSync(join(root, "dist/public/robots.txt"), "User-agent: *");

  const app = express();
  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
  configureWebServing(app, root);
  server = await new Promise<Server>((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  const address = server.address();
  assert(address && typeof address !== "string");
  base = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
  if (root) rmSync(root, { recursive: true, force: true });
});

const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15";
const clients = {
  Safari: `${iphone} Version/18.0 Mobile/15E148 Safari/604.1`,
  Chrome: `${iphone} CriOS/130.0 Mobile/15E148 Safari/604.1`,
  Firefox: `${iphone} FxiOS/132.0 Mobile/15E148 Safari/605.1.15`,
  Edge: `${iphone} EdgiOS/130.0 Mobile/15E148 Safari/605.1.15`,
  "email webview": `${iphone} Mobile/15E148`,
  "native user agent": "okhttp/4.12.0",
};

for (const [name, ua] of Object.entries(clients)) {
  for (const path of ["/", "/reset-password?token=fake-test-token", "/forgot-password"]) {
    test(`${name}: ${path.split("?")[0]} always serves the website`, async () => {
      const response = await fetch(base + path, { headers: { "user-agent": ua } });
      assert.equal(response.status, 200);
      assert.equal(await response.text(), html);
      assert.match(response.headers.get("cache-control")!, /no-store/);
    });
  }
}

test("Expo headers no longer select a manifest or testing app", async () => {
  for (const platform of ["ios", "android"]) {
    const response = await fetch(base + "/", { headers: { "expo-platform": platform, accept: "application/json" } });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), html);
    assert.equal(response.headers.get("expo-protocol-version"), null);
  }
});

test("retired manifest endpoint reports Gone", async () => {
  const response = await fetch(base + "/manifest", { headers: { "expo-platform": "ios" } });
  assert.equal(response.status, 410);
  assert.match(response.headers.get("content-type")!, /application\/json/);
});

test("leftover testing files are not exposed", async () => {
  const response = await fetch(base + "/ios/manifest.json");
  assert.equal(response.status, 404);
  assert.equal(await response.text(), html);
});

test("pre-rendered public pages are served as indexable HTML", async () => {
  for (const path of ["/support", "/support/"]) {
    const response = await fetch(base + path, { headers: { "user-agent": "GPTBot/1.0" } });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), prerenderedSupport);
    assert.equal(response.headers.get("x-robots-tag"), null);
  }
  assert.equal((await fetch(base + "/_pages/support.html")).status, 404);
  assert.equal((await fetch(base + "/_pages/manifest.json")).status, 404);
});

test("app routes get the app shell, marked noindex", async () => {
  for (const path of ["/dashboard", "/runs/abc", "/coach/t1/players/u1", "/join/CODE"]) {
    const response = await fetch(base + path);
    assert.equal(response.status, 200, path);
    assert.equal(await response.text(), html);
    assert.equal(response.headers.get("x-robots-tag"), "noindex");
  }
});

test("unknown pages are real 404s that still load the app's not-found page", async () => {
  for (const path of ["/plans-and-prices", "/robots.php", "/runs/a/b"]) {
    const response = await fetch(base + path);
    assert.equal(response.status, 404, path);
    assert.equal(await response.text(), html);
    assert.equal(response.headers.get("x-robots-tag"), "noindex");
  }
});

test("every topic page in client/src/seo/topics.ts is a web route", () => {
  for (const p of TOPIC_PATHS) assert.ok(isSpaRoute(p), `${p} missing from SPA_ROUTES`);
});

test("the blog and every post are web routes, unknown posts are not", () => {
  assert.ok(isSpaRoute("/blog"));
  assert.ok(BLOG_PATHS.length > 0);
  for (const p of BLOG_PATHS) assert.ok(isSpaRoute(p), `${p} is not a web route`);
  assert.equal(isSpaRoute("/blog/no-such-post"), false);
});

test("robots.txt is served as text, not the app", async () => {
  const response = await fetch(base + "/robots.txt");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type")!, /text\/plain/);
  assert.equal(await response.text(), "User-agent: *");
});

test("registered APIs still work and unknown APIs remain JSON 404s", async () => {
  assert.deepEqual(await (await fetch(base + "/api/health")).json(), { status: "ok" });
  for (const method of ["GET", "POST"]) {
    const response = await fetch(base + "/api/not-a-real-route", { method });
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: "Not found" });
  }
});

test("website assets, shared assets and logos remain available", async () => {
  for (const [path, expected] of [
    ["/assets/app.js", "window.webApp = true;"],
    ["/assets/guide.txt", "native app guide"],
    ["/logos/logo.txt", "logo"],
  ]) {
    const response = await fetch(base + path);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), expected);
  }
  assert.equal((await fetch(base + "/assets/missing.js")).status, 404);
});

test("missing web build is an explicit 503, never an Expo fallback", async () => {
  const index = join(root, "dist/public/index.html");
  unlinkSync(index);
  try {
    const response = await fetch(base + "/reset-password");
    assert.equal(response.status, 503);
    assert.match(await response.text(), /website build is unavailable/);
  } finally {
    writeFileSync(index, html);
  }
});
