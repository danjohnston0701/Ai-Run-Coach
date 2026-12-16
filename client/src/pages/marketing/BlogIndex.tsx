import { Link } from "wouter";
import { ArrowRight, ChevronRight } from "lucide-react";
import { Footer, Nav } from "@/pages/marketing/Landing";
import { BLOG_POSTS, formatPostDate, readingMinutes } from "@/seo/blog";

/** The blog's list of posts, newest first. Pre-rendered for crawlers. */
export default function BlogIndex() {
  return (
    <div className="min-h-screen overflow-x-hidden bg-root text-ink">
      <Nav />
      <main className="mx-auto w-full max-w-3xl px-4 pb-20 pt-28 sm:px-6 sm:pt-32">
        <nav aria-label="Breadcrumb" className="mb-6 flex items-center gap-1 text-xs text-ink-3">
          <Link href="/" className="hover:text-ink">
            Ai Run Coach
          </Link>
          <ChevronRight className="h-3 w-3" />
          <span className="text-ink-2">Blog</span>
        </nav>
        <h1 className="text-4xl font-extrabold leading-[1.05] tracking-[-0.03em] sm:text-5xl">The Ai Run Coach blog</h1>
        <p className="mt-6 text-lg leading-relaxed text-ink-2 sm:text-xl">
          Practical running advice on heart rate, pacing, training plans and what good coaching sounds like, with data from real runs.
        </p>

        <div className="mt-12 space-y-4">
          {BLOG_POSTS.map((p) => (
            <Link key={p.path} href={p.path} className="panel group block p-6 hover:border-brand/40">
              <p className="text-xs text-ink-3">
                <time dateTime={p.published}>{formatPostDate(p.published)}</time> · {readingMinutes(p)} min read · {p.tags.join(", ")}
              </p>
              <h2 className="mt-2 text-xl font-bold tracking-tight sm:text-2xl">{p.h1}</h2>
              <p className="mt-2 leading-relaxed text-ink-2">{p.description}</p>
              <span className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-brand">
                Read <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
              </span>
            </Link>
          ))}
        </div>
      </main>
      <Footer />
    </div>
  );
}
