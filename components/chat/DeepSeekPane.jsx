'use client';

import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Columns2, Loader2, Paperclip, Puzzle, RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import ExtensionActions from '@/components/origin/ExtensionActions';
import { createBridgeMessage, isBridgeMessage } from '@/lib/origin-bridge.mjs';
import { readChatContext } from '@/lib/chat-worker-client';
import { isDeepSeekPath, updateChatGroup } from '@/lib/chat-store';
import { ContextMenu } from './ChatMenus';

const states = {
  checking: '正在检测扩展…',
  missing: '请先安装浏览器扩展',
  unsupported: '请更新浏览器扩展',
  incompatible: '当前浏览器不支持扩展分屏',
  conflict: '当前分屏已被占用',
  available: '扩展已连接',
  waiting: '正在打开 DeepSeek 分屏…',
  login: '请在分屏中登录 DeepSeek',
  ready: '已关联 DeepSeek 分屏',
  attaching: '正在上传 TXT…',
  sent: '已触发发送，请在 DeepSeek 核对结果',
  linked: '已记录本题的 DeepSeek 书签',
  manual: '已暂停自动附加',
  closed: 'DeepSeek 关联已断开',
  error: '无法打开 DeepSeek 分屏',
  timeout: 'DeepSeek 分屏尚未响应',
};

function post(type, payload, id) {
  window.postMessage(createBridgeMessage(type, payload, id), location.origin);
}

export function useDeepSeekSplit(scope, problem, chat) {
  const [testEmbed] = useState(() => process.env.NODE_ENV === 'development' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname) &&
    new URLSearchParams(window.location.search).get('deepseekEmbed') === '1');
  const [capability, setCapability] = useState('checking');
  const [nextId, setNextId] = useState(() => crypto.randomUUID?.());
  const [web, setWeb] = useState(null);
  const active = useRef(null);
  const latest = useRef();
  latest.current = { scope, problem, chat };

  function close() {
    if (active.current) post('DEEPSEEK_CLOSE', { session: active.current });
    active.current = null;
    setWeb(null);
  }

  useEffect(() => {
    function receive(event) {
      if (event.source !== window || event.origin !== location.origin || !isBridgeMessage(event.data)) return;
      const { type, id, payload } = event.data;
      if (type === 'READY') {
        const caps = Array.isArray(payload?.caps) ? payload.caps : [];
        if (!crypto.randomUUID || caps.includes('DEEPSEEK_SPLIT_UNAVAILABLE')) setCapability('incompatible');
        else setCapability(caps.includes('DEEPSEEK_TXT') && caps.includes('DEEPSEEK_SPLIT') ? 'available' : 'unsupported');
        return;
      }
      const session = active.current;
      if (!session || payload?.session !== session || payload.mode !== 'split') return;
      const { scope, problem, chat } = latest.current;
      if (type === 'DEEPSEEK_STATUS') {
        const { state, path } = payload;
        if (!['login', 'composer', 'attaching', 'sent', 'linked', 'manual', 'closed', 'error', 'incompatible', 'conflict'].includes(state)) return;
        if (['closed', 'error', 'incompatible', 'conflict', 'manual'].includes(state)) active.current = null;
        if (state === 'linked') {
          if (!isDeepSeekPath(path)) return;
          updateChatGroup(scope, { path });
        }
        setWeb((previous) => {
          if (previous?.session !== session) return previous;
          if (state === 'composer' && !['waiting', 'timeout', 'login'].includes(previous.status)) return previous;
          return { ...previous, status: state === 'composer' ? 'ready' : state, path: state === 'linked' ? path : previous.path };
        });
      } else if (type === 'DEEPSEEK_REQUEST' && typeof id === 'string') {
        const text = readChatContext(problem, chat);
        const label = scope === 'global' ? '未绑定题目' : `${scope} ${problem?.titleZh || problem?.title || ''}`;
        post('DEEPSEEK_CONTEXT', { session, text, label }, id);
      }
    }
    window.addEventListener('message', receive);
    post('HELLO');
    const probe = setTimeout(() => setCapability((value) => value === 'checking' ? 'missing' : value), 1500);
    return () => {
      clearTimeout(probe);
      window.removeEventListener('message', receive);
      if (active.current) post('DEEPSEEK_CLOSE', { session: active.current });
    };
  }, []);

  useEffect(() => {
    if (web?.status !== 'waiting') return;
    const timer = setTimeout(() => setWeb((previous) => previous?.session === web.session && previous.status === 'waiting'
      ? { ...previous, status: 'timeout' } : previous), 10000);
    return () => clearTimeout(timer);
  }, [web?.session, web?.status]);

  function attributes(path) {
    if (testEmbed || capability !== 'available') return {};
    return { 'data-ac-deepseek-split': nextId, 'data-ac-deepseek-path': isDeepSeekPath(path) ? path : '/' };
  }

  function open(path, event) {
    close();
    const route = isDeepSeekPath(path) ? path : '/';
    if (process.env.NODE_ENV === 'development' && testEmbed) {
      setWeb({ path: route, previewId: crypto.randomUUID() });
      return;
    }
    const session = event?.currentTarget.dataset.acDeepseekSplit;
    if (session && session === nextId) {
      active.current = session;
      setNextId(crypto.randomUUID());
    }
    setWeb({ session: active.current, status: active.current ? 'waiting' : null, path: route });
  }

  return { web, capability, attributes, open, close };
}

