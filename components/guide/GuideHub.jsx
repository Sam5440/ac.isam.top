'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Clock,
  Compass,
  Layers,
  Search,
  Sparkles,
  Wrench,
  Zap,
} from 'lucide-react';

import { GUIDE_ARTICLES, GUIDE_LEVELS } from '@/lib/guide-docs';

const LEVEL_ICONS = {
  beginner: Compass,
  core: Zap,
  intermediate: Layers,
  advanced: Wrench,
};

export default function GuideHub() {
  const [query, setQuery] = useState('');
  const [activeLevel, setActiveLevel] = useState('all');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return GUIDE_ARTICLES.filter((article) => {
      if (activeLevel !== 'all' && article.level !== activeLevel) return false;
      if (!q) return true;
      const haystack = [
        article.title,
        article.summary,
        ...article.sections.flatMap((s) => [s.heading, ...(s.paragraphs || []), ...(s.bullets || [])]),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [query, activeLevel]);

  const grouped = useMemo(() => {
    return GUIDE_LEVELS.map((lvl) => ({
      ...lvl,
      articles: filtered.filter((a) => a.level === lvl.id).sort((a, b) => a.order - b.order),
    })).filter((g) => g.articles.length > 0);
  }, [filtered]);

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
      <section className="bg-card text-card-foreground relative overflow-hidden rounded-2xl border p-6 sm:p-8">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl space-y-2.5">
            <div className="border-primary/30 bg-primary/10 text-primary inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium">
              <BookOpen className="size-3.5" />
              <span>分级图文使用教程 · 共 {GUIDE_ARTICLES.length} 篇指南</span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
              AC 题库全功能使用指南
            </h1>
            <p className="text-muted-foreground text-sm leading-relaxed">
              从 3 分钟快速上手到进阶 IDE 对拍、AI 助手、自定义模拟赛与 PWA 离线配置，按学习阶段分级编排，每篇文章均配有真实界面截图与操作细节。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/guide/quick-start"
              prefetch={false}
              className="bg-primary text-primary-foreground inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-medium transition-opacity hover:opacity-90"
            >
              <Sparkles className="size-3.5" />
              <span>从「3 分钟快速上手」开始</span>
              <ArrowRight className="size-3.5" />
            </Link>
          </div>
        </div>

        <div className="mt-6 flex flex-col gap-3 border-t pt-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveLevel('all')}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                activeLevel === 'all'
                  ? 'border-primary/50 bg-primary/15 text-primary'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground'
              }`}
            >
              全部级别 ({GUIDE_ARTICLES.length})
            </button>
            {GUIDE_LEVELS.map((lvl) => {
              const Icon = LEVEL_ICONS[lvl.id] || BookOpen;
              const count = GUIDE_ARTICLES.filter((a) => a.level === lvl.id).length;
              const active = activeLevel === lvl.id;
              return (
                <button
                  key={lvl.id}
                  type="button"
                  onClick={() => setActiveLevel(lvl.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                    active
                      ? 'border-primary/50 bg-primary/15 text-primary'
                      : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                  }`}
                >
                  <Icon className="size-3.5" />
                  <span>{lvl.shortLabel}</span>
                  <span className="opacity-65">({count})</span>
                </button>
              );
            })}
          </div>

          <label className="relative block w-full sm:w-64">
            <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索教程关键词，如 对拍 / 模拟赛…"
              className="bg-background focus:ring-ring w-full rounded-lg border py-1.5 pr-3 pl-8 text-xs outline-none focus:ring-2"
            />
          </label>
        </div>
      </section>

      {grouped.length === 0 ? (
        <div className="bg-card text-muted-foreground rounded-xl border border-dashed p-10 text-center text-sm">
          没有找到匹配「{query}」的教程文章，请尝试更换关键词或清除筛选条件。
        </div>
      ) : (
        <div className="space-y-8">
          {grouped.map((group) => {
            const Icon = LEVEL_ICONS[group.id] || BookOpen;
            return (
              <section key={group.id} className="space-y-3.5">
                <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
                  <div className="flex items-center gap-2">
                    <span className="bg-primary/15 text-primary inline-flex size-7 items-center justify-center rounded-lg">
                      <Icon className="size-4" />
                    </span>
                    <h2 className="text-lg font-semibold tracking-tight">{group.label}</h2>
                  </div>
                  <p className="text-muted-foreground text-xs">{group.description}</p>
                </div>

                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {group.articles.map((article) => {
                    const previewImg = article.sections.find((s) => s.image)?.image;
                    return (
                      <Link
                        key={article.slug}
                        href={`/guide/${article.slug}`}
                        prefetch={false}
                        className="bg-card text-card-foreground group hover:border-primary/50 flex flex-col overflow-hidden rounded-xl border transition-all hover:shadow-md"
                      >
                        {previewImg && (
                          <div className="bg-muted/40 relative aspect-[16/10] w-full overflow-hidden border-b">
                            <img
                              src={previewImg.src}
                              alt={previewImg.alt}
                              loading="lazy"
                              className="h-full w-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.02]"
                            />
                            <span className="bg-background/85 text-foreground absolute top-2.5 left-2.5 rounded-md border px-2 py-0.5 text-[11px] font-medium backdrop-blur-sm">
                              {group.badge} · 第 {article.order} 篇
                            </span>
                          </div>
                        )}
                        <div className="flex flex-1 flex-col justify-between gap-3 p-4">
                          <div className="space-y-1.5">
                            <h3 className="group-hover:text-primary text-sm font-semibold leading-snug transition-colors">
                              {article.title}
                            </h3>
                            <p className="text-muted-foreground line-clamp-2 text-xs leading-relaxed">
                              {article.summary}
                            </p>
                          </div>
                          <div className="text-muted-foreground flex items-center justify-between border-t pt-2.5 text-[11px]">
                            <span className="inline-flex items-center gap-1">
                              <Clock className="size-3" />
                              约 {article.readTime}
                            </span>
                            <span className="text-primary inline-flex items-center gap-1 font-medium">
                              阅读图文详情
                              <ArrowRight className="size-3 transition-transform group-hover:translate-x-0.5" />
                            </span>
                          </div>
                        </div>
                      </Link>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
