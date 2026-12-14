'use client';

/**
 * 题目页外壳与切换组件（比赛含 ≥2 题时显示）：
 *   ProblemTopBar    题目卡上方的本比赛题目横向条（设置 topSwitcher，默认开）
 *   ProblemLetterRail  视口左侧中部悬浮的题号竖条，仅显示题号（设置 letterRail，默认开；
 *                      正文空间由题目页根容器的 xl:pl-14 预留，页首页尾除外）
 *   ProblemSwitcher  题目卡头部的 ← / 题目下拉 / → 切换条
 */

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef } from 'react';
import { X } from 'lucide-react';

import { useHideProblemRail, useProblemNavigation } from '@/components/ProblemNavigation';
import { DifficultyBadge, TranslatedBadge } from '@/components/Badges';
import { useSettings } from '@/components/settings';
import { startNavProgress } from '@/components/NavigationProgress';

function problemHref(platform, p) {
  return p.href || `/problems/${p.platform || platform}/${encodeURIComponent(p.id)}`;
}

const sameProblem = (a, b) => (a.navKey != null && b.navKey != null) ? a.navKey === b.navKey : a.id === b.id;

/** 题目卡上方：本比赛题目横向条（与题目列等宽，flex-wrap 自动换行）。 */
export function ProblemTopBar({ contest, current }) {
  const { settings } = useSettings();
  if (!settings.topSwitcher) return null;
  const problems = contest?.problemsList ?? [];
  if (problems.length <= 1) return null;
  return (
    <nav
      aria-label="本比赛题目"
      className="bg-card flex flex-wrap gap-1.5 rounded-xl border p-2"
    >
      {problems.map((p) => {
        const active = sameProblem(p, current);
        return (
          <Link
            key={p.navKey ?? p.id}
            href={problemHref(current.platform, p)}
            prefetch={false}
            data-problem-link=""
            aria-current={active ? 'page' : undefined}
            onNavigate={active ? (event) => event.preventDefault() : undefined}
            title={`${p.index}. ${p.titleZh || p.title}`}
            className={`flex min-w-0 items-center gap-2 rounded-lg border px-2 py-1.5 transition-colors ${
              active ? 'border-primary/60 bg-primary/10' : 'border-transparent hover:bg-accent/40'
            }`}
          >
            <span
              className={`inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-md px-1 font-mono text-xs font-bold ${
                active ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'
              }`}
            >
              {p.index}
            </span>
            <span className={`min-w-0 max-w-[11rem] truncate text-[13px] ${active ? 'font-medium' : ''}`}>
              {p.titleZh || p.title}
            </span>
            <DifficultyBadge difficulty={p.difficulty} platform={p.platform || current.platform} />
            <TranslatedBadge translated={p.translated ?? Boolean(p.statementZhMd)} />
          </Link>
        );
      })}
    </nav>
  );
}

export function ProblemLetterRail({ contest, current }) {
  const hideRail = useHideProblemRail();
  const problems = contest?.problemsList ?? [];
  if (problems.length <= 1) return null;
  return (
    <nav
      aria-label="题号切换"
      data-problem-rail=""
      className="bg-card/90 border-border/60 fixed top-1/2 left-3 z-30 hidden max-h-[60vh] -translate-y-1/2 flex-col gap-1 overflow-y-auto rounded-xl border p-1 shadow-sm backdrop-blur xl:flex"
    >
      {problems.map((p) => {
        const active = sameProblem(p, current);
        return (
          <Link
            key={p.navKey ?? p.id}
            href={problemHref(current.platform, p)}
            prefetch={false}
            data-problem-link=""
            aria-current={active ? 'page' : undefined}
            onNavigate={active ? (event) => event.preventDefault() : undefined}
            title={`${p.index}. ${p.titleZh || p.title}`}
            className={`inline-flex h-7 min-w-7 shrink-0 items-center justify-center rounded-md border px-1 font-mono text-xs font-bold transition-colors ${
              active
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-transparent text-muted-foreground hover:bg-accent hover:text-foreground'
            }`}
          >
            {p.index}
          </Link>
        );
      })}
      <button
        type="button"
        onClick={hideRail}
        aria-label="关闭题号切换条"
        title="关闭题号切换条（刷新后恢复显示）"
        className="text-muted-foreground hover:bg-accent hover:text-foreground mt-0.5 grid size-7 shrink-0 place-items-center rounded-md transition-colors"
      >
        <X className="size-3.5" strokeWidth={2.5} />
      </button>
    </nav>
  );
}

/** 题目切换条：← / 下拉选择 / →，置于题目卡头部（客户端路由切换）。 */
export function ProblemSwitcher({ contest, current }) {
  const router = useRouter();
  const problems = contest?.problemsList ?? [];
  if (problems.length <= 1) return null;
  const idx = problems.findIndex((p) => sameProblem(p, current));
  const prev = idx > 0 ? problems[idx - 1] : null;
  const next = idx >= 0 && idx < problems.length - 1 ? problems[idx + 1] : null;
  return (
    <div className="flex items-center gap-2">
      {prev ? (
        <Link
          href={problemHref(current.platform, prev)}
          className="text-muted-foreground hover:bg-accent hover:text-foreground rounded-md border px-2 py-1 text-xs transition-colors"
          title={`上一题：${prev.index}. ${prev.titleZh || prev.title}`}
        >
          ← {prev.index}
        </Link>
      ) : (
        <span className="rounded-md border px-2 py-1 text-xs opacity-30">←</span>
      )}
      <select
        value={idx}
        onChange={(e) => {
          const p = problems[Number(e.target.value)];
          if (p) {
            startNavProgress();
            router.push(problemHref(current.platform, p));
          }
        }}
        aria-label="切换题目"
        className="min-w-0 flex-1 rounded-md border bg-background px-2 py-1 text-xs"
      >
        {problems.map((p, i) => (
          <option key={p.navKey ?? p.id} value={i}>
            {p.index}. {p.titleZh || p.title}
          </option>
        ))}
      </select>
      {next ? (
        <Link
          href={problemHref(current.platform, next)}
          className="text-muted-foreground hover:bg-accent hover:text-foreground rounded-md border px-2 py-1 text-xs transition-colors"
          title={`下一题：${next.index}. ${next.titleZh || next.title}`}
        >
          {next.index} →
        </Link>
      ) : (
        <span className="rounded-md border px-2 py-1 text-xs opacity-30">→</span>
      )}
    </div>
  );
}

export default function ProblemViewShell({ children, rail = null, motionGroup, motionPosition }) {
  const { settings } = useSettings();
  const shell = useRef(null);
  const showRail = useProblemNavigation(shell, motionGroup, motionPosition, Boolean(rail && settings.letterRail));
  return (
    <div ref={shell} className={`min-w-0 space-y-6 py-10 ${showRail ? 'xl:pl-14' : ''}`}>
      {showRail ? rail : null}
      {children}
    </div>
  );
}
