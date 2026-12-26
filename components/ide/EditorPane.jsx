"use client";

/**
 * 编辑器组（VS Code 式）：
 *  - 35px 标签栏：活动标签顶部强调色描边、与编辑器同底；未保存显示 ●，悬停变 ×；
 *    中键关闭；右侧「运行」「保存」编辑器标题动作；
 *  - 面包屑（工作区 › 文件）；
 *  - Monaco（components/compiler/CodeEditor，主题 / 诊断 / clang 补全 / AI ghost 链一致）；
 *  - 无打开文件时显示 VS Code 式水印（快捷键提示）。
 * 光标位置经 onCursor 上报给状态栏。
 */

import dynamic from "next/dynamic";
import { Braces, ChevronRight, Expand, ListTree, Maximize, Minimize, Play, Save, Shrink, Square, X } from "lucide-react";
import { ActionButton, FileIcon, SampleBarsIcon } from "@/components/ide/vsc";
import TabList from "@/components/ide/TabList";
import EditorLagNotice from "@/components/compiler/EditorLagNotice";

const CodeEditor = dynamic(() => import("@/components/compiler/CodeEditor"), {
  ssr: false,
  loading: () => <div className="grid h-full place-items-center text-[13px] opacity-60">编辑器加载中…</div>,
});

const MarkdownEditor = dynamic(() => import("@/components/ide/MarkdownEditor"), {
  ssr: false,
  loading: () => <div className="grid h-full place-items-center text-[13px] opacity-60">Markdown 工作台加载中…</div>,
});

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || "");
const MOD = isMac ? "⌘" : "Ctrl+";

