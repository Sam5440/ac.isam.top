'use client';

import { useEffect, useRef, useState } from 'react';
import { Download, ExternalLink, Paperclip, RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { createBridgeMessage, isBridgeMessage } from '@/lib/origin-bridge.mjs';
import { readChatContext } from '@/lib/chat-worker-client';
import { isDeepSeekPath, updateChatGroup } from '@/lib/chat-store';
import { downloadContext } from './ChatMenus';

const states = {
  waiting: '正在连接网页与扩展…', ready: '已连接 · 发送时确认附加 TXT，附件可能先于消息上传。',
  attaching: '正在上传 TXT…', sent: '已触发发送，请在网页核对结果。', linked: '已记录本题的 DeepSeek 书签。',
  offline: '未连接扩展或网页不允许嵌入，请用独立弹窗，或下载 TXT 手动上传。',
  manual: '自动附加已暂停，请检查附件后手动发送。', error: '连接失败，请下载 TXT 手动上传。',
};

function post(type, payload, id) {
  window.postMessage(createBridgeMessage(type, payload, id), location.origin);
}

export default function DeepSeekPane({ scope, problem, chat, path, context, restart }) {
  const [sessions] = useState(() => ({ iframe: crypto.randomUUID?.(), popup: crypto.randomUUID?.() }));
  const [mode, setMode] = useState('iframe');
  const [supported, setSupported] = useState(false);
  const [status, setStatus] = useState('waiting');
  const latest = useRef();
  latest.current = { problem, chat };
  const route = isDeepSeekPath(path) ? path : '/';
  const url = `https://chat.deepseek.com${route}`;
  const session = sessions[mode];
  useEffect(() => {
    const timeout = setTimeout(() => setStatus((value) => value === 'waiting' ? 'offline' : value), 5500);
    function receive(event) {
      if (event.source !== window || event.origin !== location.origin || !isBridgeMessage(event.data)) return;
      const { type, id, payload } = event.data;
      if (type === 'READY') {
        setSupported(!!session && Array.isArray(payload?.caps) && payload.caps.includes('DEEPSEEK_TXT'));
        return;
      }
      if (!session || payload?.session !== session || payload.mode !== mode) return;
      if (type === 'DEEPSEEK_STATUS' && Object.hasOwn(states, payload.state)) {
        setStatus(payload.state);
        if (payload.state === 'linked') updateChatGroup(scope, { path: payload.path });
      }
      if (type === 'DEEPSEEK_REQUEST' && typeof id === 'string') {
        const { problem, chat } = latest.current;
        const text = readChatContext(problem, chat);
        const label = scope === 'global' ? '未绑定题目' : `${scope} ${problem?.titleZh || problem?.title || ''}`;
        post('DEEPSEEK_CONTEXT', { session, text, label }, id);
      }
    }
    window.addEventListener('message', receive);
    post('HELLO');
    return () => {
      clearTimeout(timeout);
      window.removeEventListener('message', receive);
      if (session) post('DEEPSEEK_CLOSE', { session });
    };
  }, [scope, session, mode]);

  return <div className="flex min-h-0 flex-1 flex-col">
    <div className="flex shrink-0 flex-wrap items-center gap-1 px-2 pt-1.5">
      <Button size="sm" variant="ghost" className="px-2" onClick={context}><Paperclip />上下文</Button>
      <Button size="sm" variant="ghost" className="px-2" onClick={() => downloadContext(problem, chat)}><Download />TXT</Button>
      {supported && mode === 'iframe' ? <Button size="sm" variant="outline" className="ml-auto px-2" data-ac-deepseek-popup={sessions.popup} data-ac-deepseek-path={route} onClick={() => { setStatus('waiting'); setMode('popup'); }}><ExternalLink />独立弹窗</Button>
        : <Button size="sm" variant="outline" className="ml-auto px-2" asChild><a href={url} target="_blank" rel="noopener noreferrer"><ExternalLink />手动打开</a></Button>}
    </div>
    <p role="status" className="text-muted-foreground max-h-20 shrink-0 overflow-auto border-b px-3 py-2 text-xs leading-relaxed">{states[status]}</p>
    {mode === 'iframe' ? <iframe credentialless="" className="min-h-0 w-full flex-1 border-0" title="DeepSeek 网页" referrerPolicy="no-referrer" src={session ? `${url}#ac-bridge=${session}` : url} />
      : <div className="m-auto max-w-sm space-y-3 overflow-auto p-5 text-center text-sm">
        <p>请在独立弹窗里提问，保持题库浮窗打开。</p>
        <p className="text-muted-foreground text-xs">关闭题库浮窗或切换对话会断开自动附加。若没有出现确认提示，请勿假设上下文已发送。</p>
        <Button size="sm" variant="outline" onClick={restart}><RotateCw />重新连接页内网页</Button>
      </div>}
  </div>;
}
