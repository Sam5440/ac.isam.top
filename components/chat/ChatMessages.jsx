'use client';

import { memo, useEffect, useRef } from 'react';
import { Copy, Play, RefreshCw } from 'lucide-react';
import { marked } from 'marked';
import { renderRich } from '@/lib/render';
import { Button } from '@/components/ui/button';
import { toast } from '@/lib/toast';

const Answer = memo(function Answer({ content }) {
  return <div className="md-body max-w-full overflow-x-auto text-sm" dangerouslySetInnerHTML={{ __html: renderRich(content) }} />;
});

function sources(text) {
  const result = [];
  marked.walkTokens(marked.lexer(text), (token) => {
    if (token.type !== 'code') return;
    const language = token.lang?.split(/\s+/)[0]?.toLowerCase();
    if (/^(?:c\+\+|cpp|cc|cxx)(?:\d+)?$/.test(language)) result.push({ code: token.text, language: 'cpp' });
    if (/^(?:py|python3?)$/.test(language)) result.push({ code: token.text, language: 'python' });
  });
  return result;
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast.success('已复制回复'); }
  catch { toast.error('复制失败，请选择文字手动复制'); }
}

export default function ChatMessages({ messages, running, run, retry, children }) {
  const scroll = useRef(null);
  const pinned = useRef(true);
  useEffect(() => {
    if (pinned.current && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [messages]);
  return <div ref={scroll} className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto overscroll-contain px-3 py-4 text-sm [overflow-wrap:anywhere] @sm:px-5" onScroll={({ currentTarget }) => {
    pinned.current = currentTarget.scrollHeight - currentTarget.scrollTop - currentTarget.clientHeight < 64;
  }}>
    {!messages.length && children}
    {messages.map((message, index) => {
      if (message.agentReport) return <details key={index} className="bg-muted/50 shrink-0 rounded-xl border p-2.5 text-xs"><summary className="cursor-pointer font-medium">沙盒运行结果</summary><pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap">{message.content}</pre></details>;
      if (message.role === 'user') return <div key={index} className="bg-primary/10 max-w-[88%] shrink-0 self-end rounded-2xl rounded-br-sm px-3 py-2 leading-relaxed whitespace-pre-wrap">{message.content}</div>;
      const streaming = running && message.streaming;
      return <div className="min-w-0 shrink-0 space-y-2" key={index}>
        {message.reasoning && <details className="text-muted-foreground text-xs"><summary className="cursor-pointer">思考过程{streaming ? ' · 生成中' : ''}</summary><p className="bg-muted/50 mt-2 max-h-48 overflow-auto rounded-lg p-3 leading-relaxed whitespace-pre-wrap">{message.reasoning}</p></details>}
        {message.content && <Answer content={message.content} />}
        {message.error && <p role="alert" className="text-destructive text-xs">{message.error}</p>}
        {!streaming && <div className="text-muted-foreground flex flex-wrap gap-1">
          {message.content && <Button variant="ghost" size="sm" aria-label="复制回复" onClick={() => copy(message.content)}><Copy />复制</Button>}
          {message.content && sources(message.content).map((source, number) => <Button variant="outline" size="sm" key={number} onClick={() => run(source)}><Play />运行 {source.language === 'cpp' ? 'C++' : 'Python'}{number > 0 ? ` #${number + 1}` : ''}</Button>)}
          {!running && index === messages.length - 1 && <Button variant="ghost" size="sm" onClick={retry}><RefreshCw />{message.error ? '重试' : '重新生成'}</Button>}
        </div>}
      </div>;
    })}
  </div>;
}
