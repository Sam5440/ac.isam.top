'use client';

import { Lock, Search } from 'lucide-react';
import Link from 'next/link';

import { PlatformBadge } from '@/components/Badges';
import usePagedQuery from '@/components/usePagedQuery';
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
  const { query, queryKey, searchText, search, result, loading, error, retry, updateQuery } = usePagedQuery({
    endpoint: '/api/contests',
    initialData,
    initialQuery,
    normalize: normalizeContestQuery,
    serialize: contestQueryString,
  });
  const { platform, type } = query;
  const pages = result?.pages;
  const cur = result?.page;
  const returnPath = `/contests${queryKey ? `?${queryKey}` : ''}`;
  const goto = (nextPage) => {
    updateQuery({ page: nextPage });
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reducedMotion ? 'instant' : 'smooth' });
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
        prefetch={false}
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
              onClick={() => updateQuery({ platform: t.id })}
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
            onChange={(event) => search(event.target.value)}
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
            onClick={() => updateQuery({ type: 'all' })}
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
                onClick={() => updateQuery({ type: t.id })}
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
              {error === '返回数据格式异常' ? error : '比赛加载失败，请检查网络后重试'}{' '}
              <Button variant="outline" size="sm" onClick={retry}>重试</Button>
            </div>
          )}
          {result?.total === 0 && (
            <div className="text-muted-foreground p-8 text-center text-sm">没有匹配的比赛</div>
          )}
          {result?.items.map((c) => (
            // 固定列网格：平台 | 类型 | 编号 | 标题(弹性) | rated | 开始时间 | 题数
            // 每列定宽，三个平台、各种类型标签长度不同时各行仍纵向对齐
            <Link
              key={`${c.platform}/${c.id}`}
              prefetch={false}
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

      {result?.total > 0 && (
        <p className="text-muted-foreground text-center text-xs">
          历史比赛由 CI 每次运行回填 10 题，逐步补全全部赛次。
        </p>
      )}
    </div>
  );
}
