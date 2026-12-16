// Pre-renders the public pages to static HTML after `vite build`, so search and AI
// crawlers that don't run JavaScript see real content. Pages and metadata live in
// client/src/seo/pages.ts. Output:
//   dist/public/_pages/<name>.html  one per page (served by server/web-serving.ts)
//   dist/public/_pages/manifest.json  path → file
//   dist/public/sitemap.xml
//   dist/public/rss.xml  the blog feed (client/src/seo/blog.ts)
import { build } from "vite";
import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = resolve(import.meta.dirname, "..");
const publicDir = resolve(root, "dist/public");
const ssrDir = resolve(root, "dist/ssr");
const pagesDir = resolve(publicDir, "_pages");

await build({
  configFile: resolve(root, "vite.config.ts"),
  logLevel: "warn",
  build: {
    ssr: resolve(root, "client/src/entry-prerender.tsx"),
    outDir: ssrDir,
    emptyOutDir: true,
    rollupOptions: { output: { entryFileNames: "entry-prerender.mjs" } },
  },
});

const { SEO_PAGES, SITE_URL, BLOG_POSTS, BLOG_INDEX, renderBody, renderHead } = await import(
  pathToFileURL(resolve(ssrDir, "entry-prerender.mjs")).href
);

const template = readFileSync(resolve(publicDir, "index.html"), "utf8");
const seoBlock = /<!--seo-->[\s\S]*?<!--\/seo-->/;
const rootDiv = '<div id="root"></div>';
if (!seoBlock.test(template) || !template.includes(rootDiv)) {
  throw new Error("prerender: dist/public/index.html is missing the <!--seo--> block or the empty root div");
}

rmSync(pagesDir, { recursive: true, force: true });
mkdirSync(pagesDir, { recursive: true });

const manifest = {};
for (const page of SEO_PAGES) {
  const body = renderBody(page);
  if (body.length < 500) throw new Error(`prerender: ${page.path} rendered almost nothing`);
  const html = template
    .replace(seoBlock, renderHead(page))
    .replace(rootDiv, `<div id="root" data-prerendered="${page.path}">${body}</div>`);
  const file = (page.path === "/" ? "index" : page.path.slice(1).replace(/\//g, "_")) + ".html";
  writeFileSync(resolve(pagesDir, file), html);
  manifest[page.path] = file;
  console.log(`[prerender] ${page.path} → _pages/${file} (${Math.round(html.length / 1024)} KB)`);
}
writeFileSync(resolve(pagesDir, "manifest.json"), JSON.stringify(manifest, null, 2));

const today = new Date().toISOString().slice(0, 10);
const urls = SEO_PAGES.filter((p) => p.sitemap !== false)
  .map(
    (p) =>
      `  <url>\n    <loc>${SITE_URL}${p.path}</loc>\n    <lastmod>${p.lastmod ?? today}</lastmod>\n` +
      (p.changefreq ? `    <changefreq>${p.changefreq}</changefreq>\n` : "") +
      (p.priority != null ? `    <priority>${p.priority}</priority>\n` : "") +
      `  </url>`,
  )
  .join("\n");
writeFileSync(
  resolve(publicDir, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
);
console.log("[prerender] sitemap.xml written");

const xml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const rfc822 = (iso) => new Date(`${iso}T00:00:00Z`).toUTCString();
const items = BLOG_POSTS.map(
  (p) =>
    `    <item>\n      <title>${xml(p.h1)}</title>\n      <link>${SITE_URL}${p.path}</link>\n      <guid isPermaLink="true">${SITE_URL}${p.path}</guid>\n` +
    `      <pubDate>${rfc822(p.published)}</pubDate>\n      <dc:creator>${xml(p.author.name)}</dc:creator>\n` +
    p.tags.map((t) => `      <category>${xml(t)}</category>\n`).join("") +
    `      <description>${xml(p.description)}</description>\n    </item>`,
).join("\n");
writeFileSync(
  resolve(publicDir, "rss.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">\n  <channel>\n` +
    `    <title>The Ai Run Coach blog</title>\n    <link>${SITE_URL}${BLOG_INDEX.path}</link>\n    <description>${xml(BLOG_INDEX.description)}</description>\n` +
    `    <language>en</language>\n    <atom:link href="${SITE_URL}/rss.xml" rel="self" type="application/rss+xml" />\n` +
    (BLOG_POSTS.length ? `    <lastBuildDate>${rfc822(BLOG_POSTS[0].updated ?? BLOG_POSTS[0].published)}</lastBuildDate>\n` : "") +
    `${items}\n  </channel>\n</rss>\n`,
);
console.log("[prerender] rss.xml written");

rmSync(ssrDir, { recursive: true, force: true });
