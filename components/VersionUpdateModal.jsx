'use client';

/**
 * 全站版本更新提示弹窗：
 *  1. 对比本机上次已看版本（localStorage['ac-seen-version-v1']）与当前运行版本 APP_VERSION：
 *     若发现升级，立即弹窗列出「旧版本 → 最新版本」之间跨过的全部版本与变更内容；
 *  2. 定期 / 切回前台时请求 `/ac-version.json`（no-store）：
 *     若检测到线上已有比当前页面更新的版本，弹出更新提示并展示变更内容，支持一键清除缓存 UI 更新到最新版。
 */

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, BookOpen, RefreshCw, Sparkles, X } from 'lucide-react';

import { APP_VERSION, CHANGELOG } from '@/lib/changelog';
import { clearUiCaches } from '@/lib/data-cleanup';
import { toast } from '@/lib/toast';
import {
  detectVersionUpdate,
  hasPriorSiteData,
  readSeenVersion,
  writeSeenVersion,
} from '@/lib/version-update.mjs';

const CHECK_INTERVAL_MS = 5 * 60 * 1000;

export default function VersionUpdateModal() {
  const [notice, setNotice] = useState(null); // { kind: 'upgraded' | 'available', fromVersion, toVersion, entries }
  const [updating, setUpdating] = useState(false);
  const dismissedOnlineRef = useRef(null);
  const lastCheckAtRef = useRef(0);

  // 1. 首屏检测：本地已看版本 vs 当前已加载版本
  useEffect(() => {
    const seen = readSeenVersion();
    const prior =
      typeof window !== 'undefined' && typeof window.__AC_HAD_PRIOR_DATA__ === 'boolean'
        ? window.__AC_HAD_PRIOR_DATA__
        : hasPriorSiteData();
    const result = detectVersionUpdate({
      currentVersion: APP_VERSION,
      seenVersion: seen,
      changelog: CHANGELOG,
      hasPriorData: prior,
    });
    if (result.kind === 'upgraded' && result.entries.length > 0) {
      setNotice(result);
    } else if (!seen) {
      // 全新访客静默记录当前版本，下次发版时即可收到精准差异弹窗
      writeSeenVersion(APP_VERSION);
    }
  }, []);

  // 2. 线上检测：检查 /ac-version.json 是否有比当前页面更新的版本
  const checkOnline = useCallback(async (force = false) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const now = Date.now();
    if (!force && now - lastCheckAtRef.current < CHECK_INTERVAL_MS) return;
    lastCheckAtRef.current = now;
    try {
      const res = await fetch('/ac-version.json', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      const onlineVersion = typeof data?.version === 'string' ? data.version.trim() : '';
      if (!onlineVersion || dismissedOnlineRef.current === onlineVersion) return;
      const seen = readSeenVersion();
      const result = detectVersionUpdate({
        currentVersion: APP_VERSION,
        seenVersion: seen,
        onlineVersion,
        changelog: CHANGELOG,
        onlineChangelog: Array.isArray(data?.changelog) ? data.changelog : null,
        hasPriorData: true,
      });
      if (result.kind === 'available') {
        setNotice(result);
      }
    } catch {
      /* 离线或网络抖动时静默忽略 */
    }
  }, []);

  useEffect(() => {
    checkOnline(true);
    const onVisible = () => {
      if (document.visibilityState === 'visible') checkOnline(false);
    };
    const onOnline = () => checkOnline(false);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
    };
  }, [checkOnline]);

  const dismiss = useCallback(() => {
    setNotice((cur) => {
      if (!cur) return null;
      if (cur.kind === 'upgraded') {
        writeSeenVersion(APP_VERSION);
      } else if (cur.kind === 'available') {
        dismissedOnlineRef.current = cur.toVersion;
      }
      return null;
    });
  }, []);

  useEffect(() => {
    if (!notice) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        dismiss();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [notice, dismiss]);

  const applyOnlineUpdate = async () => {
    if (updating) return;
    setUpdating(true);
    try {
      await clearUiCaches();
      toast.success('缓存已清理，正在加载最新版本…');
      window.location.reload();
    } catch (e) {
      toast.error(`更新失败：${e.message || '请手动刷新页面'}`);
      setUpdating(false);
    }
  };

  if (!notice) return null;

  const isAvailable = notice.kind === 'available';
  const count = notice.entries.length;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) dismiss();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ac-version-modal-title"
        className="bg-card text-card-foreground flex max-h-[82dvh] w-full max-w-lg flex-col overflow-hidden rounded-xl border shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b px-5 py-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="bg-primary/15 text-primary inline-flex size-6 items-center justify-center rounded-md">
                <Sparkles className="size-3.5" />
              </span>
              <h2 id="ac-version-modal-title" className="text-[15px] font-semibold tracking-tight">
                {isAvailable ? '发现新版本可更新' : '站点版本已更新'}
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {notice.fromVersion ? (
                <>
                  <span className="bg-muted text-muted-foreground rounded px-1.5 py-0.5 font-mono text-[11px]">
                    v{notice.fromVersion}
                  </span>
                  <ArrowRight className="text-muted-foreground size-3" />
                </>
              ) : null}
              <span className="border-primary/50 bg-primary/10 text-primary rounded border px-1.5 py-0.5 font-mono text-[11px] font-medium">
                v{notice.toVersion}
              </span>
              {count > 0 && (
                <span className="text-muted-foreground text-[11px]">
                  · 共 {count} 个版本变更
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={dismiss}
            aria-label="关闭版本更新提示"
            className="text-muted-foreground hover:bg-accent hover:text-foreground grid size-7 shrink-0 place-items-center rounded-md transition-colors"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
          <p className="text-muted-foreground text-xs leading-relaxed">
            {isAvailable
              ? `当前页面运行在 v${APP_VERSION}，线上最新版本为 v${notice.toVersion}。以下是此期间的全部变更内容：`
              : notice.fromVersion
                ? `欢迎回到最新版本！以下是从 v${notice.fromVersion} 到 v${notice.toVersion} 之间的全部更新内容：`
                : `站点已更新至最新版本 v${notice.toVersion}，主要变更如下：`}
          </p>

          {notice.entries.length > 0 ? (
            <div className="space-y-2.5">
              {notice.entries.map((entry) => (
                <section
                  key={entry.version}
                  className="rounded-lg border bg-background/60 px-3.5 py-3"
                >
                  <div className="flex flex-wrap items-baseline gap-2">
                    <span className="text-primary font-mono text-xs font-semibold">v{entry.version}</span>
                    {entry.date && (
                      <span className="text-muted-foreground text-[11px] tabular-nums">{entry.date}</span>
                    )}
                    {entry.title && (
                      <h3 className="text-xs font-medium text-foreground">{entry.title}</h3>
                    )}
                  </div>
                  {Array.isArray(entry.changes) && entry.changes.length > 0 && (
                    <ul className="text-muted-foreground mt-2 list-disc space-y-1 pl-4 text-[11.5px] leading-relaxed">
                      {entry.changes.map((line, idx) => (
                        <li key={idx}>{line}</li>
                      ))}
                    </ul>
                  )}
                </section>
              ))}
            </div>
          ) : (
            <p className="text-muted-foreground rounded-lg border border-dashed px-3.5 py-3 text-xs">
              版本已升级至 v{notice.toVersion}，可前往设置页查看完整更新日志。
            </p>
          )}

          <Link
            href="/guide"
            onClick={dismiss}
            className="border-primary/30 bg-primary/10 hover:bg-primary/15 flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 transition-colors"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="bg-primary/15 text-primary grid size-7 shrink-0 place-items-center rounded-md">
                <BookOpen className="size-3.5" />
              </span>
              <div className="min-w-0">
                <div className="text-foreground text-xs font-medium">
                  前往分级图文教程学习新功能
                </div>
                <div className="text-muted-foreground truncate text-[11px]">
                  涵盖入门上手、编译对拍、AI 助手、模拟赛与高级定制
                </div>
              </div>
            </div>
            <ArrowRight className="text-primary size-4 shrink-0" />
          </Link>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t px-5 py-3">
          {isAvailable ? (
            <>
              <Link
                href="/guide"
                onClick={dismiss}
                className="text-muted-foreground hover:bg-accent hover:text-foreground inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs transition-colors"
              >
                <BookOpen className="size-3.5" />
                <span>查看教程</span>
              </Link>
              <button
                type="button"
                onClick={dismiss}
                className="text-muted-foreground hover:bg-accent hover:text-foreground rounded-md border px-3 py-1.5 text-xs transition-colors"
              >
                稍后更新
              </button>
              <button
                type="button"
                disabled={updating}
                onClick={applyOnlineUpdate}
                className="bg-primary text-primary-foreground inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-medium transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                <RefreshCw className={`size-3.5 ${updating ? 'animate-spin' : ''}`} />
                {updating ? '正在更新…' : '清除缓存并更新到最新版'}
              </button>
            </>
          ) : (
            <>
              <Link
                href="/settings#data"
                onClick={dismiss}
                className="text-muted-foreground hover:bg-accent hover:text-foreground rounded-md border px-3 py-1.5 text-xs transition-colors"
              >
                全部更新日志
              </Link>
              <Link
                href="/guide"
                onClick={dismiss}
                className="bg-primary text-primary-foreground inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-medium transition-opacity hover:opacity-90"
              >
                <BookOpen className="size-3.5" />
                <span>前往教程学习</span>
              </Link>
              <button
                type="button"
                onClick={dismiss}
                className="text-muted-foreground hover:bg-accent hover:text-foreground rounded-md border px-3 py-1.5 text-xs transition-colors"
              >
                我知道了
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
