'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Columns2, Loader2, Paperclip, Puzzle, RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import ExtensionActions from '@/components/origin/ExtensionActions';
import { createBridgeMessage, isBridgeMessage } from '@/lib/origin-bridge.mjs';
import { deepSeekDraft } from '@/lib/chat-context.mjs';
import { readChatContext } from '@/lib/chat-worker-client';
import { on as onIdeBus } from '@/lib/ide-bus';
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

function checkCapability(caps, embed) {
  if (caps === null) return 'checking';
  if (caps === 'missing') return 'missing';
  if (!crypto.randomUUID || (!embed && caps.includes('DEEPSEEK_SPLIT_UNAVAILABLE'))) return 'incompatible';
  return ['DEEPSEEK_TXT', 'DEEPSEEK_DRAFT', embed ? 'DEEPSEEK_LOCAL_EMBED' : 'DEEPSEEK_SPLIT']
    .every((feature) => caps.includes(feature)) ? 'available' : 'unsupported';
}

export function useDeepSeekSplit(scope, problem, chat) {
  const [preferEmbed] = useState(() => process.env.NODE_ENV === 'development' &&
    ['localhost', '127.0.0.1'].includes(window.location.hostname) &&
    new URLSearchParams(window.location.search).get('deepseekEmbed') !== '0');
  const [caps, setCaps] = useState(null);
  const [nextId, setNextId] = useState(() => crypto.randomUUID?.());
  const [web, setWeb] = useState(null);
  const mode = web?.mode || (preferEmbed ? 'embed' : 'split');
  const testEmbed = mode === 'embed';
  const canSplit = checkCapability(caps, false) === 'available';
  const capability = checkCapability(caps, testEmbed);
  const [revision, setRevision] = useState(0);
  const active = useRef(null);
  const latest = useRef();
  latest.current = { scope, problem, chat, mode };
  const session = web?.session === active.current ? active.current : null;
  const draft = useMemo(() => session ? deepSeekDraft(problem, chat, readChatContext(problem, chat)) : null,
    [session, problem, chat, revision]);

  useEffect(() => {
    if (!session) return;
    let timer;
    function update() {
      clearTimeout(timer);
      timer = setTimeout(() => setRevision((value) => value + 1), 120);
    }
    const stopEditor = onIdeBus('editor-changed', update);
    const stopRun = onIdeBus('run-finished', update);
    return () => { clearTimeout(timer); stopEditor(); stopRun(); };
  }, [session]);

  useEffect(() => {
    if (session && active.current === session) post('DEEPSEEK_CHANGED', { session, mode });
  }, [session, mode, draft?.text, draft?.name]);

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
        setCaps(Array.isArray(payload?.caps) ? payload.caps : []);
        return;
      }
      const session = active.current;
      const { scope, problem, chat, mode } = latest.current;
      if (!session || payload?.session !== session || payload.mode !== mode) return;
      if (type === 'DEEPSEEK_STATUS') {
        const { state, path } = payload;
        if (!['opening', 'login', 'composer', 'staged', 'unavailable', 'attaching', 'sent', 'linked', 'manual', 'closed', 'error', 'incompatible', 'conflict'].includes(state)) return;
        if (['closed', 'error', 'incompatible', 'conflict', 'manual'].includes(state)) active.current = null;
        if (state === 'linked') {
          if (!isDeepSeekPath(path)) return;
          updateChatGroup(scope, { path });
        }
        setWeb((previous) => {
          if (previous?.session !== session) return previous;
          if (state === 'opening') return { ...previous, framePath: previous.path };
          if (state === 'staged' || state === 'unavailable') return { ...previous, attachment: state };
          if (state === 'composer' && !['waiting', 'timeout', 'login'].includes(previous.status)) return previous;
          return { ...previous, status: state === 'composer' ? 'ready' : state, path: state === 'linked' ? path : previous.path };
        });
      } else if (type === 'DEEPSEEK_REQUEST' && typeof id === 'string') {
        post('DEEPSEEK_CONTEXT', { session, ...deepSeekDraft(problem, chat, readChatContext(problem, chat)) }, id);
      }
    }
    window.addEventListener('message', receive);
    post('HELLO');
    const probe = setTimeout(() => setCaps((value) => value ?? 'missing'), 1500);
    return () => {
      clearTimeout(probe);
      window.removeEventListener('message', receive);
      if (active.current) post('DEEPSEEK_CLOSE', { session: active.current });
    };
  }, []);

  useEffect(() => {
    if (web?.status !== 'waiting') return;
    const timer = setTimeout(() => setWeb((previous) => previous?.session === web.session && previous.status === 'waiting'
      ? { ...previous, status: 'timeout' } : previous), testEmbed ? 5000 : 10000);
    return () => clearTimeout(timer);
  }, [web?.session, web?.status, testEmbed]);

  function attributes(path, target = mode) {
    if (capability !== 'available' || (target === 'split' && !canSplit)) return {};
    return { ['data-ac-deepseek-' + target]: nextId, 'data-ac-deepseek-path': isDeepSeekPath(path) ? path : '/' };
  }

  function open(path, event, target = mode) {
    close();
    const route = isDeepSeekPath(path) ? path : '/';
    const session = event?.currentTarget.getAttribute('data-ac-deepseek-' + target);
    if (session && session === nextId) {
      active.current = session;
      setNextId(crypto.randomUUID());
    }
    setWeb({ session: active.current, mode: target, status: active.current ? 'waiting' : null, path: route });
  }

  return { web, capability, attributes, open, close, testEmbed, canSplit, draft };
}

