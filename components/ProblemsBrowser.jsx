'use client';

import { Search, X } from 'lucide-react';
import Link from 'next/link';
import { useRef } from 'react';

import { DifficultyBadge, PlatformBadge, TranslatedBadge } from '@/components/Badges';
import JudgeBadge from '@/components/JudgeBadge';
import usePagedQuery from '@/components/usePagedQuery';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { PLATFORMS } from '@/lib/platforms';
import { normalizeProblemQuery, problemQueryString } from '@/lib/problem-query.mjs';

const PLATFORM_TABS = [
  { id: 'all', label: '全部' },
  ...PLATFORMS.map(({ id, label }) => ({ id, label: id === 'nowcoder' ? '牛客' : label })),
];

const RATING_BANDS = [
  { id: 'all', label: '全部难度' },
  { id: '0-1199', label: '入门 (<1200)' },
  { id: '1200-1599', label: 'Easy (1200+)' },
  { id: '1600-2099', label: 'Medium (1600+)' },
  { id: '2100-2399', label: 'Hard (2100+)' },
  { id: '2400-9999', label: '魔鬼 (2400+)' },
  { id: 'unrated', label: '未评级' },
];

function problemSubtitle({ title, titleZh, contestId }) {
  const original = titleZh && titleZh !== title ? title : '';
  return [original, contestId].filter((value) => value != null && value !== '').join(' · ');
}

export default function ProblemsBrowser({ initialPage }) {
  const { query, searchText, search, result, loading, error, retry, updateQuery } = usePagedQuery({
    endpoint: '/api/problems',
    initialData: initialPage,
    normalize: normalizeProblemQuery,
    serialize: problemQueryString,
  });
  const searchInput = useRef(null);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="bg-muted text-muted-foreground inline-flex max-w-full flex-wrap rounded-lg p-0.5 text-sm">
          {PLATFORM_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => updateQuery({ platform: t.id })}
              aria-pressed={query.platform === t.id}
              className={`rounded-md px-3 py-1.5 transition-colors ${
                query.platform === t.id ? 'bg-background text-foreground shadow-sm' : ''
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <select
          value={query.band}
          onChange={(event) => updateQuery({ band: event.target.value })}
          aria-label="按难度筛选"
          className="border-input bg-background focus-visible:ring-ring h-9 rounded-md border px-2.5 text-sm outline-none focus-visible:ring-1"
        >
          {RATING_BANDS.map((b) => (
            <option key={b.id} value={b.id}>
              {b.label}
            </option>
          ))}
        </select>
        <div className="relative min-w-0 grow basis-48 sm:max-w-xs">
          <Search className="text-muted-foreground pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2" />
          <Input
            ref={searchInput}
            value={searchText}
            onChange={(event) => search(event.target.value)}
            maxLength={200}
            placeholder="搜索题号 / 题名…"
            aria-label="搜索题号或题名"
            className="px-8"
          />
          {searchText && (
            <button
              type="button"
              onClick={() => { search(''); searchInput.current?.focus(); }}
              className="text-muted-foreground hover:text-foreground absolute right-0.5 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-md"
              aria-label="清除搜索"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
        <Badge variant="secondary" className="ml-auto tabular-nums">
          {result?.total ?? (loading ? '…' : '—')} 题
        </Badge>
      </div>

      <div role="status" aria-live="polite" className="text-muted-foreground text-sm">
        {error ? `题目加载失败：${error}` : loading ? '题目加载中…' : `第 ${result.page} / ${result.pages} 页`}
        {error && <button type="button" onClick={retry} className="ml-2 underline">重试</button>}
      </div>
      <Card aria-busy={loading}>
        <CardContent className="divide-y p-0">
          {result?.total === 0 && (
            <div className="text-muted-foreground p-8 text-center text-sm">没有匹配的题目</div>
          )}
          {result?.items.map((problem) => (
            <Link
              key={`${problem.platform}/${problem.id}`}
              href={`/problems/${problem.platform}/${encodeURIComponent(problem.id)}`}
              prefetch={false}
              className="hover:bg-accent/40 flex items-center gap-3 px-4 py-3 transition-colors"
            >
              <span className="bg-muted text-muted-foreground grid min-h-9 max-w-20 min-w-9 shrink-0 place-items-center rounded-md px-1.5 text-center font-mono text-sm font-bold break-all">
                {problem.index}
              </span>
              <span className="flex min-w-0 flex-1 flex-col items-start gap-1 sm:flex-row sm:items-center sm:gap-3">
                <span className="w-full min-w-0 sm:flex-1">
                  <span className="block truncate text-sm font-medium">{problem.titleZh || problem.title}</span>
                  <span className="text-muted-foreground block truncate text-xs">{problemSubtitle(problem)}</span>
                </span>
                <JudgeBadge type={problem.judgeType} className="sm:w-24 sm:justify-center" />
              </span>
              <PlatformBadge platform={problem.platform} fixed hideBelow="sm" />
              <DifficultyBadge difficulty={problem.difficulty} platform={problem.platform} fixed />
              <TranslatedBadge translated={Boolean(problem.translated)} fixed hideBelow="sm" />
            </Link>
          ))}
        </CardContent>
      </Card>
      <div className="flex items-center justify-center gap-4">
        <Button variant="outline" disabled={!result || result.page <= 1} onClick={() => updateQuery({ page: result.page - 1 })}>上一页</Button>
        <span className="text-muted-foreground text-sm">{result ? `${result.page} / ${result.pages}` : loading ? '…' : '—'}</span>
        <Button variant="outline" disabled={!result || result.page >= result.pages} onClick={() => updateQuery({ page: result.page + 1 })}>下一页</Button>
      </div>
    </div>
  );
}
