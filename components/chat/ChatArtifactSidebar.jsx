'use client';

import hljs from 'highlight.js/lib/common';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CodeXml, Copy, Download, ExternalLink, PanelRightClose, Play, RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { buildHtmlPreviewDoc } from '@/lib/chat-artifacts.mjs';
import { toast } from '@/lib/toast';
import { IconButton } from './ChatWindow';
import { downloadArtifact, openArtifactWindow } from './artifact-actions';
import useDocumentDark from './useDocumentDark';

async function copyCode(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success('已复制代码');
  } catch {
    toast.error('复制失败，请选择文字手动复制');
  }
}

export default function ChatArtifactSidebar({ artifacts, streaming, onRun, onClose }) {
  const items = artifacts?.items || [];
  const defaultIndex = artifacts?.defaultIndex ?? -1;
  const messageIndex = artifacts?.messageIndex ?? -1;
  const hasHtml = Boolean(artifacts?.hasHtml);

  const [selectedId, setSelectedId] = useState(() => items[defaultIndex]?.id || items[0]?.id || '');
  const [tab, setTab] = useState('preview');
  const [refreshKey, setRefreshKey] = useState(0);
  const isDark = useDocumentDark();

  const prevMsgIdx = useRef(messageIndex);
  const prevHasHtml = useRef(hasHtml);

  useEffect(() => {
    const defaultItem = items[defaultIndex] || items[0] || null;
    const msgChanged = prevMsgIdx.current !== messageIndex;
    const htmlArrived = !prevHasHtml.current && hasHtml;
    prevMsgIdx.current = messageIndex;
    prevHasHtml.current = hasHtml;

    if (!items.length) {
      if (selectedId) setSelectedId('');
      return;
    }

    const exists = items.some((item) => item.id === selectedId);
    if (msgChanged || htmlArrived || !exists) {
      setSelectedId(defaultItem?.id || '');
      if (defaultItem?.isHtml) setTab('preview');
    }
  }, [items, defaultIndex, messageIndex, hasHtml, selectedId]);

  const activeItem = items.find((item) => item.id === selectedId) || items[defaultIndex] || items[0] || null;
  const showPreview = Boolean(activeItem?.isHtml && tab === 'preview');

  const highlightedHtml = useMemo(() => {
    if (!activeItem) return null;
    const lang = activeItem.language;
    if (!lang || !hljs.getLanguage(lang)) return null;
    try {
      return hljs.highlight(activeItem.code, { language: lang }).value;
    } catch {
      return null;
    }
  }, [activeItem]);

  const previewDoc = useMemo(() => {
    if (!activeItem?.isHtml) return '';
    return buildHtmlPreviewDoc(activeItem.code, { dark: isDark });
  }, [activeItem, isDark]);

  const title = !activeItem ? '代码与预览' : activeItem.isHtml ? 'HTML 预览' : '代码视图';

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b px-3 py-2">
        <span className="truncate text-xs font-semibold">{title}</span>
        <span className="min-w-0 flex-1" />
        {activeItem?.isHtml && (
          <div role="group" aria-label="视图模式" className="bg-muted inline-flex shrink-0 rounded-lg p-0.5">
            {[
              ['preview', '预览'],
              ['source', '源码'],
            ].map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                aria-pressed={tab === mode}
                onClick={() => setTab(mode)}
                className="text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors aria-pressed:shadow-xs"
              >
                {label}
              </button>
            ))}
          </div>
        )}
        {showPreview && (activeItem.closed || !streaming) && (
          <IconButton
            label="刷新预览"
            icon={RotateCw}
            className="size-7"
            onClick={() => setRefreshKey((key) => key + 1)}
          />
        )}
        {activeItem?.isHtml && (
          <IconButton
            label="在新窗口打开网页"
            icon={ExternalLink}
            className="size-7"
            onClick={() => openArtifactWindow(activeItem.code, { dark: isDark })}
          />
        )}
        {activeItem?.isHtml && (
          <IconButton
            label="下载网页文件"
            icon={Download}
            className="size-7"
            onClick={() => downloadArtifact(activeItem.code, { dark: isDark })}
          />
        )}
        {activeItem && (
          <IconButton
            label="复制代码"
            icon={Copy}
            className="size-7"
            onClick={() => copyCode(activeItem.code)}
          />
        )}
        {activeItem?.runnableLang && onRun && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 gap-1 px-2 text-xs"
            onClick={() => onRun({ code: activeItem.code, language: activeItem.runnableLang })}
          >
            <Play className="size-3" />
            <span>试跑</span>
          </Button>
        )}
        <IconButton label="折叠右侧栏" icon={PanelRightClose} className="size-7" onClick={onClose} />
      </div>

      {items.length > 1 && (
        <div role="tablist" aria-label="代码块列表" className="flex shrink-0 items-center gap-1 overflow-x-auto border-b px-3 py-1.5">
          {items.map((item) => {
            const active = item.id === activeItem?.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setSelectedId(item.id);
                  if (item.isHtml) setTab('preview');
                }}
                className={`shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                  active
                    ? 'border-primary/40 bg-primary/10 text-primary'
                    : 'border-transparent text-muted-foreground hover:bg-accent hover:text-foreground'
                }`}
              >
                {item.label} #{item.index + 1}
              </button>
            );
          })}
        </div>
      )}

      {!activeItem ? (
        <div className="text-muted-foreground flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
          <CodeXml className="size-7 opacity-40" />
          <p className="text-xs leading-relaxed">最后一次对话中暂无代码或 HTML</p>
        </div>
      ) : showPreview ? (
        !activeItem.closed && streaming ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div role="status" className="text-muted-foreground bg-muted/40 shrink-0 border-b px-3 py-1.5 text-xs">
              正在生成 HTML，完成后自动渲染预览…
            </div>
            <div className="min-h-0 flex-1 overflow-auto p-3">
              <pre className="code-block overflow-x-auto rounded-xl border p-3 font-mono text-xs leading-relaxed" data-lang={activeItem.language}>
                <code data-hl="1" className="hljs">{activeItem.code}</code>
              </pre>
            </div>
          </div>
        ) : (
          <iframe
            key={`${activeItem.id}-${refreshKey}`}
            title="HTML 渲染预览"
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            srcDoc={previewDoc}
            className="min-h-0 w-full flex-1 border-0 bg-white"
          />
        )
      ) : (
        <div className="min-h-0 flex-1 overflow-auto p-3">
          <div className="text-muted-foreground mb-1.5 flex items-center justify-between text-[11px]">
            <span>{activeItem.label}</span>
            <span>{activeItem.code.split(/\r?\n/).length} 行</span>
          </div>
          <pre className="code-block overflow-x-auto rounded-xl border p-3 font-mono text-xs leading-relaxed" data-lang={activeItem.language}>
            {highlightedHtml !== null ? (
              <code data-hl="1" className="hljs" dangerouslySetInnerHTML={{ __html: highlightedHtml }} />
            ) : (
              <code data-hl="1" className="hljs">{activeItem.code}</code>
            )}
          </pre>
        </div>
      )}
    </div>
  );
}