export default function DeepSeekPane({ connection, problem, chat, patch }) {
  const { web, capability, attributes, open } = connection;
  const status = web.status || capability;
  const connected = ['ready', 'attaching', 'sent', 'linked'].includes(status);
  const busy = ['checking', 'waiting', 'attaching'].includes(status);
  const install = status === 'missing' || status === 'unsupported';
  if (process.env.NODE_ENV === 'development' && web.previewId && ['available', 'incompatible'].includes(capability)) {
    return <section className="flex min-h-0 flex-1 flex-col">
      <p role="status" className="text-muted-foreground shrink-0 border-b px-3 py-2 text-xs leading-relaxed @sm:px-5">
        本地内嵌测试 · 不附加题面或代码。官网禁止内嵌时，浏览器会拒绝显示。
      </p>
      <iframe key={web.previewId} title="DeepSeek 官网内嵌测试" src={'https://chat.deepseek.com' + web.path}
        className="min-h-0 w-full flex-1 border-0" referrerPolicy="no-referrer" credentialless=""
        sandbox="allow-forms allow-scripts allow-same-origin" />
    </section>;
  }
  const Icon = busy ? Loader2 : connected ? CheckCircle2 : install ? Puzzle : Columns2;
  const hint = {
    missing: '未检测到「AC 题库 · 原站内嵌与一键提交」。安装并启用后刷新题目页，即可在同一窗口使用 DeepSeek。',
    unsupported: '当前扩展不支持同窗分屏。请更新扩展并刷新题目页。',
    incompatible: 'DeepSeek 官网不允许嵌入。请改用支持扩展分屏的桌面浏览器，或切换到站内 AI。',
    conflict: '请先退出当前分屏再重试。题库不会替换其他网页。',
    waiting: '正在同一窗口中并排打开 DeepSeek 官网。',
    login: '登录后，输入框旁会出现「附加并发送」。如果没有出现，请重新关联。',
    closed: '如果刚完成登录，请重新关联。在题库浮窗打开期间才会自动附加上下文。',
    error: '请检查扩展是否启用、是否获准在题库和 DeepSeek 上运行。',
    timeout: '请检查网络与扩展的网页访问权限。登录后未看到「附加并发送」时，请重新关联。',
    manual: '请先核对附件和发送结果，避免重复发送。',
    available: '在同一窗口并排打开 DeepSeek 官网，发送时自动附加所选上下文。',
  }[status];
  return <div className="flex min-h-0 flex-1 flex-col overflow-auto">
    <div className={`flex w-full flex-col items-center gap-3 px-4 text-center ${connected ? 'py-4' : 'm-auto max-w-md py-6'}`}>
      <div className="flex flex-col items-center gap-2">
        <span className="bg-primary/10 text-primary grid size-11 place-items-center rounded-2xl"><Icon className={`size-5 ${busy ? 'motion-safe:animate-spin' : ''}`} /></span>
        <h3 role="status" className="text-base font-semibold">{states[status]}</h3>
        <p className="text-muted-foreground text-sm leading-relaxed">{connected
          ? '在 DeepSeek 输入问题，点「附加并发送」即可自动上传 TXT 并提问。使用原发送键或回车时，在输入框旁确认即可。'
          : hint}</p>
      </div>
      {install && <ExtensionActions className="justify-center" />}
      {capability === 'available' && !busy && status !== 'incompatible' &&
        <Button size="sm" variant={connected ? 'outline' : 'default'} {...attributes(web.path)} onClick={(event) => open(web.path, event)}>
          {web.session ? <><RotateCw />重新关联</> : <><Columns2 />打开 DeepSeek 分屏</>}
        </Button>}
    </div>
    {connected && <section className="border-t px-1 pt-3">
      <h4 className="flex items-center gap-1.5 px-3 text-sm font-medium"><Paperclip className="size-4" />自动附加上下文</h4>
      <ContextMenu problem={problem} chat={chat} patch={patch} automatic />
      <p className="text-muted-foreground px-3 pb-4 text-xs leading-relaxed">请保持题库浮窗打开。切换对话或关闭浮窗会解除关联。附件可能先于消息上传。</p>
    </section>}
  </div>;
}
