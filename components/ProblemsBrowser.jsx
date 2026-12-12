'use client';

import { Search, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';

import { DifficultyBadge, PlatformBadge, TranslatedBadge } from '@/components/Badges';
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
  const [tab, setTab] = useState('all');
  const [band, setBand] = useState('all');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [response, setResponse] = useState(null);
  const [retry, setRetry] = useState(0);
  const searchInput = useRef(null);
  const queryKey = problemQueryString({ platform: tab, band, q, page });

  useEffect(() => {
    const readUrl = () => {
      const query = normalizeProblemQuery(new URLSearchParams(window.location.search));
      setTab(query.platform); setBand(query.band); setQ(query.q); setPage(query.page);
    };
    readUrl();
    window.addEventListener('popstate', readUrl);
    return () => window.removeEventListener('popstate', readUrl);
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    setResponse(null);
    const timer = setTimeout(async () => {
      const search = queryKey ? `?${queryKey}` : '';
      if (window.location.search !== search) {
        window.history.replaceState(window.history.state, '', `${window.location.pathname}${search}${window.location.hash}`);
      }
      if (!queryKey) return;
      try {
        const res = await fetch(`/api/problems${search}`, { signal: ctrl.signal });
        if (!res.ok) {
          if (!ctrl.signal.aborted) setResponse({ key: queryKey, error: `题目加载失败：HTTP ${res.status}` });
          return;
        }
        const data = await res.json();
        if (!Array.isArray(data?.items) || ![data.page, data.pages, data.total].every(Number.isInteger)) {
          throw new SyntaxError();
        }
        if (!ctrl.signal.aborted) setResponse({ key: queryKey, data });
      } catch (error) {
        const reason = error instanceof SyntaxError ? '返回数据格式异常' : '请检查网络连接';
        if (!ctrl.signal.aborted) setResponse({ key: queryKey, error: `题目加载失败：${reason}` });
      }
    }, 200);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [queryKey, retry]);

  const current = response?.key === queryKey ? response : null;
  const result = queryKey ? current?.data : initialPage;
  const error = current?.error;
  const loading = !result && !error;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="bg-muted text-muted-foreground inline-flex max-w-full flex-wrap rounded-lg p-0.5 text-sm">
          {PLATFORM_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => { setTab(t.id); setPage(1); }}
              aria-pressed={tab === t.id}
              className={`rounded-md px-3 py-1.5 transition-colors ${
                tab === t.id ? 'bg-background text-foreground shadow-sm' : ''
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <select
          value={band}
          onChange={(e) => { setBand(e.target.value); setPage(1); }}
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
            value={q}
            onChange={(e) => { setQ(e.target.value); setPage(1); }}
            maxLength={200}
            placeholder="搜索题号 / 题名…"
            aria-label="搜索题号或题名"
            className="px-8"
          />
          {q && (
            <button
              type="button"
              onClick={() => { setQ(''); setPage(1); searchInput.current?.focus(); }}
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
        {error || (loading ? '题目加载中…' : `第 ${result.page} / ${result.pages} 页`)}
        {error && <button type="button" onClick={() => setRetry((previous) => previous + 1)} className="ml-2 underline">重试</button>}
      </div>
      <Card aria-busy={loading}>
        <CardContent className="divide-y p-0">
          {result?.total === 0 && (
            <div className="text-muted-foreground p-8 text-center text-sm">没有匹配的题目</div>
          )}
          {result?.items.map((p) => (
            <Link
              key={`${p.platform}/${p.id}`}
              href={`/problems/${p.platform}/${encodeURIComponent(p.id)}`}
              prefetch={false}
              className="hover:bg-accent/40 flex items-center gap-3 px-4 py-3 transition-colors"
            >
              <span className="bg-muted text-muted-foreground grid min-h-9 max-w-20 min-w-9 shrink-0 place-items-center rounded-md px-1.5 text-center font-mono text-sm font-bold break-all">
                {p.index}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{p.titleZh || p.title}</span>
                <span className="text-muted-foreground block truncate text-xs">
                  {problemSubtitle(p)}
                </span>
              </span>
              <PlatformBadge platform={p.platform} fixed hideBelow="sm" />
              <DifficultyBadge difficulty={p.difficulty} platform={p.platform} fixed />
              <TranslatedBadge translated={Boolean(p.translated)} fixed hideBelow="sm" />
            </Link>
          ))}
        </CardContent>
      </Card>
      <div className="flex items-center justify-center gap-4">
        <Button variant="outline" disabled={!result || result.page <= 1} onClick={() => setPage(result.page - 1)}>上一页</Button>
        <span className="text-muted-foreground text-sm">{result ? `${result.page} / ${result.pages}` : loading ? '…' : '—'}</span>
        <Button variant="outline" disabled={!result || result.page >= result.pages} onClick={() => setPage(result.page + 1)}>下一页</Button>
      </div>
    </div>
  );
}
