'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, Bot, Brain, Bug, ChevronDown, CodeXml, Download, Ellipsis, Eraser, FlaskConical, History, Lightbulb, Paperclip, Plus, Sparkles, Square } from 'lucide-react';
import { useSettings } from '@/components/settings';
import { Button } from '@/components/ui/button';
import { chatClient } from '@/lib/chat-worker-client';
import { downloadChatMarkdown } from '@/lib/chat-export';
import { updateChatGroup } from '@/lib/chat-store';
import { normalizeProviders } from '@/lib/ai-providers';
import { chatReady, resolveChatCfg } from '@/lib/chat';
import { getCurrentCode, getCurrentEditorLang } from '@/lib/editor-bridge';
import { PLATFORMS } from '@/lib/platforms';
import { AGENT_MAX_ROUNDS } from '@/lib/ai-agent.mjs';
import ChatWindow, { IconButton } from './ChatWindow';
import { ContextMenu, ModelMenu, HistoryMenu, EffortMenu, efforts } from './ChatMenus';
import ChatMessages from './ChatMessages';
import CodeRunner from './CodeRunner';
import DeepSeekPane, { useDeepSeekSplit } from './DeepSeekPane';

const prompts = [
  [Lightbulb, '给点提示', '请只给我一个关键提示，先不要透露完整题解。'],
  [Bug, '排查错误', '请检查当前代码，结合样例和最近的运行结果，找出错误并给出最小修改。'],
  [FlaskConical, '构造反例', '请针对我的算法构造边界数据或最小反例，并说明如何验证。'],
];

export default function ChatPanel({ problem, open, onClose }) {
  const drafts = useRef(new Map());
  if (!open || problem?.platform === 'private') return null;
  return <Workspace key={problem?.id || 'global'} pageProblem={problem} drafts={drafts.current} onClose={onClose} />;
}

