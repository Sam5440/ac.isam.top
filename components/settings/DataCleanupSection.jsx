'use client';

/**
 * 设置页「离线与数据」中的分级数据清理面板（三个独立子界面）：
 *  1. 清除全部缓存 UI（确保加载最新版本，保留用户设置 / IDE 文件 / 编译器运行时）
 *  2. 清除全部 IDE 内文件（清空工作区文件、文件夹、样例绑定与打开标签）
 *  3. 一键清除全部数据（清空全部本地存储、IndexedDB、Cache Storage 与 SW，恢复初始状态）
 */

import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, FolderX, RefreshCw, ShieldAlert, Trash2 } from 'lucide-react';

import { Group, Pad, SmallButton } from '@/components/settings/controls';
import {
  clearAllIdeFiles,
  clearAllSiteData,
  clearUiCaches,
  inspectCleanupStats,
} from '@/lib/data-cleanup';
import { toast } from '@/lib/toast';

const SUBVIEWS = [
  { id: 'ui', label: '清除缓存 UI', icon: RefreshCw, badge: '推荐更新用' },
  { id: 'ide', label: '清除 IDE 文件', icon: FolderX, badge: '工作区' },
  { id: 'all', label: '清除全部数据', icon: Trash2, badge: '恢复初始' },
];