function Watermark({ onNewFile }) {
  const rows = [
    ["新建文件", "Alt+N"],
    ["保存", `${MOD}S`],
    ["运行当前文件", "F5"],
    ["运行全部测试", `${MOD}Enter`],
    ["切换终端", `${MOD}J`],
    ["切换左 / 右侧栏", `${MOD}B / ${MOD}⌥B`],
    ["关闭当前标签", isMac ? "⌃W" : "Alt+W"],
    ["全部快捷键", `${MOD}⇧/`],
  ];
  return (
    <div className="grid h-full place-items-center select-none" style={{ background: "var(--vsc-editor)" }}>
      <div className="flex flex-col items-center gap-6">
        <Braces className="size-32 opacity-[0.08]" strokeWidth={1} aria-hidden />
        <dl className="grid grid-cols-[auto_auto] gap-x-3 gap-y-2 text-[13px]">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-right opacity-60">{k}</dt>
              <dd>
                {k === "新建文件" ? (
                  <button type="button" onClick={onNewFile} className="text-[color:var(--vsc-info)] hover:underline">
                    {v}
                  </button>
                ) : (
                  <kbd className="rounded-[3px] border px-1.5 py-px font-sans text-[11px] opacity-80" style={{ borderColor: "var(--vsc-input-border)", background: "var(--vsc-hover)" }}>
                    {v}
                  </kbd>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

export default function EditorPane({
  openPaths,
  files,
  activePath,
  onSelectTab,
  onCloseTab,
  onCloseMany,
  pinnedPath = null,
  onTogglePin,
  tabsPanelOpen = false,
  onToggleTabsPanel,
  code,
  problemKey,
  lang,
  onChange,
  readOnly = false,
  onSave,
  theme,
  diagnostics,
  getCppContext,
  languageService,
  analysisMode,
  monitorLag,
  getAi,
  onAiStatus,
  onCursor,
  isDirty,
  running,
  onRun,
  onStop,
  onShowSamples,
  samplesPanelOpen = false,
  onNewFile,
  onClose,
  wordWrap = true,
  onToggleWordWrap,
  fontSize = 13,
  showRun = true,
  fullscreen,
  pageFullscreen,
  onToggleFullscreen,
  onTogglePageFullscreen,
}) {
  const fileOf = (path) => files.find((f) => f.path === path);
  const active = fileOf(activePath);

  return (
    <section aria-label="代码编辑器" className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden" style={{ background: "var(--vsc-editor)" }}>
      {/* 顶部横排标签栏：始终显示，与左侧「活动标签」栏并存；窄宽下动作区自动换行完整显示 */}
      <div className="flex min-h-[35px] shrink-0 flex-wrap items-stretch border-b" style={{ background: "var(--vsc-tabs)", borderColor: "var(--vsc-border)" }}>
        <div className="flex h-[35px] min-w-[120px] flex-1 items-stretch overflow-hidden">
          <TabList
            openPaths={openPaths}
            files={files}
            activePath={activePath}
            pinnedPath={pinnedPath}
            onSelect={onSelectTab}
            onClose={onCloseTab}
            onCloseMany={onCloseMany}
            onTogglePin={onTogglePin}
            isDirty={isDirty}
          />
        </div>
        {/* 编辑器标题动作 */}
        <div className="ml-auto flex min-h-[35px] max-w-full flex-wrap items-center justify-end gap-0.5 px-2 py-1">
          {onToggleTabsPanel && (
            <ActionButton
              icon={ListTree}
              title={tabsPanelOpen ? "收起活动标签页栏" : "打开活动标签页栏（快速查看全部标签）"}
              onClick={onToggleTabsPanel}
              active={tabsPanelOpen}
            />
          )}
          {showRun && (
            <ActionButton icon={Play} title={running ? "重新运行当前文件 (F5)" : "运行当前文件 (F5)"} onClick={onRun} disabled={!activePath} className="text-[color:var(--vsc-success)]" />
          )}
          {onShowSamples && (
            <ActionButton
              icon={SampleBarsIcon}
              title="打开测试样例"
              onClick={onShowSamples}
              active={samplesPanelOpen}
            />
          )}
          {running && <ActionButton icon={Square} title="停止运行" onClick={onStop} className="text-[color:var(--vsc-error)]" />}
          <ActionButton icon={Save} title={`保存 (${MOD}S)`} onClick={onSave} disabled={!activePath} />
          {onToggleWordWrap && (
            <ActionButton
              icon={Braces}
              title={wordWrap ? "关闭自动换行" : "开启自动换行"}
              onClick={onToggleWordWrap}
              active={wordWrap}
            />
          )}
          {onTogglePageFullscreen && (
            <ActionButton
              icon={pageFullscreen ? Shrink : Expand}
              title={pageFullscreen ? "退出页面内全屏 (Esc)" : "页面内全屏（铺满浏览器窗口）"}
              onClick={onTogglePageFullscreen}
              active={!!pageFullscreen}
            />
          )}
          {onToggleFullscreen && (
            <ActionButton
              icon={fullscreen ? Minimize : Maximize}
              title={fullscreen ? "退出全屏 (Esc / F11)" : "全屏（整个屏幕，F11）"}
              onClick={onToggleFullscreen}
              active={!!fullscreen}
            />
          )}
          {onClose && (
            <ActionButton icon={X} title="关闭 IDE 面板" onClick={onClose} />
          )}
        </div>
      </div>

      {activePath ? (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* 面包屑：单行显示，长路径只截断目录段，文件名优先保留 */}
          <nav aria-label="面包屑" className="flex h-[22px] shrink-0 items-center gap-0.5 overflow-hidden px-3 text-[13px] opacity-80" style={{ background: "var(--vsc-editor)" }}>
            <span className="shrink-0">工作区</span>
            {(() => {
              const parts = activePath.split("/");
              const file = parts.pop();
              const dir = parts.join("/");
              return (
                <>
                  {dir ? (
                    <>
                      <ChevronRight className="size-3.5 shrink-0 opacity-70" strokeWidth={1.5} />
                      <span className="min-w-0 truncate" title={dir}>{dir}</span>
                    </>
                  ) : null}
                  <ChevronRight className="size-3.5 shrink-0 opacity-70" strokeWidth={1.5} />
                  <FileIcon lang={active?.lang} name={file} />
                  <span className="min-w-0 truncate" title={activePath}>{file}</span>
                </>
              );
            })()}
          </nav>
          <div className="relative min-h-0 flex-1" data-language-mode={analysisMode}>
            <EditorLagNotice active={monitorLag} />
            {lang === "markdown" ? (
              <MarkdownEditor
                value={code}
                onChange={onChange}
                readOnly={readOnly}
                filePath={activePath}
                theme={theme}
                diagnostics={diagnostics}
                getAi={getAi}
                onAiStatus={onAiStatus}
                onCursor={onCursor}
              />
            ) : (
              <CodeEditor
                problemKey={problemKey}
                language={lang}
                value={code}
                onChange={onChange}
                readOnly={readOnly}
                wordWrap={wordWrap}
                fontSize={fontSize}
                diagnostics={diagnostics}
                getCppContext={getCppContext}
                languageService={languageService}
                theme={theme}
                getAi={getAi}
                onAiStatus={onAiStatus}
                onReady={(editor) => {
                  const report = () => {
                    const pos = editor.getPosition();
                    const sel = editor.getSelection();
                    const model = editor.getModel();
                    const selLen = sel && model && !sel.isEmpty() ? model.getValueInRange(sel).length : 0;
                    onCursor?.({ line: pos?.lineNumber ?? 1, col: pos?.column ?? 1, sel: selLen });
                  };
                  editor.onDidChangeCursorPosition(report);
                  editor.onDidChangeCursorSelection(report);
                  report();
                }}
              />
            )}
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1">
          <Watermark onNewFile={onNewFile} />
        </div>
      )}
    </section>
  );
}
