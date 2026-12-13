'use client';

import { useCallback, useEffect, useState } from 'react';

import { useSettings } from '@/components/settings';
import { Skeleton } from '@/components/ui/LoadingOverlay';
import { abortSwSync, syncResult } from '@/lib/pwa/sync-client.mjs';
import { toast } from '@/lib/toast';

const LIMIT_OPTIONS = [30, 50, 100, 200];
const CACHE_NAMES = ['ac-shell', 'ac-pages', 'ac-assets', 'ac-runtime', 'ac-imgs'];
const META_KEY = '/__offline_meta__';

function isSyncing(progress) {
  return ['pages', 'manifest', 'compiler'].includes(progress?.phase);
}

/**
 * 设置面板「离线缓存」区块：PWA 安装状态、离线题库（最近 N 场比赛）同步进度
 * 与占用统计、手动同步 / 清除。数据直接读 Cache Storage（页面同源可读），
 * 同步进度经 SW postMessage（OFFLINE_SYNC）推送。
 */
export default function OfflineCacheSection() {
  const { settings, setSettings } = useSettings();
  const [swActive, setSwActive] = useState(false);
  const [stats, setStats] = useState(null); // {pages, assets, runtime, imgs, usageMB, quotaMB}
  const [meta, setMeta] = useState(null); // {lastSyncAt, contests, pages, ...}
  const [prog, setProg] = useState(null); // {phase, done, total, added, error}
  const [cleared, setCleared] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [actionError, setActionError] = useState('');
  const [pendingAction, setPendingAction] = useState('');

  const refresh = useCallback(async () => {
    if (!('caches' in window)) return;
    setRefreshing(true);
    try {
      const s = { pages: 0, assets: 0, runtime: 0, imgs: 0, usageMB: null, quotaMB: null };
      for (const n of CACHE_NAMES) {
        // 先 has 再 open:open 会创建不存在的缓存,仅打开设置页就生成 5 个
        // 空桶（审查 P3-15）
        if (!(await caches.has(n))) continue;
        const keys = await (await caches.open(n)).keys();
        if (n === 'ac-pages') s.pages = keys.filter((k) => !new URL(k.url).pathname.startsWith(META_KEY)
          && !new URL(k.url).searchParams.has('_rsc')).length;
        else if (n === 'ac-assets') s.assets = keys.length;
        else if (n === 'ac-runtime') s.runtime = keys.length;
        else if (n === 'ac-imgs') s.imgs = keys.length;
      }
      if (navigator.storage?.estimate) {
        const e = await navigator.storage.estimate();
        if (e.usage != null) s.usageMB = Math.round(e.usage / 1048576);
        if (e.quota != null) s.quotaMB = Math.round(e.quota / 1048576);
      }
      const m = await caches.match(META_KEY);
      setStats(s);
      setMeta(m ? await m.json() : null);
    } catch {} finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (!navigator.serviceWorker) return undefined;
    // ready Promise 在 SW 激活后 resolve（PWA-15:旧实现只在挂载时读一次
    // registration,SW 晚于挂载激活后按钮永久保持禁用）
    navigator.serviceWorker.ready.then(() => setSwActive(true)).catch(() => {});
    const onMsg = ({ data }) => {
      if (data?.type !== 'OFFLINE_SYNC') return;
      setProg(data);
      if (data.phase === 'done') {
        refresh();
        const result = syncResult(data);
        if (result.ok) toast.success(result.message);
        else toast.error(result.message);
      } else if (data.phase === 'error') {
        refresh();
        toast.error(`同步失败：${data.error || '未知错误'}`);
      } else if (data.phase === 'aborted') {
        refresh();
      }
    };
    navigator.serviceWorker.addEventListener('message', onMsg);
    refresh();
    const iv = setInterval(refresh, 8000);
    return () => {
      navigator.serviceWorker.removeEventListener('message', onMsg);
      clearInterval(iv);
    };
  }, [refresh]);

  const startSync = async (message, notice) => {
    setActionError('');
    setCleared(false);
    try {
      const worker = (await navigator.serviceWorker.ready).active;
      if (!worker) throw new Error('Service Worker 不可用');
      worker.postMessage(message);
      setProg({ phase: message.type === 'SYNC_COMPILER' ? 'compiler' : 'manifest', done: 0, total: 0 });
      toast.info(notice);
    } catch (error) {
      setActionError(error.message || '无法开始同步');
      toast.error(`同步失败：${error.message || '无法开始同步'}`);
    }
  };

  const syncNow = () => startSync({ type: 'SYNC_OFFLINE', limit }, '开始同步离线题库…');

  const syncCompiler = () => {
    if (!window.confirm('下载 C++ 离线编译器（约 139 MiB）？建议在 Wi-Fi 下进行。')) return;
    return startSync({ type: 'SYNC_COMPILER' }, '开始下载 C++ 编译器（约 139 MiB）…');
  };

  const stopSync = async () => {
    setActionError('');
    setPendingAction('正在停止同步…');
    try {
      const aborted = await abortSwSync();
      setProg((current) => aborted || isSyncing(current) ? { phase: 'aborted' } : current);
      refresh();
    } catch (error) {
      setActionError(error.message || '无法停止同步');
    } finally {
      setPendingAction('');
    }
  };

  const clearAll = async () => {
    if (!window.confirm('清除全部离线缓存（题库页面 / 静态资源 / 编译器运行时）？已下载的 Pyodide 缓存不受影响。')) return;
    setActionError('');
    setPendingAction('正在停止同步并清理缓存…');
    setCleared(false);
    try {
      await abortSwSync();
      setProg(null);
      for (const name of CACHE_NAMES) await caches.delete(name);
      setCleared(true);
      setMeta(null);
    } catch (error) {
      setActionError(`清理已中止，${error.message || '请稍后重试'}`);
    } finally {
      setPendingAction('');
      refresh();
    }
  };

  const limit = settings.offlineLimit || 100;
  const syncing = isSyncing(prog);
  const result = prog?.phase === 'done' ? syncResult(prog) : null;
  const busy = !!pendingAction;
  const fmtTime = (t) => (t ? new Date(t).toLocaleString('zh-CN', { hour12: false }) : '尚未同步');

  return (
    <div className="space-y-3" data-testid="offline-cache-section">
      <p className="text-muted-foreground/80 text-[11px] leading-relaxed">
        首次访问只保存应用基本资源。点击「同步题库」后保存最近
        <span className="text-foreground font-medium"> {limit} </span>
        场比赛的全部题目页（含译文与公式；100 场通常约 80 MiB）。
        C++ 离线运行时约 139 MiB 需单独下载；Python 在「编程 → 运行时」中下载。
      </p>

      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-muted-foreground mr-1 text-xs">离线保存</span>
        {LIMIT_OPTIONS.map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => setSettings({ offlineLimit: n })}
            aria-pressed={limit === n}
            className={`rounded-md border px-2.5 py-1 text-xs transition-colors ${
              limit === n ? 'border-primary/60 bg-primary/10 text-foreground' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            最近 {n} 场
          </button>
        ))}
      </div>

      <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
        <span>SW：{swActive ? '✓ 运行中' : '首次访问后生效'}</span>
        <span>上次同步：{fmtTime(meta?.lastSyncAt)}</span>
        {refreshing && !meta ? <Skeleton className="h-3 w-40" /> : meta?.contests != null && (
          <span>{meta.failed ? `上次同步失败 ${meta.failed} 项` : `已离线 ${meta.contests} 场 / ${stats?.pages ?? meta.pages} 页`}</span>
        )}
        {refreshing && !stats ? <Skeleton className="h-3 w-52" /> : stats && (
          <span>
            静态资源 {stats.assets} · 编译器 {stats.runtime} · 图片 {stats.imgs}
            {stats.usageMB != null && ` · 占用 ${stats.usageMB} MB${stats.quotaMB ? ` / 配额 ${stats.quotaMB} MB` : ''}`}
          </span>
        )}
      </div>

      {syncing && prog.total > 0 && (
        <div className="space-y-1">
          <div className="bg-border h-1 overflow-hidden rounded-full">
            <div
              className="bg-primary h-full transition-all"
              style={{ width: `${Math.min(100, Math.round((prog.done / prog.total) * 100))}%` }}
            />
          </div>
          <p className="text-muted-foreground text-[11px]">
            {prog.phase === 'compiler'
              ? `正在下载编译器运行时 ${prog.done}/${prog.total}（约 139 MiB）`
              : `正在同步离线题库 ${prog.done}/${prog.total}（新增 ${prog.added}）`}
          </p>
        </div>
      )}
      {prog?.phase === 'error' && <p className="text-[11px] text-red-400">✗ 同步失败：{prog.error}</p>}
      {pendingAction && <p role="status" className="text-muted-foreground text-[11px]">{pendingAction}</p>}
      {actionError && <p className="text-[11px] text-red-400">✗ {actionError}</p>}
      {prog?.phase === 'aborted' && <p className="text-muted-foreground text-[11px]">已中止同步。</p>}
      {result && (
        <p role="status" className={`text-[11px] ${result.ok ? 'text-emerald-500' : 'text-destructive'}`}>
          {result.ok ? '✓' : '✗'} {result.message}
        </p>
      )}
      {cleared && <p className="text-muted-foreground text-[11px]">已清除，下次在线访问将自动重建。</p>}

      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={syncNow}
          disabled={!swActive || syncing || busy}
          className="hover:bg-accent rounded-md border px-2.5 py-1 text-xs text-foreground transition-colors disabled:opacity-50"
        >
          同步题库
        </button>
        <button
          type="button"
          onClick={syncCompiler}
          disabled={!swActive || syncing || busy}
          className="hover:bg-accent rounded-md border px-2.5 py-1 text-xs text-foreground transition-colors disabled:opacity-50"
        >
          下载 C++ 编译器
        </button>
        {syncing && (
          <button type="button" onClick={stopSync} disabled={busy} className="text-muted-foreground rounded-md border px-2.5 py-1 text-xs disabled:opacity-50">
            停止
          </button>
        )}
        <button
          type="button"
          onClick={clearAll}
          disabled={busy}
          className="text-muted-foreground hover:text-foreground rounded-md border px-2.5 py-1 text-xs transition-colors disabled:opacity-50"
        >
          清除离线缓存
        </button>
      </div>
    </div>
  );
}
