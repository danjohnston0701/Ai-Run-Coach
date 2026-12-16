import { Link, useLocation } from "wouter";
import { ArrowRight, Check, ChevronRight } from "lucide-react";
import { Footer, Nav, StoreButtons } from "@/pages/marketing/Landing";
import { TOPICS, topicByPath } from "@/seo/topics";
import NotFound from "@/pages/not-found";

/**
 * One public topic page (device, goal, pricing or comparison) from seo/topics.ts.
 * Pre-rendered for crawlers, so no browser APIs during render.
 */
export default function TopicPage() {
  const [location] = useLocation();
  const topic = topicByPath(location);
  if (!topic) return <NotFound />;
  const related = topic.related.map((p) => TOPICS.find((t) => t.path === p)).filter((t): t is (typeof TOPICS)[number] => !!t);

  return (
    <div className="min-h-screen overflow-x-hidden bg-root text-ink">
      <Nav />
      <main className="mx-auto w-full max-w-3xl px-4 pb-20 pt-28 sm:px-6 sm:pt-32">
        <nav aria-label="Breadcrumb" className="mb-6 flex items-center gap-1 text-xs text-ink-3">
          <Link href="/" className="hover:text-ink">
            Ai Run Coach
          </Link>
          <ChevronRight className="h-3 w-3" />
          <span>{topic.group}</span>
          {topic.group !== topic.name && (
            <>
              <ChevronRight className="h-3 w-3" />
              <span className="text-ink-2">{topic.name}</span>
            </>
          )}
        </nav>

        <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-brand/30 bg-brand/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.14em] text-brand">
          {topic.eyebrow}
        </div>
        <h1 className="text-4xl font-extrabold leading-[1.05] tracking-[-0.03em] sm:text-5xl">{topic.h1}</h1>
        <p className="mt-6 text-lg leading-relaxed text-ink-2 sm:text-xl">{topic.lead}</p>
        <StoreButtons className="mt-8" />
        <p className="mt-4 flex items-center gap-1.5 text-sm text-ink-3">
          <Check className="h-4 w-4 text-brand-green" /> 30-day free trial, no card needed
        </p>

        {topic.sections.map((s) => (
          <section key={s.heading} className="mt-14">
            <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">{s.heading}</h2>
            {s.paragraphs?.map((p, i) => (
              <p key={i} className="mt-4 leading-relaxed text-ink-2">
                {p}
              </p>
            ))}
            {s.bullets && (
              <ul className="mt-5 space-y-3">
                {s.bullets.map((b) => (
                  <li key={b} className="flex items-start gap-3 leading-relaxed text-ink">
                    <Check className="mt-1 h-4 w-4 shrink-0 text-brand-green" />
                    <span>{b}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}

        {topic.tables?.map((table) => (
          <section key={table.caption} className="mt-14">
            <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">{table.caption}</h2>
            <div className="mt-5 overflow-x-auto rounded-2xl border border-line">
              <table className="w-full min-w-[520px] text-left text-sm">
                <thead className="bg-surface-2 text-ink">
                  <tr>
                    {table.columns.map((c, i) => (
                      <th key={i} scope="col" className="px-4 py-3 font-semibold">
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {table.rows.map((r) => (
                    <tr key={r[0]} className="border-t border-line">
                      {r.map((cell, i) =>
                        i === 0 ? (
                          <th key={i} scope="row" className="px-4 py-3 font-medium text-ink">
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
          </section>
        ))}

        <section className="mt-14">
          <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">Questions</h2>
          <div className="mt-5 divide-y divide-line rounded-2xl border border-line">
            {topic.faqs.map((f) => (
              <div key={f.q} className="p-5">
                <h3 className="font-semibold text-ink">{f.q}</h3>
                <p className="mt-2 leading-relaxed text-ink-2">{f.a}</p>
              </div>
            ))}
          </div>
        </section>

        {topic.checked && (
          <p className="mt-8 text-xs text-ink-3">
            Other apps described as of {topic.checked}. Features and prices change, so check each app for the latest. All trademarks belong to their owners.
          </p>
        )}

        {related.length > 0 && (
          <section className="mt-14">
            <h2 className="text-lg font-bold">Related</h2>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {related.map((t) => (
                <Link key={t.path} href={t.path} className="panel group flex items-center justify-between p-4 hover:border-brand/40">
                  <span className="font-medium">{t.name}</span>
                  <ArrowRight className="h-4 w-4 text-brand transition-transform group-hover:translate-x-0.5" />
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