export default function DeepSeekPane({ connection, problem, chat, patch }) {
  const { web, capability, attributes, open, testEmbed, canSplit, draft } = connection;
  const status = web.status || capability;
  const connected = ['ready', 'attaching', 'sent', 'linked'].includes(status);
  const busy = ['checking', 'waiting', 'attaching'].includes(status);
  const install = status === 'missing' || status === 'unsupported';
  const file = useMemo(() => draft && new File([draft.text], draft.name, { type: 'text/plain;charset=utf-8' }), [draft]);
  const attachmentState = status === 'attaching' ? '上传中' : web.attachment === 'staged' ? '本地待发' : web.attachment === 'unavailable' ? '准备失败' : '待连接';
  const attachment = file && <span className="flex min-w-0 items-center gap-1 text-xs">
    <Paperclip className="size-3.5 shrink-0" />
    <span className="truncate">{file.name}</span>
    <span className="text-muted-foreground shrink-0">{file.size} B · {attachmentState}</span>
  </span>;
  const context = <ContextMenu problem={problem} chat={chat} patch={patch} automatic preview={draft?.text} />;
  if (process.env.NODE_ENV === 'development' && testEmbed && web.framePath && !install) {
    return <section className="flex min-h-0 flex-1 flex-col">
      {file && <details className="max-h-[50%] shrink-0 overflow-auto border-b px-3 py-2">
        <summary className="flex cursor-pointer items-center justify-between gap-2">{attachment}<span className="text-primary shrink-0 text-xs">调整</span></summary>
        {context}
      </details>}
      <div className="relative min-h-0 flex-1">
        <iframe key={web.session} data-ac-deepseek-frame="" title="DeepSeek 官网内嵌测试" src={'https://chat.deepseek.com' + web.framePath + '#ac-bridge=' + web.session}
          className="h-full w-full border-0" referrerPolicy="no-referrer" credentialless=""
          sandbox="allow-forms allow-scripts allow-same-origin" />
        {!connected && status !== 'login' && status !== 'manual' && <div role="status" className="bg-background absolute inset-0 flex flex-col items-center justify-center gap-3 overflow-auto p-4 text-center text-sm">
          {status === 'waiting' ? <><Loader2 className="text-primary size-5 motion-safe:animate-spin" />正在连接 DeepSeek 输入框…</> : <>
            <strong>{status === 'timeout' ? '未连接到 DeepSeek 输入框' : states[status]}</strong>
            <p className="text-muted-foreground max-w-xs text-xs leading-relaxed">官网可能禁止内嵌或仍在加载。{file && '本题 TXT 尚未上传。'}</p>
            <div className="flex flex-wrap justify-center gap-2">
              <Button variant="outline" size="sm" {...attributes(web.path)} onClick={(event) => open(web.path, event)}><RotateCw />重试</Button>
              {canSplit && <Button size="sm" {...attributes(web.path, 'split')} onClick={(event) => open(web.path, event, 'split')}><Columns2 />改用同窗分屏</Button>}
            </div>
          </>}
        </div>}
      </div>
    </section>;
  }
  const Icon = busy ? Loader2 : connected ? CheckCircle2 : install ? Puzzle : Columns2;
  const hint = {
    missing: '未检测到「AC 题库 · 原站内嵌与一键提交」。安装并启用后刷新题目页，即可在同一窗口使用 DeepSeek。',
    unsupported: '当前扩展不支持预先打包 TXT。请更新扩展并刷新题目页。',
    incompatible: 'DeepSeek 官网不允许嵌入。请改用支持扩展分屏的桌面浏览器，或切换到站内 AI。',
    conflict: '请先退出当前分屏再重试。题库不会替换其他网页。',
    waiting: '正在同一窗口中并排打开 DeepSeek 官网。',
    login: '登录后，输入框旁会出现「附加并发送」。如果没有出现，请重新关联。',
    closed: '如果刚完成登录，请重新关联。在题库浮窗打开期间才会自动附加上下文。',
    error: '请检查扩展是否启用、是否获准在题库和 DeepSeek 上运行。',
    timeout: '请检查网络与扩展的网页访问权限。登录后未看到「附加并发送」时，请重新关联。',
    manual: '请先核对附件和发送结果，避免重复发送。',
    available: testEmbed ? '在当前浮窗内打开 DeepSeek 官网。' : '在同一窗口并排打开 DeepSeek 官网，准备所选上下文。',
  }[status];
  return <div className="flex min-h-0 flex-1 flex-col overflow-auto">
    <div className={`flex w-full flex-col items-center gap-3 px-4 text-center ${connected ? 'py-4' : 'm-auto max-w-md py-6'}`}>
      <div className="flex flex-col items-center gap-2">
        <span className="bg-primary/10 text-primary grid size-11 place-items-center rounded-2xl"><Icon className={`size-5 ${busy ? 'motion-safe:animate-spin' : ''}`} /></span>
        <h3 role="status" className="text-base font-semibold">{testEmbed && status === 'waiting' ? '正在加载 DeepSeek…' : states[status]}</h3>
        <p className="text-muted-foreground text-sm leading-relaxed">{testEmbed && install
          ? '本机测试请在浏览器扩展管理页加载或重新加载 extensions/ac-bridge 目录，然后刷新题目页。商店版和网站下载包不支持本机地址。'
          : testEmbed && status === 'waiting' ? '正在浮窗内连接官网。' : connected
          ? '输入区的待发 TXT 会随选择更新。点「附加并发送」才会上传，使用原发送键或回车时请在行内确认。'
          : hint}</p>
      </div>
      {install && !testEmbed && <ExtensionActions className="justify-center" />}
      {capability === 'available' && !busy && status !== 'incompatible' &&
        <Button size="sm" variant={connected ? 'outline' : 'default'} {...attributes(web.path)} onClick={(event) => open(web.path, event)}>
          {web.session ? <><RotateCw />重新关联</> : <><Columns2 />{testEmbed ? '内嵌 DeepSeek' : '打开 DeepSeek 分屏'}</>}
        </Button>}
    </div>
    {draft && !install && <section className="border-t px-1 pt-3">
      <h4 className="flex flex-wrap items-center gap-1.5 px-3 text-sm font-medium">自动附加上下文{attachment}</h4>
      {context}
      <p className="text-muted-foreground px-3 pb-4 text-xs leading-relaxed">请保持题库浮窗打开。切换对话或关闭浮窗会解除关联。附件可能先于消息上传。</p>
    </section>}
  </div>;
}
