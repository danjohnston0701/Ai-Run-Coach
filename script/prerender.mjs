// Pre-renders the public pages to static HTML after `vite build`, so search and AI
// crawlers that don't run JavaScript see real content. Pages and metadata live in
// client/src/seo/pages.ts. Output:
//   dist/public/_pages/<name>.html  one per page (served by server/web-serving.ts)
//   dist/public/_pages/manifest.json  path → file
//   dist/public/sitemap.xml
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

const { SEO_PAGES, SITE_URL, renderBody, renderHead } = await import(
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
      `  <url>\n    <loc>${SITE_URL}${p.path}</loc>\n    <lastmod>${today}</lastmod>\n` +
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

rmSync(ssrDir, { recursive: true, force: true });
