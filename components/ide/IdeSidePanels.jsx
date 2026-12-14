"use client";

/**
 * /ide 侧栏的「题面」与「设置」视图。
 *  - 题面：当前文件绑定题目的全量题面，复用站点 StatementBody（对照 / 中英文、
 *    翻译渠道与优先级全部沿用全局设置）+ 时空限制。
 *  - 设置：外观（站点全局主题，一键循环 / 前往完整主题库）、功能块摆放
 *    （样例 / 题面 / 文件 / AI 对话 / 设置 各放左侧还是右侧）、是否显示运行按钮、
 *    编译器（C++ 标准 / 超时）、AI 补全开关（沿用全局 AI 设置），以及全局设置入口。
 */

import Link from "next/link";
import { useMemo, useState } from "react";
import { ExternalLink, FolderOpen, HardDrive, RefreshCw, Settings as SettingsIcon, Trash2 } from "lucide-react";
import StatementBody from "@/components/StatementBody";
import { ThemeToggleButton, useSettings } from "@/components/settings";
import { pairSegments } from "@/lib/statement-segments";
import { allThemes } from "@/lib/themes";
import { CPP_VERSION } from "@/lib/compiler/runtimes";
import CppCompileSettings from "@/components/compiler/CppCompileSettings";
import { MODULES } from "@/components/ide/useWorkbenchLayout";
import { ActionButton, ViewHeader } from "@/components/ide/vsc";
import TabList from "@/components/ide/TabList";
import { Spinner } from "@/components/ui/LoadingOverlay";
import { fileStats, folderOfPath } from "@/lib/ide-bindings.mjs";
import { OUTLINE_KINDS, outlineOf } from "@/lib/ide-outline.mjs";
import { clearAllIdeFiles, clearAllSiteData, clearUiCaches } from "@/lib/data-cleanup";
import { toast } from "@/lib/toast";

/* ---------------- 结构（大纲） ---------------- */

const KIND_ICON = {
  function: "ƒ",
  method: "ƒ",
  class: "C",
  struct: "S",
  enum: "E",
  namespace: "N",
  variable: "v",
  constant: "c",
  macro: "#",
  typedef: "T",
  heading: "H",
  label: "L",
};

/**
 * 「结构」视图：参考 VS Code 的 Outline，列出当前文件的函数 / 变量 /
 * 结构体 / 类 / 命名空间（Markdown 为标题）。点击跳到编辑器对应行。
 */