export default function DataCleanupSection() {
  const [tab, setTab] = useState('ui');
  const [stats, setStats] = useState(null);
  const [busy, setBusy] = useState(false);
  const [doneMsg, setDoneMsg] = useState('');

  const refresh = useCallback(async () => {
    const s = await inspectCleanupStats();
    setStats(s);
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const handleClearUi = async () => {
    if (busy) return;
    if (!window.confirm('清除全部页面、应用壳与静态资源缓存 UI，并刷新以加载最新版本？（保留所有设置、IDE 文件与编译器运行时）')) return;
    setBusy(true);
    setDoneMsg('');
    try {
      await clearUiCaches();
      toast.success('已清除全部缓存 UI，正在刷新加载最新版本…');
      window.location.reload();
    } catch (e) {
      toast.error(`清除缓存失败：${e.message || '未知错误'}`);
      setBusy(false);
    }
  };

  const handleClearIde = async () => {
    if (busy) return;
    const countHint = stats ? `（当前共 ${stats.ideFiles} 个文件、${stats.ideFolders} 个文件夹）` : '';
    if (!window.confirm(`确定清除全部 IDE 内文件${countHint}、样例绑定与已打开标签？此操作不可撤销。`)) return;
    setBusy(true);
    setDoneMsg('');
    try {
      await clearAllIdeFiles();
      await refresh();
      setDoneMsg('已清空全部 IDE 内文件、样例绑定与标签记录，全站设置和 AI Key 已保留。');
      toast.success('已清除全部 IDE 内文件');
    } catch (e) {
      toast.error(`清除 IDE 文件失败：${e.message || '未知错误'}`);
    } finally {
      setBusy(false);
    }
  };

  const handleClearAll = async () => {
    if (busy) return;
    if (!window.confirm('确定一键清除本站全部本机数据（包含全部设置、AI 服务商与 Key、IDE 文件、对话记录、模拟赛、浏览历史、翻译缓存与离线题库/运行时）？此操作不可撤销。')) return;
    setBusy(true);
    setDoneMsg('');
    try {
      await clearAllSiteData();
      toast.success('已清除全部数据，正在重新加载…');
      window.location.reload();
    } catch (e) {
      toast.error(`清除全部数据失败：${e.message || '未知错误'}`);
      setBusy(false);
    }
  };

  return (
    <Group
      title="数据与缓存清理"
      desc="按场景拆分为三个独立子界面：仅更新界面缓存、仅清空 IDE 文件、或彻底重置全部本机数据。"
    >
      <Pad className="space-y-4">
        <div
          role="tablist"
          aria-label="数据清理子界面"
          className="grid grid-cols-1 gap-2 sm:grid-cols-3"
        >
          {SUBVIEWS.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setTab(item.id);
                  setDoneMsg('');
                }}
                className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left transition-colors ${
                  active
                    ? 'border-primary bg-primary/10 text-foreground'
                    : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                }`}
              >
                <Icon className="size-4 shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-medium">{item.label}</span>
                  <span className="text-muted-foreground block text-[10.5px]">{item.badge}</span>
                </span>
              </button>
            );
          })}
        </div>

        {tab === 'ui' && (
          <div role="tabpanel" aria-label="清除全部缓存 UI" className="space-y-3 rounded-lg border border-dashed p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-[13px] font-semibold">一键清除全部缓存 UI（确保更新版本）</h4>
                <p className="text-muted-foreground mt-0.5 text-[11px] leading-relaxed">
                  遇到旧版界面残留或希望立即切换到最新部署版本时使用。会清理所有页面与静态脚本缓存并重建 Service Worker。
                </p>
              </div>
              {stats && (
                <span className="text-muted-foreground rounded-md border px-2 py-0.5 text-[11px] tabular-nums">
                  当前 UI 缓存桶：{stats.uiCaches} 个
                </span>
              )}
            </div>
            <div className="grid gap-2 text-[11px] sm:grid-cols-2">
              <div className="rounded-md border bg-background/60 p-2.5">
                <p className="font-medium text-foreground">将会清除</p>
                <ul className="text-muted-foreground mt-1 list-disc space-y-0.5 pl-4">
                  <li>页面 HTML 与 RSC 缓存（ac-pages）</li>
                  <li>应用外壳与静态脚本/样式（ac-shell / ac-assets）</li>
                  <li>题面图片缓存（ac-imgs）与旧版 Service Worker</li>
                </ul>
              </div>
              <div className="rounded-md border bg-background/60 p-2.5">
                <p className="font-medium text-emerald-500">将会保留</p>
                <ul className="text-muted-foreground mt-1 list-disc space-y-0.5 pl-4">
                  <li>全部站点设置、外观主题与 AI Key</li>
                  <li>IDE 工作区全部代码文件、样例与对话记录</li>
                  <li>已下载的 C++ / Python 编译器运行时</li>
                </ul>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <SmallButton tone="primary" disabled={busy} onClick={handleClearUi}>
                <RefreshCw className={`size-3.5 ${busy ? 'animate-spin' : ''}`} />
                {busy ? '正在清理并刷新…' : '一键清除全部缓存 UI 并更新'}
              </SmallButton>
            </div>
          </div>
        )}

        {tab === 'ide' && (
          <div role="tabpanel" aria-label="清除全部 IDE 内文件" className="space-y-3 rounded-lg border border-dashed p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-[13px] font-semibold">清除全部 IDE 内文件</h4>
                <p className="text-muted-foreground mt-0.5 text-[11px] leading-relaxed">
                  清空浏览器本地 IDE 工作区中的所有代码文件、Markdown 存档与文件夹，重置打开标签和样例绑定。
                </p>
              </div>
              {stats && (
                <span className="text-muted-foreground rounded-md border px-2 py-0.5 text-[11px] tabular-nums">
                  {stats.ideFiles} 个文件 · {stats.ideFolders} 个文件夹
                </span>
              )}
            </div>
            <div className="grid gap-2 text-[11px] sm:grid-cols-2">
              <div className="rounded-md border bg-background/60 p-2.5">
                <p className="font-medium text-red-400">将会清除</p>
                <ul className="text-muted-foreground mt-1 list-disc space-y-0.5 pl-4">
                  <li>IDE 工作区全部文件与文件夹（IndexedDB）</li>
                  <li>每个文件绑定的题目样例与已打开标签列表</li>
                  <li>文件树展开记录与快速打开最近文件列表</li>
                </ul>
              </div>
              <div className="rounded-md border bg-background/60 p-2.5">
                <p className="font-medium text-emerald-500">将会保留</p>
                <ul className="text-muted-foreground mt-1 list-disc space-y-0.5 pl-4">
                  <li>全站设置、自定义主题、AI 服务商与 API Key</li>
                  <li>浏览历史、模拟赛数据与翻译缓存</li>
                  <li>离线题库与编译器运行时缓存</li>
                </ul>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <SmallButton tone="danger" disabled={busy} onClick={handleClearIde}>
                <FolderX className="size-3.5" />
                {busy ? '正在清除…' : '清除全部 IDE 内文件'}
              </SmallButton>
            </div>
          </div>
        )}

        {tab === 'all' && (
          <div role="tabpanel" aria-label="一键清除全部数据" className="space-y-3 rounded-lg border border-dashed border-red-500/40 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-start gap-2">
                <ShieldAlert className="mt-0.5 size-4 shrink-0 text-red-400" />
                <div>
                  <h4 className="text-[13px] font-semibold text-red-400">一键清除全部数据</h4>
                  <p className="text-muted-foreground mt-0.5 text-[11px] leading-relaxed">
                    彻底清空本站保存在当前浏览器的全部数据并恢复出厂状态；建议执行前先在上方「设置备份」导出配置。
                  </p>
                </div>
              </div>
              {stats && (
                <span className="text-muted-foreground rounded-md border px-2 py-0.5 text-[11px] tabular-nums">
                  {stats.localStorageKeys} 项存储 · {stats.allCaches} 个缓存桶
                  {stats.usageMB != null ? ` · 约 ${stats.usageMB} MB` : ''}
                </span>
              )}
            </div>
            <div className="rounded-md border border-red-500/30 bg-red-500/5 p-2.5 text-[11px]">
              <p className="font-medium text-red-400">将不可逆地删除以下全部本机数据：</p>
              <ul className="text-muted-foreground mt-1 list-disc space-y-0.5 pl-4">
                <li>全部站点设置、首页布局、外观与自定义主题、AI 服务商与 API Key</li>
                <li>全部 IDE 工作区文件、样例绑定、代码草稿与 AI 对话记录</li>
                <li>浏览历史、模拟赛记录、私有化免密记录与实时翻译缓存</li>
                <li>离线题库、静态缓存、Service Worker 与已下载的编译器运行时</li>
              </ul>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <SmallButton tone="danger" disabled={busy} onClick={handleClearAll}>
                <Trash2 className="size-3.5" />
                {busy ? '正在清空…' : '一键清除全部数据并重置'}
              </SmallButton>
            </div>
          </div>
        )}

        {doneMsg && (
          <p className="flex items-center gap-1.5 text-xs text-emerald-500">
            <CheckCircle2 className="size-3.5 shrink-0" />
            <span>{doneMsg}</span>
          </p>
        )}
      </Pad>
    </Group>
  );
}
