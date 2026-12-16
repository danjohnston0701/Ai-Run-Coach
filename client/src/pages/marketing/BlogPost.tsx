import { Fragment, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { ArrowRight, Check, ChevronRight, Quote } from "lucide-react";
import { Footer, Nav, StoreButtons } from "@/pages/marketing/Landing";
import { BLOG_POSTS, formatPostDate, postByPath, readingMinutes } from "@/seo/blog";
import { TOPICS } from "@/seo/topics";
import NotFound from "@/pages/not-found";

/** Inline markup from seo/blog.ts: [text](/path) links and **bold**. */
export function RichText({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  const re = /\[([^\]]+)\]\(([^)]+)\)|\*\*([^*]+)\*\*/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    if (m[1]) {
      const href = m[2];
      parts.push(
        href.startsWith("/") ? (
          <Link key={m.index} href={href} className="font-medium text-brand underline-offset-4 hover:underline">
            {m[1]}
          </Link>
        ) : (
          <a key={m.index} href={href} rel="noopener" className="font-medium text-brand underline-offset-4 hover:underline">
            {m[1]}
          </a>
        ),
      );
    } else {
      parts.push(
        <strong key={m.index} className="font-semibold text-ink">
          {m[3]}
        </strong>,
      );
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts.map((p, i) => (typeof p === "string" ? <Fragment key={`t${i}`}>{p}</Fragment> : p))}</>;
}

function relatedLink(path: string) {
  const post = BLOG_POSTS.find((p) => p.path === path);
  if (post) return { path, name: post.h1, kind: "Blog" };
  const topic = TOPICS.find((t) => t.path === path);
  return topic ? { path, name: topic.name, kind: topic.group } : null;
}

/**
 * One blog post from seo/blog.ts. Pre-rendered for crawlers, so no browser APIs
 * during render.
 */
export default function BlogPostPage() {
  const [location] = useLocation();
  const post = postByPath(location);
  if (!post) return <NotFound />;
  const related = post.related.map(relatedLink).filter((r): r is NonNullable<ReturnType<typeof relatedLink>> => !!r);

  return (
    <div className="min-h-screen overflow-x-hidden bg-root text-ink">
      <Nav />
      <main className="mx-auto w-full max-w-3xl px-4 pb-20 pt-28 sm:px-6 sm:pt-32">
        <nav aria-label="Breadcrumb" className="mb-6 flex items-center gap-1 text-xs text-ink-3">
          <Link href="/" className="hover:text-ink">
            Ai Run Coach
          </Link>
          <ChevronRight className="h-3 w-3" />
          <Link href="/blog" className="hover:text-ink">
            Blog
          </Link>
        </nav>

        <article>
          <header>
            <div className="mb-4 flex flex-wrap gap-2">
              {post.tags.map((t) => (
                <span key={t} className="rounded-full border border-brand/30 bg-brand/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.14em] text-brand">
                  {t}
                </span>
              ))}
            </div>
            <h1 className="text-4xl font-extrabold leading-[1.05] tracking-[-0.03em] sm:text-5xl">{post.h1}</h1>
            <p className="mt-5 text-sm text-ink-3">
              By <span className="text-ink-2">{post.author.name}</span>, {post.author.role.charAt(0).toLowerCase() + post.author.role.slice(1)} ·{" "}
              <time dateTime={post.published}>{formatPostDate(post.published)}</time>
              {post.updated && (
                <>
                  {" "}
                  · Updated <time dateTime={post.updated}>{formatPostDate(post.updated)}</time>
                </>
              )}{" "}
              · {readingMinutes(post)} min read
            </p>
            <p className="mt-6 text-lg leading-relaxed text-ink-2 sm:text-xl">
              <RichText text={post.lead} />
            </p>
          </header>

          {post.sections.map((s) => (
            <section key={s.heading} className="mt-12">
              <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">{s.heading}</h2>
              {s.paragraphs?.map((p, i) => (
                <p key={i} className="mt-4 leading-relaxed text-ink-2">
                  <RichText text={p} />
                </p>
              ))}
              {s.quotes && (
                <div className="mt-5 space-y-3">
                  {s.quotes.map((q) => (
                    <blockquote key={q} className="panel flex gap-3 p-4 leading-relaxed text-ink">
                      <Quote className="mt-1 h-4 w-4 shrink-0 text-brand" aria-hidden />
                      <span>{q}</span>
                    </blockquote>
                  ))}
                </div>
              )}
              {s.bullets && (
                <ul className="mt-5 space-y-3">
                  {s.bullets.map((b) => (
                    <li key={b} className="flex items-start gap-3 leading-relaxed text-ink-2">
                      <Check className="mt-1 h-4 w-4 shrink-0 text-brand-green" />
                      <span>
                        <RichText text={b} />
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {s.table && (
                <div className="mt-5 overflow-x-auto rounded-2xl border border-line">
                  <table className="w-full min-w-[420px] text-left text-sm">
                    {s.table.caption && <caption className="sr-only">{s.table.caption}</caption>}
                    <thead className="bg-surface-2 text-ink">
                      <tr>
                        {s.table.columns.map((c) => (
                          <th key={c} scope="col" className="px-4 py-3 font-semibold">
                            {c}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {s.table.rows.map((r) => (
                        <tr key={r[0]} className="border-t border-line">
                          {r.map((cell, i) =>
                            i === 0 ? (
                              <th key={i} scope="row" className="num px-4 py-3 font-medium text-ink">
                                {cell}
                              </th>
                            ) : (
                              <td key={i} className="num px-4 py-3 text-ink-2">
                                {cell}
                              </td>
                            ),
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          ))}

          {post.faqs && post.faqs.length > 0 && (
            <section className="mt-12">
              <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">Questions</h2>
              <div className="mt-5 divide-y divide-line rounded-2xl border border-line">
                {post.faqs.map((f) => (
                  <div key={f.q} className="p-5">
                    <h3 className="font-semibold text-ink">{f.q}</h3>
                    <p className="mt-2 leading-relaxed text-ink-2">{f.a}</p>
                  </div>
                ))}
              </div>
            </section>
          )}
        </article>

        <section className="panel mt-14 p-6 sm:p-8">
          <h2 className="text-xl font-bold sm:text-2xl">Hear it on your next run</h2>
          <p className="mt-2 leading-relaxed text-ink-2">
            Ai Run Coach coaches you live, from your pace, heart rate and the hill you're on, and adapts your plan after every run.
          </p>
          <StoreButtons className="mt-5" />
          <p className="mt-4 flex items-center gap-1.5 text-sm text-ink-3">
            <Check className="h-4 w-4 text-brand-green" /> 30-day free trial, no card needed
          </p>
        </section>

        {related.length > 0 && (
          <section className="mt-14">
            <h2 className="text-lg font-bold">Related</h2>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {related.map((r) => (
                <Link key={r.path} href={r.path} className="panel group flex items-center justify-between gap-3 p-4 hover:border-brand/40">
                  <span>
                    <span className="block text-xs uppercase tracking-wide text-ink-3">{r.kind}</span>
                    <span className="font-medium">{r.name}</span>
                  </span>
                  <ArrowRight className="h-4 w-4 shrink-0 text-brand transition-transform group-hover:translate-x-0.5" />
                </Link>
              ))}
            </div>
          </section>
        )}
      </main>
      <Footer />
    </div>
  );
}
