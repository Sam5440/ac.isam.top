'use client';

/**
 * 题目页 AI 悬浮按钮（右下角）+ 对话面板。可在设置 →「AI 对话」中关闭悬浮窗。
 * OfflineIndicator（右下角、pointer-events-none、仅离线时渲染）出现时短暂叠于
 * 其上，不影响点击。
 *
 * 按钮上的小圆点表示「其它题目的对话仍在后台生成」——对话引擎跑在 Web Worker
 * 里（lib/chat-worker-client.js），离开 A 题不会中断它的回复。
 */

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import { Bot } from 'lucide-react';

import { useSettings } from '@/components/settings';
import { chatClient } from '@/lib/chat-worker-client';
// 对话面板（~950 行 + markdown 渲染）首次点开时才加载，减小题目页首包与水合开销
const ChatPanel = dynamic(() => import('./ChatPanel'), { ssr: false });

export default function AiFab({ problem }) {
  const { settings } = useSettings();
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [interactive, setInteractive] = useState(false);
  useEffect(() => setInteractive(true), []);

  const scope = problem?.id ? String(problem.id) : 'global';
  const [bgCount, setBgCount] = useState(0);

  // 其它 scope 的后台生成数量（引擎常驻，跨路由可观测）
  useEffect(
    () =>
      chatClient.subscribeActivity(({ runningScopes }) => {
        setBgCount(runningScopes.filter((s) => s !== scope).length);
      }),
    [scope],
  );

  if (settings.chat?.floatingButton === false) return null;

  return (
    <>
      <button
        type="button"
        disabled={!interactive}
        onClick={() => {
          setLoaded(true);
          setOpen(true);
        }}
        onPointerEnter={() => import('./ChatPanel')}
        aria-label={bgCount ? `AI 对话（另有 ${bgCount} 个对话在后台生成）` : 'AI 对话'}
        title={
          bgCount
            ? `AI 对话（另有 ${bgCount} 个对话在后台生成中）`
            : 'AI 对话（基于本题与当前代码）'
        }
        className="bg-primary text-primary-foreground fixed right-4 bottom-5 z-40 flex size-12 items-center justify-center rounded-full shadow-lg transition-transform hover:scale-105 active:scale-95"
      >
        <Bot className="size-5" />
        {bgCount > 0 && (
          <span
            aria-hidden
            className="absolute top-1 right-1 size-3 animate-pulse rounded-full border-2 border-primary bg-emerald-400"
          />
        )}
      </button>
      {loaded && <ChatPanel problem={problem} open={open} onClose={() => setOpen(false)} />}
    </>
  );
}
