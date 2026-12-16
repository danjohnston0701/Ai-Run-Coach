import { createRoot } from "react-dom/client";
import App, { PAGE_LOADERS } from "./App";
import { SEO_PAGES } from "./seo/pages";
import "./index.css";

const root = document.getElementById("root")!;

// A pre-rendered page (static HTML for crawlers, see seo/pages.ts): load its code
// first so React swaps in the same page without a blank frame.
const prerendered = root.dataset.prerendered;
const page = prerendered ? SEO_PAGES.find((p) => p.path === prerendered) : undefined;
const ready = page ? PAGE_LOADERS[page.page]().catch(() => undefined) : Promise.resolve();

ready.then(() => createRoot(root).render(<App />));
