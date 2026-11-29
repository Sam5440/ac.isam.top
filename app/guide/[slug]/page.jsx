import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Clock,
  ExternalLink,
  Home,
} from 'lucide-react';

import {
  GUIDE_ARTICLES,
  GUIDE_LEVELS,
  getGuideArticle,
  getGuideLevel,
} from '@/lib/guide-docs';

export function generateStaticParams() {
  return GUIDE_ARTICLES.map((a) => ({ slug: a.slug }));
}

export async function generateMetadata({ params }) {
  const { slug } = await params;
  const article = getGuideArticle(slug);
  if (!article) return { title: '未找到教程 - AC 题库' };
  return {
    title: `${article.title} - 使用教程 - AC 题库`,
    description: article.summary,
  };
}

export default async function GuideArticlePage({ params }) {
  const { slug } = await params;
  const article = getGuideArticle(slug);
  if (!article) notFound();

  const level = getGuideLevel(article.level);
  const idx = GUIDE_ARTICLES.findIndex((a) => a.slug === slug);
  const prev = idx > 0 ? GUIDE_ARTICLES[idx - 1] : null;
  const next = idx >= 0 && idx < GUIDE_ARTICLES.length - 1 ? GUIDE_ARTICLES[idx + 1] : null;

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs">
        <nav className="text-muted-foreground flex flex-wrap items-center gap-1.5">
          <Link href="/" className="hover:text-foreground inline-flex items-center gap-1 transition-colors">
            <Home className="size-3.5" />
            <span>首页</span>
          </Link>
          <span>/</span>
          <Link href="/guide" className="hover:text-foreground inline-flex items-center gap-1 transition-colors">
            <BookOpen className="size-3.5" />
            <span>使用教程</span>
          </Link>
          {level && (
            <>
              <span>/</span>
              <span>{level.shortLabel}</span>
            </>
          )}
          <span>/</span>
          <span className="text-foreground font-medium">{article.title}</span>
        </nav>

        <Link
          href="/guide"
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 rounded-md border px-2.5 py-1 transition-colors"
        >
          <ArrowLeft className="size-3.5" />
          <span>返回教程目录</span>
        </Link>
      </div>

      <div className="grid gap-6 lg:grid-cols-[240px_minmax(0,1fr)]">
        <aside className="hidden lg:block">
          <div className="bg-card text-card-foreground sticky top-20 max-h-[calc(100dvh-6.5rem)] space-y-4 overflow-y-auto rounded-xl border p-4">
            <div className="flex items-center gap-2 border-b pb-2.5 text-xs font-semibold">
              <BookOpen className="text-primary size-3.5" />
              <span>分级教程目录</span>
            </div>
            {GUIDE_LEVELS.map((lvl) => {
              const items = GUIDE_ARTICLES.filter((a) => a.level === lvl.id);
              return (
                <div key={lvl.id} className="space-y-1.5">
                  <div className="text-muted-foreground text-[11px] font-semibold tracking-wide uppercase">
                    {lvl.label}
                  </div>
                  <ul className="space-y-0.5">
                    {items.map((item) => {
                      const active = item.slug === article.slug;
                      return (
                        <li key={item.slug}>
                          <Link
                            href={`/guide/${item.slug}`}
                            className={`block rounded-md px-2.5 py-1.5 text-xs leading-snug transition-colors ${
                              active
                                ? 'bg-primary/15 text-primary font-medium'
                                : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                            }`}
                          >
                            {item.order}. {item.title}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </div>
        </aside>

        <article className="min-w-0 space-y-6">
          <header className="bg-card text-card-foreground rounded-2xl border p-5 sm:p-7">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {level && (
                <span className="border-primary/40 bg-primary/10 text-primary rounded-md border px-2 py-0.5 font-medium">
                  {level.label}
                </span>
              )}
              <span className="text-muted-foreground inline-flex items-center gap-1">
                <Clock className="size-3.5" />
                预计阅读 {article.readTime}
              </span>
              <span className="text-muted-foreground">· 更新于 {article.updatedAt}</span>
            </div>

            <h1 className="mt-3 text-xl font-bold tracking-tight sm:text-2xl">
              {article.title}
            </h1>
            <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
              {article.summary}
            </p>

            {article.routeHint && (
              <div className="mt-4 flex flex-wrap items-center gap-2 border-t pt-4">
                <Link
                  href={article.routeHint.href}
                  className="bg-primary text-primary-foreground inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-opacity hover:opacity-90"
                >
                  <span>{article.routeHint.label}</span>
                  <ExternalLink className="size-3.5" />
                </Link>
                <span className="text-muted-foreground text-[11px]">
                  支持一边阅读教程、一边在对应页面实际操作
                </span>
              </div>
            )}
          </header>

          <div className="space-y-6">
            {article.sections.map((section, idxSec) => (
              <section
                key={idxSec}
                className="bg-card text-card-foreground space-y-4 rounded-2xl border p-5 sm:p-6"
              >
                <h2 className="text-base font-semibold tracking-tight sm:text-lg">
                  {section.heading}
                </h2>

                {section.paragraphs?.map((p, pIdx) => (
                  <p key={pIdx} className="text-muted-foreground text-sm leading-relaxed">
                    {p}
                  </p>
                ))}

                {section.bullets && section.bullets.length > 0 && (
                  <ul className="text-muted-foreground list-disc space-y-1.5 pl-5 text-sm leading-relaxed">
                    {section.bullets.map((item, bIdx) => (
                      <li key={bIdx}>{item}</li>
                    ))}
                  </ul>
                )}

                {section.image && (
                  <figure className="bg-background/60 overflow-hidden rounded-xl border">
                    <img
                      src={section.image.src}
                      alt={section.image.alt}
                      className="block w-full object-contain"
                    />
                    {section.image.caption && (
                      <figcaption className="text-muted-foreground border-t px-4 py-2 text-center text-xs">
                        {section.image.caption}
                      </figcaption>
                    )}
                  </figure>
                )}
              </section>
            ))}
          </div>

          <footer className="grid gap-3 pt-2 sm:grid-cols-2">
            {prev ? (
              <Link
                href={`/guide/${prev.slug}`}
                className="bg-card text-card-foreground hover:border-primary/50 flex items-center gap-3 rounded-xl border p-4 transition-colors"
              >
                <ArrowLeft className="text-muted-foreground size-4 shrink-0" />
                <div className="min-w-0">
                  <div className="text-muted-foreground text-[11px]">上一篇</div>
                  <div className="truncate text-sm font-medium">{prev.title}</div>
                </div>
              </Link>
            ) : (
              <div />
            )}

            {next && (
              <Link
                href={`/guide/${next.slug}`}
                className="bg-card text-card-foreground hover:border-primary/50 flex items-center justify-between gap-3 rounded-xl border p-4 text-right transition-colors"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-muted-foreground text-[11px]">下一篇</div>
                  <div className="truncate text-sm font-medium">{next.title}</div>
                </div>
                <ArrowRight className="text-muted-foreground size-4 shrink-0" />
              </Link>
            )}
          </footer>
        </article>
      </div>
    </div>
  );
}