export function OutlinePanel({ path, lang, code, onJump }) {
  const symbols = useMemo(() => outlineOf(lang, code), [lang, code]);
  return (
    <section aria-label="结构" className="flex h-full min-w-0 flex-col overflow-hidden">
      <ViewHeader title="结构" />
      {!path ? (
        <p className="px-4 py-2 text-[12px] leading-5 opacity-70">打开一个文件后，这里会列出它的函数、变量、结构体等符号。</p>
      ) : symbols.length === 0 ? (
        <p className="px-4 py-2 text-[12px] leading-5 opacity-70">
          这个文件里没有识别到可跳转的符号（结构视图支持 C++、Python 与 Markdown）。
        </p>
      ) : (
        <ul className="min-h-0 flex-1 overflow-auto pb-6 text-[13px]">
          {symbols.map((s, i) => (
            <li key={`${s.line}:${s.col}:${s.name}:${i}`}>
              <button
                type="button"
                onClick={() => onJump?.(s)}
                title={`第 ${s.line} 行 · ${OUTLINE_KINDS[s.kind] ?? s.kind}`}
                className="flex min-h-[22px] w-full items-start gap-1.5 py-[3px] pr-3 text-left hover:bg-[color:var(--vsc-hover)]"
                style={{ paddingLeft: 10 + s.depth * 12 }}
              >
                <span
                  aria-hidden
                  className="mt-px inline-flex w-4 shrink-0 justify-center font-mono text-[10px] leading-4 font-bold"
                  style={{ color: s.kind === "function" || s.kind === "method" ? "var(--vsc-info)" : "var(--vsc-fg-muted)" }}
                >
                  {KIND_ICON[s.kind] ?? "·"}
                </span>
                <span className="min-w-0 flex-1 break-words">{s.name}</span>
                <span className="shrink-0 text-[10px] tabular-nums opacity-50">{s.line}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/* ---------------- 活动标签页 ---------------- */

/**
 * 「活动标签」视图（默认在左侧「结构」栏右侧）：
 * 竖排快速查看与切换全部已打开的标签页，与顶部横排标签栏并存。
 */
export function ActiveTabsPanel({
  openPaths = [],
  files = [],
  activePath = null,
  pinnedPath = null,
  isDirty,
  onSelect,
  onClose,
  onCloseMany,
  onTogglePin,
  onOpenFiles,
}) {
  return (
    <section aria-label="活动标签页" className="flex h-full min-w-0 flex-col overflow-hidden">
      <ViewHeader
        title="活动标签页"
        actions={
          openPaths.length > 0 ? (
            <ActionButton
              icon={Trash2}
              title="关闭全部标签"
              onClick={() => onCloseMany?.(activePath ?? openPaths[0], "all")}
            />
          ) : null
        }
      />
      {openPaths.length === 0 ? (
        <div className="px-4 py-2 text-[12px] leading-5 opacity-75">
          <p>当前没有打开的活动标签页。</p>
          {onOpenFiles && (
            <button type="button" onClick={onOpenFiles} className="mt-1 text-[color:var(--vsc-info)] hover:underline">
              前往文件管理打开文件
            </button>
          )}
        </div>
      ) : (
        <TabList
          openPaths={openPaths}
          files={files}
          activePath={activePath}
          pinnedPath={pinnedPath}
          onSelect={onSelect}
          onClose={onClose}
          onCloseMany={onCloseMany}
          onTogglePin={onTogglePin}
          isDirty={isDirty}
          orientation="vertical"
          className="min-h-0 flex-1 pb-6"
        />
      )}
    </section>
  );
}

/* ---------------- 详情（合并至设置顶部） ---------------- */

function fmtTime(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return "—";
  const d = new Date(n);
  const pad = (x) => String(x).padStart(2, "0");
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function fmtBytes(n) {
  const v = Number(n) || 0;
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`;
  return `${(v / 1024 / 1024).toFixed(2)} MB`;
}

/** 选中文件 / 文件夹（或当前打开文件）的详细信息内容块。 */
export function DetailsContent({ selection, activeFile = null, files = [], folders = [] }) {
  const target = selection || (activeFile ? { path: activeFile.path, type: "file" } : null);
  if (!target) {
    return (
      <p className="text-[12px] leading-5 opacity-70">
        在文件管理里选中一个文件或文件夹，或打开一个文件，这里会显示它的创建时间、最后编辑时间、大小与行数。
      </p>
    );
  }
  const isDir = target.type === "dir";
  // folders 允许传路径数组或 IndexedDB 记录（{path, createdAt, updatedAt}），统一成记录再查。
  const folderRecs = folders.map((f) => (typeof f === "string" ? { path: f } : f)).filter((f) => f && f.path);
  const dir = isDir ? target.path : folderOfPath(target.path);
  const under = isDir
    ? files.filter((f) => f.path === target.path || f.path.startsWith(`${target.path}/`))
    : files.filter((f) => f.path === target.path);
  const subFolders = isDir
    ? folderRecs.filter((r) => r.path === target.path || r.path.startsWith(`${target.path}/`))
    : [];
  const stats = under.reduce(
    (acc, f) => {
      const s = fileStats(f.content);
      return { bytes: acc.bytes + s.bytes, lines: acc.lines + s.lines };
    },
    { bytes: 0, lines: 0 },
  );
  const createdAt = under.reduce((min, f) => (f.createdAt && (!min || f.createdAt < min) ? f.createdAt : min), 0);
  const updatedAt = under.reduce((max, f) => Math.max(max, Number(f.updatedAt) || 0), 0);
  const folderRec = isDir ? folderRecs.find((r) => r.path === target.path) : null;

  const rows = [
    ["路径", target.path],
    ["类型", isDir ? "文件夹" : under[0]?.lang ? `文件 · ${under[0].lang}` : "文件"],
    ["创建时间", fmtTime(folderRec?.createdAt ?? createdAt)],
    ["最后编辑", fmtTime(folderRec?.updatedAt ?? updatedAt)],
    ["大小", fmtBytes(stats.bytes)],
    ["行数", String(stats.lines)],
    ...(isDir
      ? [
          ["文件数", String(under.length)],
          ["子文件夹", String(Math.max(0, subFolders.length - 1))],
        ]
      : [["所在目录", dir || "（根目录）"]]),
  ];

  return (
    <div aria-label="详情">
      <h4 className="mb-1.5 text-[13px] font-semibold break-words">{target.path.split("/").pop()}</h4>
      <dl className="space-y-1 text-[12px]">
        {rows.map(([k, v]) => (
          <div key={k} className="flex gap-2">
            <dt className="w-[4.5rem] shrink-0 opacity-60">{k}</dt>
            <dd className="min-w-0 flex-1 break-all tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function DetailsPanel({ selection, activeFile = null, files = [], folders = [] }) {
  return (
    <section aria-label="详情" className="flex h-full min-w-0 flex-col overflow-hidden">
      <ViewHeader title="详情" />
      <div className="min-h-0 flex-1 overflow-auto px-4 pb-6">
        <DetailsContent selection={selection} activeFile={activeFile} files={files} folders={folders} />
      </div>
    </section>
  );
}

/* ---------------- 题面 ---------------- */

export function StatementPanel({ problem, loading, onGoSamples }) {
  const segments = useMemo(
    () => (problem?.statementMd ? pairSegments(problem.statementMd, problem.statementZhMd) : []),
    [problem],
  );
  return (
    <section aria-label="题面" className="flex h-full min-w-0 flex-col overflow-hidden">
      <ViewHeader
        title="题面"
        actions={
          problem?.platform && problem.platform !== "private" && problem.id ? (
            <Link
              href={`/problems/${problem.platform}/${encodeURIComponent(problem.id)}`}
              target="_blank"
              title="在题目页打开"
              className="inline-flex h-[22px] items-center gap-1 rounded-[5px] px-1.5 text-[12px] hover:bg-[color:var(--vsc-statusbar-hover)]"
            >
              题目页 <ExternalLink className="size-3.5" strokeWidth={1.5} />
            </Link>
          ) : null
        }
      />
      <div className="min-h-0 flex-1 overflow-auto px-4 pb-6">
        {loading ? (
          <p className="flex items-center gap-2 py-2 text-[12px] opacity-75">
            <Spinner className="size-3" /> 题面加载中…
          </p>
        ) : !problem ? (
          <div className="py-2 text-[12px] leading-5 opacity-75">
            <p>当前文件还没有绑定题目。</p>
            <p className="mt-1">
              在
              <button type="button" onClick={onGoSamples} className="mx-1 text-[color:var(--vsc-info)] hover:underline">
                样例
              </button>
              中搜索题库导入样例，题面会同时出现在这里。
            </p>
          </div>
        ) : (
          <>
            <h3 className="text-[15px] leading-6 font-semibold">
              <span className="mr-1.5 font-mono text-[12px] opacity-70">{problem.id}</span>
              {problem.titleZh || problem.title}
            </h3>
            <p className="mt-0.5 mb-3 text-[12px] opacity-70">
              {problem.platform}
              {problem.timeLimitMs ? ` · 时间 ${problem.timeLimitMs / 1000}s` : ""}
              {problem.memoryLimitMb ? ` · 内存 ${problem.memoryLimitMb}MB` : ""}
            </p>
            {problem.statementMd ? (
              <div className="text-[13px]">
                <StatementBody
                  code={problem.id}
                  platform={problem.platform}
                  segments={segments}
                  title={problem.title}
                  titleZh={problem.titleZh}
                  zhModel={problem.translateModel}
                  offlineOnly={problem.platform === "private"}
                />
              </div>
            ) : (
              <p className="text-[12px] opacity-75">该题题面尚未抓取，可前往题目页查看原题。</p>
            )}
          </>
        )}
      </div>
    </section>
  );
}

/* ---------------- 设置 ---------------- */

function Row({ label, hint, children }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1.5">
      <div className="min-w-0">
        <div className="text-[13px]">{label}</div>
        {hint && <div className="mt-0.5 text-[11px] leading-4 opacity-60">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function Seg({ value, options, onChange, disabled }) {
  return (
    <div className="inline-flex overflow-hidden rounded-md border text-[12px]" style={{ borderColor: "var(--vsc-input-border)" }}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          disabled={disabled}
          onClick={() => onChange(o.value)}
          aria-pressed={value === o.value}
          className="h-6 px-2.5 disabled:opacity-50"
          style={
            value === o.value
              ? { background: "var(--vsc-accent)", color: "var(--vsc-accent-fg)", fontWeight: 600 }
              : { background: "transparent", color: "var(--vsc-fg-muted)" }
          }
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Switch({ checked, onChange, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className="relative h-5 w-9 rounded-full transition-colors"
      style={{ background: checked ? "var(--vsc-accent)" : "var(--vsc-input-border)" }}
    >
      <span
        className="absolute top-0.5 size-4 rounded-full shadow transition-[left]"
        style={{ left: checked ? 18 : 2, background: checked ? "var(--vsc-accent-fg)" : "var(--vsc-fg-muted)" }}
      />
    </button>
  );
}

function Group({ title, children }) {
  return (
    <div className="border-b px-4 py-2.5" style={{ borderColor: "var(--vsc-border)" }}>
      <h3 className="mb-1 text-[11px] font-semibold tracking-wide uppercase opacity-70">{title}</h3>
      {children}
    </div>
  );
}

const IDE_CLEANUP_TABS = [
  { id: "ui", label: "缓存 UI", icon: RefreshCw },
  { id: "ide", label: "IDE 文件", icon: FolderOpen },
  { id: "all", label: "全部数据", icon: HardDrive },
];

export function IdeSettingsPanel({
  layout,
  onAssign,
  onPatch,
  cp,
  onCp,
  ai,
  onAi,
  selection = null,
  activeFile = null,
  files = [],
  folders = [],
}) {
  const { settings, customThemes } = useSettings();
  const [cleanupTab, setCleanupTab] = useState("ui");
  const [cleaning, setCleaning] = useState(false);
  const theme = allThemes(customThemes).find((t) => t.id === settings.theme);
  const leftCount = MODULES.filter((m) => layout.assign[m.id] === "left").length;
  const rightCount = MODULES.length - leftCount;

  const runCleanup = async (kind) => {
    if (cleaning) return;
    if (kind === "ui") {
      if (!window.confirm("清除全部页面与静态资源缓存 UI，并重新加载最新版本？（保留设置、IDE 文件与编译器运行时）")) return;
      setCleaning(true);
      try {
        await clearUiCaches();
        toast.success("已清除缓存 UI，正在加载最新版本…");
        window.location.reload();
      } catch (e) {
        toast.error(`清除失败：${e.message}`);
        setCleaning(false);
      }
      return;
    }
    if (kind === "ide") {
      if (!window.confirm(`确定清除全部 IDE 内文件（当前 ${files.length} 个文件）及标签/样例绑定？此操作不可撤销。`)) return;
      setCleaning(true);
      try {
        await clearAllIdeFiles();
        toast.success("已清除全部 IDE 内文件");
      } catch (e) {
        toast.error(`清除失败：${e.message}`);
      } finally {
        setCleaning(false);
      }
      return;
    }
    if (!window.confirm("确定一键清除本站全部本机数据（含所有设置、AI Key、IDE 文件、对话记录与离线缓存）？此操作不可撤销。")) return;
    setCleaning(true);
    try {
      await clearAllSiteData();
      window.location.reload();
    } catch (e) {
      toast.error(`清除失败：${e.message}`);
      setCleaning(false);
    }
  };

  return (
    <section aria-label="IDE 设置" className="flex h-full min-w-0 flex-col overflow-hidden">
      <ViewHeader title="设置" />
      <div className="min-h-0 flex-1 overflow-auto pb-6">
        <Group title="详情">
          <DetailsContent selection={selection} activeFile={activeFile} files={files} folders={folders} />
        </Group>

        <Group title="外观">
          <Row label="界面主题" hint={`当前：${theme?.label ?? settings.theme} · 与全站外观设置同步`}>
            <span className="flex items-center gap-1.5">
              <ThemeToggleButton />
              <Link href="/settings#appearance" className="text-[12px] text-[color:var(--vsc-info)] hover:underline">
                主题库
              </Link>
            </span>
          </Row>
        </Group>

        <Group title="快捷键">
          <p className="mb-1 text-[11px] leading-4 opacity-60">
            焦点在 IDE 内时接管 VS Code 风格按键；关闭后浏览器默认行为回归（编辑器自身的撤销 / 查找不受影响）。
          </p>
          <Row label="接管 IDE 快捷键" hint="⌘/Ctrl+S、⌘/Ctrl+P、⌘/Ctrl+B、⌘/Ctrl+`、⇧⌘E、⌥⌘= 等；完整列表按 ⇧⌘/ 查看">
            <Switch
              checked={cp.keymap !== false}
              onChange={(v) => onCp({ keymap: v })}
              label="接管 IDE 快捷键"
            />
          </Row>
          <Row label="编辑器字号" hint="也可用 ⌥⌘= / ⌥⌘- / ⌥⌘0 调整（10–24 px）">
            <input
              type="number"
              min="10"
              max="24"
              aria-label="编辑器字号"
              value={cp.editorFontSize ?? 13}
              onChange={(e) => onCp({ editorFontSize: Math.min(24, Math.max(10, Number(e.target.value) || 13)) })}
              className="vsc-input w-16 text-[12px]"
            />
          </Row>
        </Group>

        <Group title="状态栏">
          <p className="mb-1 text-[11px] leading-4 opacity-60">控制底部状态栏展示项（默认隐藏，保持界面简洁）。</p>
          <Row label="字符统计" hint="显示当前光标行列、选中字数、总字符数与缩进">
            <Switch
              checked={!!cp.statusShowCharStats}
              onChange={(v) => onCp({ statusShowCharStats: v })}
              label="显示字符统计"
            />
          </Row>
          <Row label="文件编码" hint="显示当前文件编码（UTF-8）">
            <Switch
              checked={!!cp.statusShowEncoding}
              onChange={(v) => onCp({ statusShowEncoding: v })}
              label="显示文件编码"
            />
          </Row>
          <Row label="语言与版本" hint="显示当前语言模式与 C++ 标准 / Python 版本">
            <Switch
              checked={!!cp.statusShowLangVersion}
              onChange={(v) => onCp({ statusShowLangVersion: v })}
              label="显示语言与版本"
            />
          </Row>
        </Group>

        <Group title="功能块摆放">
          <p className="mb-1 text-[11px] leading-4 opacity-60">每个功能块放在左侧栏还是右侧栏；同侧多个功能块以标签切换。</p>
          {MODULES.map((m) => {
            const side = layout.assign[m.id];
            return (
              <Row key={m.id} label={m.label}>
                <Seg
                  value={side}
                  onChange={(v) => onAssign(m.id, v)}
                  options={[
                    { value: "left", label: "左侧" },
                    { value: "right", label: "右侧" },
                  ]}
                />
              </Row>
            );
          })}
          <p className="mt-1 text-[11px] opacity-60">
            左侧 {leftCount} 个 · 右侧 {rightCount} 个
          </p>
        </Group>

        <Group title="编辑器">
          <Row label="语言服务模式" hint="增强模式提供类型检查、语义补全和函数签名。">
            <select aria-label="语言服务模式" value={cp.languageMode} onChange={(event) => onCp({ languageMode: event.target.value })} className="vsc-input !h-6 !w-auto !text-[12px]">
              <option value="enhanced">增强模式（默认）</option>
              <option value="light">轻量模式</option>
            </select>
          </Row>
          <Row label="自动检查代码" hint="停止输入后检查当前文件。关闭可减少后台编译。">
            <Switch checked={cp.autoCheck} onChange={(enabled) => onCp({ autoCheck: enabled })} label="自动检查代码" />
          </Row>
          <Row label="显示运行按钮" hint="编辑器标签栏右侧的「运行 / 停止」按钮（F5 始终可用）">
            <Switch checked={layout.showRun} onChange={(v) => onPatch({ showRun: v })} label="显示运行按钮" />
          </Row>
          <Row label="AI 代码补全" hint={ai?.enabled ? "沿用全局 AI 补全设置（服务商 / 模型 / 触发方式）" : "需先在全局设置中接入补全服务"}>
            <Switch checked={!!ai?.enabled} onChange={(v) => onAi({ enabled: v })} label="AI 代码补全" />
          </Row>
        </Group>

        <Group title="编译运行">
          <Row label="C++ 标准">
            <select
              aria-label="C++ 标准"
              value={cp.cppStd}
              onChange={(e) => onCp({ cppStd: e.target.value })}
              className="vsc-input !h-6 !w-auto !text-[12px]"
            >
              {CPP_VERSION.stds.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </Row>
          <CppCompileSettings
            cp={cp}
            onChange={onCp}
            Row={Row}
            Switch={Switch}
            selectClassName="vsc-input !h-6 !w-auto !text-[12px]"
          />
          <Row label="单次运行超时（秒）">
            <input
              type="number"
              min={1}
              max={120}
              value={cp.timeoutSec}
              onChange={(e) => onCp({ timeoutSec: Number(e.target.value) })}
              className="vsc-input !h-6 !w-16 !text-[12px]"
            />
          </Row>
        </Group>

        <Group title="数据清理">
          <div className="mb-2 flex gap-1" role="tablist" aria-label="IDE 数据清理子界面">
            {IDE_CLEANUP_TABS.map((t) => {
              const Icon = t.icon;
              const on = cleanupTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => setCleanupTab(t.id)}
                  className="inline-flex flex-1 items-center justify-center gap-1 rounded-[4px] border px-1.5 py-1 text-[11px]"
                  style={
                    on
                      ? { background: "var(--vsc-accent)", color: "var(--vsc-accent-fg)", borderColor: "transparent", fontWeight: 600 }
                      : { background: "transparent", color: "var(--vsc-fg-muted)", borderColor: "var(--vsc-input-border)" }
                  }
                >
                  <Icon className="size-3 shrink-0" strokeWidth={1.6} />
                  <span className="truncate">{t.label}</span>
                </button>
              );
            })}
          </div>
          {cleanupTab === "ui" && (
            <div className="space-y-2 text-[11.5px] leading-4">
              <p className="opacity-75">清除页面、应用壳与静态资源缓存并刷新 Service Worker，确保加载最新界面版本（保留设置、IDE 文件与编译器运行时）。</p>
              <button type="button" disabled={cleaning} onClick={() => runCleanup("ui")} className="vsc-btn w-full">
                一键清除全部缓存 UI
              </button>
            </div>
          )}
          {cleanupTab === "ide" && (
            <div className="space-y-2 text-[11.5px] leading-4">
              <p className="opacity-75">清空 IDE 工作区全部文件（当前 {files.length} 个）、文件夹、样例绑定与打开标签，不影响全站设置与 AI Key。</p>
              <button
                type="button"
                disabled={cleaning}
                onClick={() => runCleanup("ide")}
                className="vsc-btn vsc-btn-secondary w-full !border-red-500/40 !text-[color:var(--vsc-error)]"
              >
                清除全部 IDE 内文件
              </button>
            </div>
          )}
          {cleanupTab === "all" && (
            <div className="space-y-2 text-[11.5px] leading-4">
              <p className="opacity-75">清空本站全部本机数据（所有设置、AI 配置、IDE 文件、对话、模拟赛、历史记录与离线缓存）并恢复初始状态。</p>
              <button
                type="button"
                disabled={cleaning}
                onClick={() => runCleanup("all")}
                className="vsc-btn vsc-btn-secondary w-full !border-red-500/40 !text-[color:var(--vsc-error)]"
              >
                一键清除全部数据
              </button>
            </div>
          )}
        </Group>

        <div className="px-4 py-3">
          <Link href="/settings#data" className="vsc-btn vsc-btn-secondary w-full">
            <SettingsIcon className="size-3.5" /> 打开全局设置（数据清理 / 主题 / AI）
          </Link>
        </div>
      </div>
    </section>
  );
}