function Workspace({ pageProblem, drafts, onClose }) {
  const { settings, setSettings } = useSettings();
  const pageScope = String(pageProblem?.id || 'global');
  const [other, setOther] = useState(null);
  const chat = useMemo(() => ({ ...settings.chat, requireMatch: !!other }), [settings.chat, other]);
  const scope = other?.scope || pageScope;
  const problem = other ? other.problem : pageProblem;
  const [view, setView] = useState(() => chatClient.viewOf(scope));
  const [popup, setPopup] = useState('');
  const [runner, setRunner] = useState(null);
  const [notice, setNotice] = useState('');
  const deepSeek = useDeepSeekSplit(scope, problem, chat);
  const { web } = deepSeek;
  const inputRef = useRef(null);
  const request = useRef(null);

  useEffect(() => {
    chatClient.attach(scope);
    setView(chatClient.viewOf(scope));
    return chatClient.subscribe(scope, setView);
  }, [scope]);
  useEffect(() => {
    if (problem) updateChatGroup(scope, { problem });
  }, [scope, problem]);
  useEffect(() => () => request.current?.abort(), []);

  const current = scope === view.scope ? view : chatClient.viewOf(scope);
  const activeId = current.state?.activeId;
  const session = current.state?.sessions.find((item) => item.id === activeId);
  const messages = session?.messages || [];
  const running = current.running;
  const mode = session?.agent?.mode || chat.mode || 'chat';
  const draftKey = `${scope}/${activeId}`;
  const [draft, setDraft] = useState(null);
  const input = draft?.key === draftKey ? draft.value : drafts.get(draftKey) || '';
  function changeInput(value) {
    if (value) drafts.set(draftKey, value);
    else drafts.delete(draftKey);
    setDraft({ key: draftKey, value });
  }
  const providers = normalizeProviders(settings.aiProviders);
  const assign = settings.aiAssign?.chat || {};
  const providerId = !assign.providerId || assign.providerId === 'auto' ? providers.activeId : assign.providerId;
  const cfg = resolveChatCfg(settings);
  const ready = chatReady(cfg);
  const patch = (values) => setSettings((prev) => ({ ...prev, chat: { ...prev.chat, ...values } }));
  const dismiss = () => { setPopup(''); setRunner(null); };
  function pick(values) {
    setSettings((prev) => ({ ...prev, aiAssign: { ...prev.aiAssign, chat: { ...prev.aiAssign.chat, ...values } } }));
    dismiss();
    setNotice('');
  }
  function switchMode() {
    const next = mode === 'chat' ? 'agent' : 'chat';
    chatClient.session(scope, 'mode', { id: activeId, mode: next });
    patch({ mode: next });
  }
  function send(text, retry = false) {
    if (!activeId || running || !text?.trim() || other?.pending) return;
    const result = chatClient.send({ scope, problem, settings: { ...settings, chat }, text, mode, retry });
    if (!result.ok) { setPopup('选择模型'); return; }
    if (!retry) changeInput('');
    setNotice('');
  }
  function newSession(event) {
    dismiss();
    setNotice('');
    if (web) { deepSeek.open('/', event); return; }
    chatClient.session(scope, 'create', { reuseEmpty: !input.trim() });
    requestAnimationFrame(() => inputRef.current?.focus());
  }
  function run(source) { setRunner(source); setPopup('运行代码'); }
  function returnToPage() {
    request.current?.abort();
    setOther(null);
    deepSeek.close();
    setNotice('');
  }
  async function select(group, item, event) {
    dismiss();
    request.current?.abort();
    setNotice('');
    if (!item.path) chatClient.session(group.scope, 'switch', { id: item.id });
    if (group.scope === scope && !other?.pending) {
      if (item.path) deepSeek.open(item.path, event);
      else deepSeek.close();
      return;
    }
    deepSeek.close();
    if (group.scope === pageScope) {
      setOther(null);
      if (item.path) deepSeek.open(item.path);
      return;
    }
    const pending = { scope: group.scope, pending: true };
    setOther(pending);
    if (!PLATFORMS.some((platform) => platform.id === group.platform)) {
      setNotice('旧记录没有题目来源，仅供查看。请在原题继续。');
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    try {
      const response = await fetch(`/api/problems/${group.platform}/${encodeURIComponent(group.scope)}`, { signal: controller.signal });
      if (!response.ok) throw new Error();
      const record = await response.json();
      if (String(record.id) !== group.scope || record.platform !== group.platform) throw new Error();
      if (!controller.signal.aborted) {
        setOther({ scope: group.scope, problem: record });
        if (item.path) deepSeek.open(item.path);
      }
    } catch {
      if (!controller.signal.aborted) setNotice('无法载入这道题，仅供查看。请在原题继续。');
    }
  }

  const checkingDeepSeek = !web && deepSeek.capability === 'checking';
  const launch = !web && !other?.pending ? deepSeek.attributes('/') : {};
  const createAttributes = web ? deepSeek.attributes('/') : {};
  const header = <>
    <div role="group" aria-label="对话来源" className="bg-muted inline-flex shrink-0 rounded-xl p-1">
      {['站内 AI', 'DeepSeek'].map((label, index) => <button key={label} type="button" {...(index ? launch : {})} aria-pressed={!!web === !!index} disabled={!!index && (!!other?.pending || checkingDeepSeek)} onClick={(event) => {
        if (index && !web) deepSeek.open('/', event);
        if (!index && web) deepSeek.close();
      }} className="text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground rounded-lg px-2 py-1.5 text-xs font-medium transition-colors aria-pressed:shadow-sm @sm:px-3">{label}</button>)}
    </div>
    <span className="min-w-0 flex-1" />
    <IconButton label="会话历史" icon={History} onClick={() => setPopup('会话历史')} />
    <IconButton label="新建对话" icon={Plus} disabled={!!other?.pending} {...createAttributes} onClick={newSession} />
    {!web && <IconButton label="更多操作" icon={Ellipsis} onClick={() => setPopup('更多操作')} />}
  </>;

  const menus = {
    '会话历史': <HistoryMenu scope={scope} activeId={web?.path || (!web && activeId)} select={select} create={newSession} createAttributes={createAttributes} bookmarkAttributes={other?.pending ? null : deepSeek.attributes} forgetDraft={(key, id) => drafts.delete(`${key}/${id}`)} />,
    '选择模型': <ModelMenu providers={providers.list} providerId={providerId} current={cfg.model} pick={pick} />,
    '思考强度': <EffortMenu current={cfg.thinking || 'off'} pick={pick} />,
    '附带上下文': <ContextMenu problem={problem} chat={chat} patch={patch} />,
    '运行代码': runner && <CodeRunner {...runner} problem={problem} onClose={dismiss} />,
    '更多操作': <div className="flex flex-col items-start overflow-auto p-2">
      <Button variant="ghost" disabled={!messages.length} onClick={() => {
        downloadChatMarkdown(messages, { title: session.title, problemId: scope, url: problem?.url || '' }); dismiss();
      }}><Download />导出对话为 Markdown 文档</Button>
      <Button variant="ghost" disabled={running || !messages.length} onClick={() => setPopup('清空当前会话')}><Eraser />清空当前会话</Button>
    </div>,
    '清空当前会话': <div className="space-y-4 p-4 text-sm"><p>将删除「{session?.title}」的所有消息，无法撤销。</p><div className="flex justify-end gap-2"><Button variant="outline" onClick={dismiss}>取消</Button><Button onClick={() => { chatClient.session(scope, 'clear', { id: activeId }); dismiss(); }}>确认清空</Button></div></div>,
  };
  return <ChatWindow header={header} onClose={onClose} popup={menus[popup]} label={popup} dismiss={dismiss}>
    <div className="text-muted-foreground flex shrink-0 items-center gap-2 px-3 pt-2 text-xs @sm:px-5">
      <span className="truncate">{scope === 'global' ? '未绑定题目' : `${scope} · ${problem?.titleZh || problem?.title || '历史记录'}`}</span>
      {other && <button className="text-primary shrink-0 font-medium" onClick={returnToPage}>返回当前题</button>}
      {!web && messages.length > 0 && <button className="ml-auto max-w-[40%] shrink-0 truncate" onClick={() => setPopup('会话历史')}>{session.title}</button>}
    </div>
    {web ? <DeepSeekPane connection={deepSeek} problem={problem} chat={chat} patch={patch} /> : <>
      <ChatMessages key={draftKey} messages={messages} running={running} run={run} retry={() => send(messages.findLast((item) => item.role === 'user' && !item.hidden && !item.agentReport)?.content, true)}>
        <div className="m-auto flex w-full max-w-md flex-col items-center gap-3 py-5 text-center">
          <div className="bg-primary/10 text-primary grid size-12 place-items-center rounded-2xl"><Bot className="size-6" /></div>
          <div><h3 className="text-lg font-semibold">{mode === 'agent' ? '一起验证你的思路' : '从哪里开始？'}</h3>
            <p className="text-muted-foreground mt-1 text-xs leading-5">{mode === 'agent' ? `Agent 可在浏览器运行代码，最多自动验证 ${AGENT_MAX_ROUNDS} 轮。` : '选择一个方向，或直接输入问题。'}</p>
          </div>
          <div className="flex flex-wrap justify-center gap-1.5">{prompts.map(([Icon, label, text]) => <Button key={label} disabled={!activeId || !!other?.pending} size="sm" className="gap-1.5 rounded-full px-2.5" variant="outline" onClick={() => { changeInput(text); inputRef.current?.focus(); }}><Icon />{label}</Button>)}</div>
          {!ready && <div className="text-muted-foreground text-xs"><a className="text-primary hover:underline" href="/settings#ai">配置自己的 API</a>，或切换到 <button type="button" className="text-primary hover:underline" disabled={!!other?.pending || checkingDeepSeek} {...launch} onClick={(event) => deepSeek.open('/', event)}>DeepSeek 网页</button></div>}
        </div>
      </ChatMessages>
      {running && <div role="status" className="text-muted-foreground shrink-0 px-4 pb-2 text-xs">{current.stage || '正在生成…'}{current.round > 0 ? ` · 第 ${current.round}/${AGENT_MAX_ROUNDS} 轮` : ''}</div>}
      {other?.pending ? <p className="px-4 pb-4 text-sm">{notice || '载入题目中…'}</p> : <div className="bg-background focus-within:border-primary/60 mx-2 mb-3 shrink-0 rounded-2xl border p-2 shadow-sm @sm:mx-4 @sm:mb-4">
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="sm" className="text-muted-foreground h-7 gap-1 px-1.5" onClick={() => setPopup('附带上下文')}><Paperclip />上下文</Button>
          <Button variant="ghost" size="sm" aria-pressed={mode === 'agent'} disabled={running} title="让模型在浏览器自动运行代码并根据结果迭代" className="text-muted-foreground aria-pressed:text-primary aria-pressed:bg-primary/10 h-7 gap-1 px-1.5" onClick={switchMode}><Sparkles />Agent</Button>
          <Button variant="ghost" size="sm" className="text-muted-foreground ml-auto h-7 gap-1 px-1.5" onClick={() => run({ code: getCurrentCode(problem ? `${problem.platform}:${problem.id}` : null, { requireMatch: !!other }), language: getCurrentEditorLang() })}><CodeXml />试跑</Button>
        </div>
        <textarea ref={inputRef} disabled={!activeId} aria-label="向 AI 提问" rows={2} value={input} onChange={(event) => changeInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229 && (event.metaKey || event.ctrlKey || !matchMedia('(pointer: coarse)').matches)) {
              event.preventDefault(); send(input);
            }
          }} placeholder="向 AI 提问…" className="block max-h-[18dvh] min-h-8 w-full resize-none bg-transparent px-2 py-1.5 text-base leading-5 outline-none @sm:text-sm" />
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="sm" aria-label="选择模型" title={cfg.model || '选择模型'} className="min-w-0 gap-1 px-1.5" onClick={() => setPopup('选择模型')}><span className="truncate">{cfg.model || '选择模型'}</span><ChevronDown /></Button>
          <Button variant="ghost" size="sm" aria-label="思考强度" className="text-muted-foreground shrink-0 gap-1 px-1.5" onClick={() => setPopup('思考强度')}><Brain /><span><span className="hidden @sm:inline">思考 · </span>{efforts[cfg.thinking] || '自动'}</span></Button>
          <Button type="button" aria-label={running ? '停止生成' : '发送'} size="icon" className="ml-auto size-9 shrink-0 rounded-full" disabled={!running && (!input.trim() || !activeId)} onClick={() => running ? chatClient.stop(scope) : send(input)}>{running ? <Square className="fill-current" /> : <ArrowUp />}</Button>
        </div>
      </div>}
    </>}
  </ChatWindow>;
}
