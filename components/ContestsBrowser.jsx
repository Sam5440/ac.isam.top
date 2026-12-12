'use client';

import { Lock, Search } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';

import { PlatformBadge } from '@/components/Badges';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { CONTEST_TYPES, contestType, contestTypeLabel } from '@/lib/contest-type';
import { contestQueryString, normalizeContestQuery } from '@/lib/contest-query.mjs';
import { formatDateTime } from '@/lib/utils';

/** 平台 × 类型两级筛选：站点为大类，类型标签按站点分组；类型枚举与设置弹窗共用 CONTEST_TYPES。 */
const SITES = [
  { id: 'atcoder', label: 'AtCoder' },
  { id: 'codeforces', label: 'Codeforces' },
  { id: 'cf-gyms', label: 'CF Gym' },
  { id: 'nowcoder', label: '牛客' },
  { id: 'luogu', label: '洛谷' },
  { id: 'private', label: '私有化' },
];
/** 组内已有站点名，"其他"类去掉站点前缀 */
const SHORT_LABEL = { 'atcoder-other': '其他', other: '其他', 'nc-other': '其他' };
export default function ContestsBrowser({ initialData, initialQuery }) {
  const [query, setQuery] = useState(initialQuery);
  const [searchText, setSearchText] = useState(initialQuery.q);
  const [result, setResult] = useState(initialData);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const requestedQuery = useRef(contestQueryString(initialQuery));
  const requestedRetry = useRef(0);
  const timer = useRef(null);
  const currentQueryKey = useRef(contestQueryString(initialQuery));
  const { platform, type, q } = query;
  const pages = result.pages;
  const cur = result.page;
  const queryKey = contestQueryString(query);
  const requestUrl = `/api/contests${queryKey ? `?${queryKey}` : ''}`;
  const requestDelay = q ? 180 : 0;
  const returnPath = `/contests${queryKey ? `?${queryKey}` : ''}`;

  const readLocation = useCallback(() => {
    const next = normalizeContestQuery(new URLSearchParams(window.location.search));
    const nextKey = contestQueryString(next);
    setSearchText(next.q);
    if (currentQueryKey.current === nextKey) return;
    currentQueryKey.current = nextKey;
    setQuery(next);
  }, []);

  const updateQuery = useCallback((next, { replace = false, debounce = false } = {}) => {
    const normalized = normalizeContestQuery(next);
    currentQueryKey.current = contestQueryString(normalized);
    setQuery(normalized);
    const search = contestQueryString(normalized);
    const href = `${window.location.pathname}${search ? `?${search}` : ''}`;
    if (replace) window.history.replaceState(null, '', href);
    else window.history.pushState(null, '', href);
    if (!debounce && timer.current) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);

  useEffect(() => {
    readLocation();
    window.addEventListener('popstate', readLocation);
    return () => {
      window.removeEventListener('popstate', readLocation);
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, [readLocation]);

  useEffect(() => {
    if (requestedQuery.current === queryKey && requestedRetry.current === retry) return;
    requestedQuery.current = queryKey;
    requestedRetry.current = retry;
    if (timer.current) window.clearTimeout(timer.current);
    const controller = new AbortController();
    setLoading(true);
    setError('');
    timer.current = window.setTimeout(() => {
      timer.current = null;
      fetch(requestUrl, { signal: controller.signal })
        .then(async (response) => {
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const data = await response.json();
          if (!Array.isArray(data.items) || !Number.isFinite(data.pages)) throw new Error('返回数据格式异常');
          if (data.page !== query.page) {
            const normalized = normalizeContestQuery({ ...query, page: data.page });
            const normalizedKey = contestQueryString(normalized);
            currentQueryKey.current = normalizedKey;
            requestedQuery.current = normalizedKey;
            setQuery(normalized);
            window.history.replaceState(null, '', `${window.location.pathname}${normalizedKey ? `?${normalizedKey}` : ''}`);
          }
          setResult(data);
        })
        .catch((cause) => {
          if (cause.name !== 'AbortError') setError(cause.message === '返回数据格式异常' ? cause.message : '比赛加载失败，请检查网络后重试');
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, requestDelay);
    return () => {
      controller.abort();
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, [queryKey, query, requestDelay, requestUrl, retry]);

  const pageItems = loading || error ? [] : result.items;
  const goto = (nextPage) => {
    updateQuery({ ...query, page: nextPage });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const groups = SITES.filter((s) => platform === 'all' || s.id === platform).map((s) => ({
    ...s,
    types: CONTEST_TYPES.filter((t) => t.platform === s.id),
  }));

  const chip = (active) =>
    `rounded-md border px-2.5 py-1 text-xs transition-colors ${
      active ? 'border-primary/60 bg-primary/10 text-foreground' : 'text-muted-foreground hover:text-foreground'
    }`;

  return (
    <div className="space-y-4">
      <Link
        href="/contests/private"
        className="border-border bg-muted/40 hover:bg-accent/40 flex flex-wrap items-center gap-3 rounded-lg border border-dashed px-4 py-3 transition-colors"
      >
        <span className="bg-background text-muted-foreground grid size-9 shrink-0 place-items-center rounded-md">
          <Lock className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">私有化 · 加密题面</span>
          <span className="text-muted-foreground block text-xs leading-5">
            题面只以密文入库，输入密码后在浏览器内解密。这里也提供添加新比赛的提示词与加密脚本用法。
          </span>
        </span>
        <Badge variant="outline" className="shrink-0">
          进入
        </Badge>
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <div className="bg-muted text-muted-foreground inline-flex max-w-full flex-wrap rounded-lg p-0.5 text-sm">
          {[{ id: 'all', label: '全部' }, ...SITES].map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={platform === t.id}
              onClick={() => {
                const nextType = t.id !== 'all' && type !== 'all' && CONTEST_TYPES.find((x) => x.id === type)?.platform !== t.id ? 'all' : type;
                updateQuery({ ...query, platform: t.id, type: nextType, page: 1 });
              }}
              className={`rounded-md px-3 py-1.5 transition-colors ${
                platform === t.id ? 'bg-background text-foreground shadow-sm' : ''
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="text-muted-foreground pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2" />
          <Input
            value={searchText}
            maxLength={200}
            onChange={(e) => {
              setSearchText(e.target.value);
              updateQuery({ ...query, q: e.target.value, page: 1 }, { replace: true, debounce: true });
            }}
            placeholder="搜索比赛名称或编号…"
            aria-label="搜索比赛名称或编号"
            className="pl-8"
          />
        </div>
        <Badge variant="secondary" className="shrink-0 tabular-nums sm:ml-auto" aria-live="polite">
          {loading ? '搜索中…' : error ? '— 场' : `${result.total} 场`}
        </Badge>
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            title="全部类型"
            aria-pressed={type === 'all'}
            onClick={() => {
              updateQuery({ ...query, type: 'all', page: 1 });
            }}
            className={chip(type === 'all')}
          >
            全部类型
          </button>
        </div>
        {groups.map((g) => (
          <div key={g.id} className="flex flex-wrap items-center gap-1">
            <span className="text-muted-foreground w-24 shrink-0 text-xs font-medium">{g.label}</span>
            {g.types.map((t) => (
              <button
                key={t.id}
                type="button"
                title={t.desc}
                aria-pressed={type === t.id}
                onClick={() => {
                  updateQuery({ ...query, type: t.id, page: 1 });
                }}
                className={chip(type === t.id)}
              >
                {SHORT_LABEL[t.id] ?? t.label}
              </button>
            ))}
          </div>
        ))}
      </div>

      <Card aria-busy={loading}>
        <CardContent className="divide-y p-0">
          {!error && loading && (
            <div role="status" className="text-muted-foreground p-8 text-center text-sm">
              正在加载比赛…
            </div>
          )}
          {error && (
            <div role="alert" className="text-destructive p-8 text-center text-sm">
              {error}{' '}
              <Button variant="outline" size="sm" onClick={() => setRetry((count) => count + 1)}>重试</Button>
            </div>
          )}
          {!error && !loading && result.total === 0 && (
            <div className="text-muted-foreground p-8 text-center text-sm">没有匹配的比赛</div>
          )}
          {pageItems.map((c) => (
            // 固定列网格：平台 | 类型 | 编号 | 标题(弹性) | rated | 开始时间 | 题数
            // 每列定宽，三个平台、各种类型标签长度不同时各行仍纵向对齐
            <Link
              key={`${c.platform}/${c.id}`}
              href={`/contests/${c.platform}/${encodeURIComponent(String(c.id))}?from=${encodeURIComponent(returnPath)}`}
              className="contest-row hover:bg-accent/40 grid items-center gap-x-3 px-4 py-3 transition-colors"
            >
              <PlatformBadge platform={c.platform} fixed />
              <Badge variant="outline" className="text-muted-foreground hidden w-full justify-center truncate sm:inline-flex">
                {contestTypeLabel(contestType(c))}
              </Badge>
              <span className="text-muted-foreground hidden truncate font-mono text-xs sm:block">{String(c.id)}</span>
              <span className="min-w-0 truncate text-sm font-medium">{c.titleZh || c.title}</span>
              <span className="hidden justify-center md:flex">
                {c.ratedRange ? (
                  <Badge variant="outline" className="text-muted-foreground font-mono">
                    {c.ratedRange}
                  </Badge>
                ) : null}
              </span>
              <span className="text-muted-foreground hidden text-right text-xs tabular-nums md:block">
                {formatDateTime(c.startTime)}
              </span>
              <Badge variant="secondary" className="w-full justify-center tabular-nums">
                {c.locked ? (
                  <span className="inline-flex items-center gap-1">
                    <Lock className="size-3" />
                    加密
                  </span>
                ) : (
                  `${c.problemCount} 题`
                )}
              </Badge>
            </Link>
          ))}
        </CardContent>
      </Card>

      {!loading && !error && pages > 1 && (
        <div className="flex items-center justify-center gap-3">
          <Button variant="outline" disabled={cur <= 1} onClick={() => goto(cur - 1)}>
            上一页
          </Button>
          <span className="text-muted-foreground text-sm tabular-nums">
            {cur} / {pages}
          </span>
          <Button variant="outline" disabled={cur >= pages} onClick={() => goto(cur + 1)}>
            下一页
          </Button>
        </div>
      )}

      {result.total > 0 && (
        <p className="text-muted-foreground text-center text-xs">
          历史比赛由 CI 每次运行回填 10 题，逐步补全全部赛次。
        </p>
      )}
    </div>
  );
}
