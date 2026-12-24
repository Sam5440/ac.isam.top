'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  Bot,
  Brain,
  Bug,
  CheckCircle2,
  ChevronDown,
  Clapperboard,
  CodeXml,
  Download,
  Ellipsis,
  Eraser,
  ExternalLink,
  FlaskConical,
  History,
  Lightbulb,
  Loader2,
  PanelLeftClose,
  Paperclip,
  Plus,
  Puzzle,
  RefreshCw,
  Sparkles,
  Square,
} from 'lucide-react';
import { useSettings } from '@/components/settings';
import { Button } from '@/components/ui/button';
import ExtensionActions from '@/components/origin/ExtensionActions';
import { useExtensionReady } from '@/components/useExtensionReady';
import { chatClient } from '@/lib/chat-worker-client';
import { downloadChatMarkdown } from '@/lib/chat-export';
import { updateChatGroup } from '@/lib/chat-store';
import { normalizeProviders } from '@/lib/ai-providers';
import { chatReady, resolveChatCfg } from '@/lib/chat';
import { DEEPSEEK_MODELS, DEEPSEEK_ORIGIN } from '@/lib/deepseek-web.mjs';
import {
  DEEPSEEK_AUTO_SYNC_ATTEMPTS,
  DEEPSEEK_AUTO_SYNC_TIMEOUT_MS,
  hasOpenedDeepSeekToday,
  markDeepSeekOpenedToday,
  shouldPromptDeepSeekLogin,
} from '@/lib/deepseek-login-prompt.mjs';
import { BRIDGE_TYPES, isBridgeMessage, LATEST_EXTENSION_VERSION } from '@/lib/origin-bridge.mjs';
import { sendBridgeRequest } from '@/lib/origin-bridge-client';
import { getCurrentCode, getCurrentEditorLang } from '@/lib/editor-bridge';
import { PLATFORMS } from '@/lib/platforms';
import { AGENT_MAX_ROUNDS } from '@/lib/ai-agent.mjs';
import { extractChatArtifacts } from '@/lib/chat-artifacts.mjs';
import { presetPrompts } from '@/lib/chat-presets.mjs';
import ChatWindow, { IconButton } from './ChatWindow';
import { ContextMenu, ModelMenu, DeepSeekModelMenu, HistoryMenu, EffortMenu, efforts } from './ChatMenus';
import ChatMessages from './ChatMessages';
import ChatArtifactSidebar from './ChatArtifactSidebar';
import CodeRunner from './CodeRunner';

const prompts = presetPrompts(
  [
    [Lightbulb, '给点提示', '请只给我一个关键提示，先不要透露完整题解。'],
    [Bug, '排查错误', '请检查当前代码，结合样例和最近的运行结果，找出错误并给出最小修改。'],
    [FlaskConical, '构造反例', '请针对我的算法构造边界数据或最小反例，并说明如何验证。'],
  ],
  { icon: Clapperboard },
);

const SOURCES = [
  { id: 'deepseek', label: 'DeepSeek' },
  { id: 'inline', label: '站内 AI' },
];

export default function ChatPanel({ problem, open, onClose }) {
  const drafts = useRef(new Map());
  if (!open || problem?.platform === 'private') return null;
  return <Workspace key={problem?.id || 'global'} pageProblem={problem} drafts={drafts.current} onClose={onClose} />;
}

function DeepSeekGate({ status, ext }) {
  const checking = status === 'checking';
  const outdated = status === 'outdated';
  const Icon = checking ? Loader2 : Puzzle;
  const title = checking ? '正在检测扩展…' : outdated ? '请更新浏览器扩展' : '请先安装浏览器扩展';
  const hint = checking
    ? '正在确认「AC 题库 · 原站内嵌与一键提交」扩展是否可用于 DeepSeek 代理。'
    : outdated
      ? `当前扩展不支持 DeepSeek 代理请求（已安装 ${ext.version ? `v${ext.version}` : '旧版本'}，需要 v${LATEST_EXTENSION_VERSION} 及以上）。请更新扩展后刷新题目页。`
      : '未检测到「AC 题库 · 原站内嵌与一键提交」。安装并启用后刷新题目页，即可通过扩展代理使用 DeepSeek 网页版对话。';
  return <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 overflow-auto px-4 py-6 text-center">
    <span className="bg-primary/10 text-primary grid size-11 place-items-center rounded-2xl"><Icon className={`size-5 ${checking ? 'motion-safe:animate-spin' : ''}`} /></span>
    <h3 role="status" className="text-base font-semibold">{title}</h3>
    <p className="text-muted-foreground max-w-md text-sm leading-relaxed">{hint}</p>
    {outdated && ext.diff?.changes?.length > 0 && <ul className="text-muted-foreground max-w-md list-disc space-y-1 pl-5 text-left text-xs">
      {ext.diff.changes.slice(0, 4).map((item) => <li key={item.version}>{item.summary}</li>)}
    </ul>}
    {!checking && <ExtensionActions className="justify-center" />}
    <p className="text-muted-foreground max-w-md text-xs leading-relaxed">也可以点顶部「站内 AI」使用自己的 API 服务商。</p>
  </div>;
}

function DeepSeekAuthBar({ auth, onSync, onOpenDeepSeek }) {
  const { status, account, bgTabEnabled, timedOut } = auth;
  if (status === 'idle') return null;

  if (status === 'legacy') {
    return (
      <div
        data-deepseek-auth-bar="true"
        data-deepseek-auth-status="legacy"
        className="border-border/70 bg-muted/30 text-muted-foreground mx-3 mt-1.5 flex min-w-0 flex-wrap items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] @sm:mx-5"
      >
        <CheckCircle2 className="text-emerald-600 dark:text-emerald-400 size-3.5 shrink-0" />
        <span className="min-w-0 flex-1">扩展已就绪，发送消息时将自动同步官网登录态。</span>
      </div>
    );
  }

  if (status === 'checking') {
    return (
      <div
        role="status"
        data-deepseek-auth-bar="true"
        data-deepseek-auth-status="checking"
        className="border-border/70 bg-muted/30 text-muted-foreground mx-3 mt-1.5 flex min-w-0 flex-wrap items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] @sm:mx-5"
      >
        <Loader2 className="size-3.5 shrink-0 motion-safe:animate-spin" />
        <span className="min-w-0 flex-1">正在静默同步 DeepSeek 登录态（最多 {DEEPSEEK_AUTO_SYNC_ATTEMPTS} 次，10 秒超时）…</span>
      </div>
    );
  }

  if (status === 'synced') {
    return (
      <div
        data-deepseek-auth-bar="true"
        data-deepseek-auth-status="synced"
        className="mx-3 mt-1.5 flex min-w-0 flex-wrap items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-700 dark:text-emerald-300 @sm:mx-5"
      >
        <CheckCircle2 className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate">
          DeepSeek 登录态已同步{account ? ` · ${account}` : ''}
        </span>
        <button
          type="button"
          onClick={() => onSync({ force: true, ignoreCooldown: true })}
          aria-label="重新同步 DeepSeek 登录态"
          title="重新校验并同步 DeepSeek 登录态"
          className="hover:bg-emerald-500/15 inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors"
        >
          <RefreshCw className="size-3" />
          <span>重新同步</span>
        </button>
      </div>
    );
  }

  const promptText = timedOut
    ? '未同步 DeepSeek 登录态（同步超过 10 秒超时），请手动打开官网登录后切回本页。'
    : bgTabEnabled === false
      ? '未同步 DeepSeek 登录态（后台静默读取已关闭），请先打开官网登录。'
      : '未同步 DeepSeek 登录态，请先打开官网登录后切回本页。';

  return (
    <div
      role="status"
      data-deepseek-auth-bar="true"
      data-deepseek-auth-status={status}
      className="mx-3 mt-1.5 flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-800 dark:text-amber-300 @sm:mx-5"
    >
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <AlertTriangle className="size-3.5 shrink-0" />
        <span className="min-w-0 break-words leading-snug">{promptText}</span>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        <a
          href={`${DEEPSEEK_ORIGIN}/`}
          target="_blank"
          rel="noreferrer"
          data-deepseek-login-link="true"
          onClick={() => onOpenDeepSeek?.()}
          className="bg-background/85 hover:bg-background inline-flex items-center gap-1 rounded-md border border-amber-500/40 px-2 py-0.5 font-medium text-amber-900 dark:text-amber-200"
        >
          <span>打开 DeepSeek 登录</span>
          <ExternalLink className="size-3" />
        </a>
        <button
          type="button"
          onClick={() => onSync({ force: true, ignoreCooldown: true })}
          aria-label="重新同步 DeepSeek 登录态"
          className="hover:bg-amber-500/15 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium transition-colors"
        >
          <RefreshCw className="size-3" />
          <span>重新同步</span>
        </button>
      </div>
    </div>
  );
}

function Workspace({ pageProblem, drafts, onClose }) {
  const { settings, setSettings } = useSettings();
  const pageScope = String(pageProblem?.id || 'global');
  const [other, setOther] = useState(null);
  const chat = { ...settings.chat, requireMatch: !!other };
  const scope = other?.scope || pageScope;
  const problem = other ? other.problem : pageProblem;
  const [view, setView] = useState(() => chatClient.viewOf(scope));
  const [popup, setPopup] = useState('');
  const [runner, setRunner] = useState(null);
  const [notice, setNotice] = useState('');
  const [leftOpen, setLeftOpen] = useState(false);
  const [rightOpen, setRightOpen] = useState(false);
  const dismissedHtmlKeys = useRef(new Set());
  const [dsAuth, setDsAuth] = useState({
    status: 'idle',
    account: '',
    verified: false,
    bgTabEnabled: true,
    timedOut: false,
    attempts: 0,
  });
  const ext = useExtensionReady();
  const source = chat.source === 'inline' ? 'inline' : 'deepseek';
  const isDeepSeek = source === 'deepseek';
  const inputRef = useRef(null);
  const request = useRef(null);
  const dsAuthRequest = useRef(0);
  const lastDsFocusSync = useRef(0);
  const dsAuthStatusRef = useRef('idle');
  dsAuthStatusRef.current = dsAuth.status;
  const promptShownRef = useRef(false);
  const popupRef = useRef(popup);
  popupRef.current = popup;

  useEffect(() => {
    chatClient.attach(scope);
    setView(chatClient.viewOf(scope));
    return chatClient.subscribe(scope, setView);
  }, [scope]);
  useEffect(() => {
    if (problem) updateChatGroup(scope, { problem });
  }, [scope, problem]);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (other) return;
    setNotice('');
  }, [source, other]);

  const current = scope === view.scope ? view : chatClient.viewOf(scope);
  const activeId = current.state?.activeId;
  const session = current.state?.sessions.find((item) => item.id === activeId);
  const messages = session?.messages || [];
  const running = current.running;
  const mode = session?.agent?.mode || chat.mode || 'chat';
  const artifacts = useMemo(
    () => extractChatArtifacts(messages, { streaming: running }),
    [messages, running],
  );
  const htmlKey = artifacts.htmlTriggerKey ? `${scope}/${activeId}/${artifacts.htmlTriggerKey}` : null;
  useEffect(() => {
    if (!htmlKey) return;
    if (!dismissedHtmlKeys.current.has(htmlKey)) {
      setRightOpen(true);
    }
  }, [htmlKey]);
  const toggleRight = useCallback(
    (nextValue) => {
      const next = typeof nextValue === 'boolean' ? nextValue : !rightOpen;
      if (htmlKey) {
        if (next) dismissedHtmlKeys.current.delete(htmlKey);
        else dismissedHtmlKeys.current.add(htmlKey);
      }
      setRightOpen(next);
    },
    [htmlKey, rightOpen],
  );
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
  const deepseekReady = ext.status === 'ready';
  const ready = isDeepSeek ? deepseekReady : chatReady(cfg);
  const canSend = isDeepSeek ? deepseekReady : ready;

  const checkDeepSeekAuth = useCallback(
    async ({ force = false, ignoreCooldown = true, autoPrompt = false } = {}) => {
      if (!isDeepSeek || !deepseekReady) return;
      if (!ext.hasAuthStatus) {
        setDsAuth({
          status: 'legacy',
          account: '',
          verified: false,
          bgTabEnabled: ext.deepseekBgTab !== false,
          timedOut: false,
          attempts: 0,
        });
        return;
      }
      const seq = ++dsAuthRequest.current;
      const deadline = Date.now() + DEEPSEEK_AUTO_SYNC_TIMEOUT_MS;
      setDsAuth((prev) => ({ ...prev, status: 'checking', timedOut: false }));

      let nextState = null;
      try {
        let info = null;
        let lastOk = false;
        let timedOut = false;
        let attemptsUsed = 0;

        for (let round = 0; round < DEEPSEEK_AUTO_SYNC_ATTEMPTS; round += 1) {
          const remaining = deadline - Date.now();
          if (remaining <= 0) {
            timedOut = true;
            break;
          }
          try {
            const res = await sendBridgeRequest(
              BRIDGE_TYPES.GET_AUTH_STATUS,
              {
                scope: 'deepseek',
                sync: true,
                verify: true,
                force: force || round > 0,
                ignoreCooldown,
                maxAttempts: DEEPSEEK_AUTO_SYNC_ATTEMPTS,
                timeoutMs: remaining,
              },
              { timeoutMs: Math.max(200, remaining) },
            );
            if (seq !== dsAuthRequest.current) return;
            lastOk = Boolean(res?.ok && res?.data?.deepseek);
            info = res?.data?.deepseek || null;
            if (info?.loggedIn) {
              attemptsUsed = typeof info.attempts === 'number' ? info.attempts : round + 1;
              break;
            }
            if (info?.timedOut || Date.now() >= deadline) {
              timedOut = true;
              attemptsUsed = typeof info?.attempts === 'number' ? info.attempts : round + 1;
              break;
            }
            // v2.8.0+ 扩展自身已完成最多 3 次后台探测，直接采纳结果不重复开闭标签页
            if (typeof info?.attempts === 'number' || info?.bgTabEnabled === false) {
              attemptsUsed = typeof info?.attempts === 'number' ? info.attempts : 0;
              break;
            }
            attemptsUsed = round + 1;
          } catch (err) {
            if (seq !== dsAuthRequest.current) return;
            const isTimeoutErr = Boolean(err && typeof err.message === 'string' && /超时/.test(err.message));
            timedOut = isTimeoutErr || Date.now() >= deadline - 50;
            nextState = {
              status: 'error',
              account: '',
              verified: false,
              bgTabEnabled: ext.deepseekBgTab !== false,
              timedOut,
              attempts: attemptsUsed,
            };
            break;
          }
        }

        if (seq !== dsAuthRequest.current) return;
        if (!nextState) {
          if (lastOk && info) {
            const isTimedOut = Boolean(timedOut || info.timedOut);
            nextState = {
              status: info.loggedIn ? 'synced' : 'need_login',
              account: info.account || '',
              verified: Boolean(info.verified),
              bgTabEnabled: info.bgTabEnabled !== false,
              timedOut: info.loggedIn ? false : isTimedOut,
              attempts: attemptsUsed || (typeof info.attempts === 'number' ? info.attempts : 0),
            };
          } else {
            nextState = {
              status: 'need_login',
              account: '',
              verified: false,
              bgTabEnabled: info?.bgTabEnabled !== undefined ? info.bgTabEnabled !== false : ext.deepseekBgTab !== false,
              timedOut: Boolean(timedOut || Date.now() >= deadline),
              attempts: attemptsUsed,
            };
          }
        }
      } catch {
        if (seq !== dsAuthRequest.current) return;
        nextState = {
          status: 'error',
          account: '',
          verified: false,
          bgTabEnabled: ext.deepseekBgTab !== false,
          timedOut: Date.now() >= deadline,
          attempts: 0,
        };
      }

      if (seq !== dsAuthRequest.current || !nextState) return;
      setDsAuth(nextState);

      if (nextState.status === 'synced') {
        if (popupRef.current === 'DeepSeek 未登录') {
          setPopup('');
        }
        return;
      }

      if (
        autoPrompt &&
        !popupRef.current &&
        shouldPromptDeepSeekLogin({
          isDeepSeek: true,
          extensionReady: true,
          hasAuthStatus: ext.hasAuthStatus,
          status: nextState.timedOut ? 'timeout' : nextState.status,
          openedToday: hasOpenedDeepSeekToday(),
          alreadyPrompted: promptShownRef.current,
        })
      ) {
        promptShownRef.current = true;
        setPopup('DeepSeek 未登录');
      }
    },
    [isDeepSeek, deepseekReady, ext.hasAuthStatus, ext.deepseekBgTab],
  );

  useEffect(() => {
    if (!isDeepSeek) {
      dsAuthRequest.current += 1;
      if (popupRef.current === 'DeepSeek 未登录') setPopup('');
      return;
    }
    if (!deepseekReady) return;
    checkDeepSeekAuth({ force: false, ignoreCooldown: true, autoPrompt: true });
  }, [isDeepSeek, deepseekReady, checkDeepSeekAuth]);

  useEffect(() => {
    if (!isDeepSeek || !deepseekReady || !ext.hasAuthStatus || typeof window === 'undefined') return undefined;
    const onMessage = (event) => {
      if (event.source !== window || event.origin !== location.origin || !isBridgeMessage(event.data)) return;
      if (event.data.type !== BRIDGE_TYPES.DEEPSEEK_AUTH_CHANGED) return;
      if (event.data.payload?.loggedIn) {
        if (dsAuthStatusRef.current === 'need_login' || dsAuthStatusRef.current === 'error' || dsAuthStatusRef.current === 'idle') {
          checkDeepSeekAuth({ force: false, ignoreCooldown: true });
        }
      } else {
        setDsAuth((prev) => ({ ...prev, status: 'need_login', account: '', verified: true }));
      }
    };
    const onFocusBack = () => {
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastDsFocusSync.current < 400) return;
      if (dsAuth.status === 'need_login' || dsAuth.status === 'error') {
        lastDsFocusSync.current = now;
        checkDeepSeekAuth({ force: true, ignoreCooldown: true });
      }
    };
    window.addEventListener('message', onMessage);
    window.addEventListener('focus', onFocusBack);
    document.addEventListener('visibilitychange', onFocusBack);
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('focus', onFocusBack);
      document.removeEventListener('visibilitychange', onFocusBack);
    };
  }, [isDeepSeek, deepseekReady, ext.hasAuthStatus, dsAuth.status, checkDeepSeekAuth]);

  useEffect(() => {
    if (!isDeepSeek || running || !messages.length) return;
    const last = messages[messages.length - 1];
    const errText = last?.role === 'assistant' ? String(last?.error || '') : '';
    if (/未获取到 DeepSeek 登录状态|DeepSeek 登录已失效|重新登录/.test(errText)) {
      setDsAuth((prev) => (prev.status === 'need_login' ? prev : { ...prev, status: 'need_login', account: '' }));
    }
  }, [isDeepSeek, running, messages]);
  const deepseekLabel = DEEPSEEK_MODELS.find((item) => item.id === cfg.model)?.label || cfg.model;
  const patch = (values) => setSettings((prev) => ({ ...prev, chat: { ...prev.chat, ...values } }));
  const dismiss = () => { setPopup(''); setRunner(null); };
  function pick(values) {
    setSettings((prev) => ({ ...prev, aiAssign: { ...prev.aiAssign, chat: { ...prev.aiAssign.chat, ...values } } }));
    dismiss();
    setNotice('');
  }
  function pickDeepSeek(model) {
    patch({ deepseekModel: model });
    dismiss();
    setNotice('');
  }
  function switchMode() {
    const next = mode === 'chat' ? 'agent' : 'chat';
    chatClient.session(scope, 'mode', { id: activeId, mode: next });
    patch({ mode: next });
  }
  function send(text, retry = false) {
    if (!activeId || running || !text?.trim() || other?.pending || !canSend) return;
    const result = chatClient.send({ scope, problem, settings: { ...settings, chat }, text, mode, retry });
    if (!result.ok) { setPopup('选择模型'); return; }
    if (!retry) changeInput('');
    setNotice('');
  }
  function newSession(event) {
    dismiss();
    setNotice('');
    chatClient.session(scope, 'create', { reuseEmpty: !input.trim() });
    requestAnimationFrame(() => inputRef.current?.focus());
  }
  function run(sourceCode) { setRunner(sourceCode); setPopup('运行代码'); }
  function returnToPage() {
    request.current?.abort();
    setOther(null);
    setNotice('');
  }
  async function select(group, item) {
    dismiss();
    request.current?.abort();
    setNotice('');
    if (item.path) {
      // 旧版 DeepSeek 书签：不再使用分屏，直接在新标签打开原会话
      markDeepSeekOpenedToday();
      window.open(`${DEEPSEEK_ORIGIN}${item.path}`, '_blank', 'noopener,noreferrer');
      return;
    }
    chatClient.session(group.scope, 'switch', { id: item.id });
    if (group.scope === scope && !other?.pending) return;
    if (group.scope === pageScope) {
      setOther(null);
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
      if (!controller.signal.aborted) setOther({ scope: group.scope, problem: record });
    } catch {
      if (!controller.signal.aborted) setNotice('无法载入这道题，仅供查看。请在原题继续。');
    }
  }

  const header = <>
    <div role="group" aria-label="对话来源" className="bg-muted inline-flex shrink-0 rounded-xl p-1">
      {SOURCES.map(({ id, label }) => <button key={id} type="button" aria-pressed={source === id} disabled={id === 'deepseek' && !!other?.pending} onClick={() => { if (source !== id) { dismiss(); setNotice(''); patch({ source: id }); } }} className="text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground rounded-lg px-2 py-1.5 text-xs font-medium transition-colors aria-pressed:shadow-sm @sm:px-3">{label}</button>)}
    </div>
    <span className="min-w-0 flex-1" />
    <IconButton label="新建对话" icon={Plus} disabled={!!other?.pending} onClick={newSession} />
    <IconButton label="更多操作" icon={Ellipsis} onClick={() => setPopup('更多操作')} />
  </>;

  const mobileHistoryButton = <IconButton label="会话历史" icon={History} onClick={() => setPopup('会话历史')} />;

  const leftSidebar = (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-between border-b px-3 py-2">
        <span className="truncate text-xs font-semibold">历史对话</span>
        <IconButton label="折叠左侧栏" icon={PanelLeftClose} className="size-7" onClick={() => setLeftOpen(false)} />
      </div>
      <HistoryMenu
        sidebar
        scope={scope}
        activeId={activeId}
        select={select}
        create={newSession}
        forgetDraft={(key, id) => drafts.delete(`${key}/${id}`)}
      />
    </div>
  );

  const rightSidebar = (
    <ChatArtifactSidebar
      artifacts={artifacts}
      streaming={running}
      onRun={run}
      onClose={() => toggleRight(false)}
    />
  );

  const menus = {
    '会话历史': <HistoryMenu scope={scope} activeId={activeId} select={select} create={newSession} forgetDraft={(key, id) => drafts.delete(`${key}/${id}`)} />,
    '选择模型': isDeepSeek
      ? <DeepSeekModelMenu current={cfg.model} pick={pickDeepSeek} />
      : <ModelMenu providers={providers.list} providerId={providerId} current={cfg.model} pick={pick} />,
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
    'DeepSeek 未登录': (
      <div
        data-deepseek-login-modal="true"
        data-deepseek-login-reason={dsAuth.timedOut ? 'timeout' : dsAuth.bgTabEnabled === false ? 'bg_disabled' : 'failed'}
        className="space-y-4 p-4 text-sm"
      >
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-xl border border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300">
            <AlertTriangle className="size-4" />
          </span>
          <div className="min-w-0 space-y-1.5">
            <p className="font-medium leading-snug">
              {dsAuth.timedOut
                ? '静默同步 DeepSeek 登录态已超时（超过 10 秒）'
                : dsAuth.bgTabEnabled === false
                  ? '尚未同步 DeepSeek 登录态'
                  : `已静默尝试同步 DeepSeek 登录态 ${DEEPSEEK_AUTO_SYNC_ATTEMPTS} 次仍未成功`}
            </p>
            <p className="text-muted-foreground text-xs leading-relaxed">
              {dsAuth.timedOut
                ? '扩展已在后台尝试同步登录态但超过 10 秒未响应，可能尚未登录官网或当前网络较慢。是否立即打开 DeepSeek 官网进行登录？'
                : dsAuth.bgTabEnabled === false
                  ? '扩展的后台静默读取开关当前处于关闭状态，未检测到本机登录态。是否打开 DeepSeek 官网进行登录？'
                  : '可能尚未登录 DeepSeek 官网或登录态已过期。点击下方按钮跳转到 DeepSeek 官网登录，完成后切回本页即可自动同步。'}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" size="sm" onClick={dismiss}>
            暂不登录
          </Button>
          <Button asChild size="sm">
            <a
              href={`${DEEPSEEK_ORIGIN}/`}
              target="_blank"
              rel="noreferrer"
              data-initial-focus=""
              data-deepseek-login-confirm="true"
              onClick={() => {
                markDeepSeekOpenedToday();
                dismiss();
              }}
            >
              <span>打开 DeepSeek 官网登录</span>
              <ExternalLink className="size-3.5" />
            </a>
          </Button>
        </div>
      </div>
    ),
  };
  return <ChatWindow
    header={header}
    onClose={onClose}
    popup={menus[popup]}
    label={popup}
    dismiss={dismiss}
    leftSidebar={leftSidebar}
    rightSidebar={rightSidebar}
    leftOpen={leftOpen}
    rightOpen={rightOpen}
    onToggleLeft={() => setLeftOpen((prev) => !prev)}
    onToggleRight={() => toggleRight()}
    mobileHistoryButton={mobileHistoryButton}
    hasArtifact={artifacts.items.length > 0}
    hasHtmlArtifact={artifacts.hasHtml}
    floatOnTop={chat.floatOnTop === true}
  >
    <div className="text-muted-foreground flex shrink-0 items-center gap-2 px-3 pt-2 text-xs @sm:px-5">
      <span className="truncate">{scope === 'global' ? '未绑定题目' : `${scope} · ${problem?.titleZh || problem?.title || '历史记录'}`}</span>
      {other && <button className="text-primary shrink-0 font-medium" onClick={returnToPage}>返回当前题</button>}
      {messages.length > 0 && <button type="button" className="ml-auto max-w-[40%] shrink-0 truncate" onClick={() => {
        const v = window.visualViewport;
        const isCompact = (v?.width || window.innerWidth) < 768 || (v?.height || window.innerHeight) < 420;
        if (isCompact) setPopup('会话历史');
        else setLeftOpen(true);
      }}>{session.title}</button>}
    </div>
    {isDeepSeek && !deepseekReady ? <DeepSeekGate status={ext.status} ext={ext} /> : <>
      {isDeepSeek && deepseekReady && <DeepSeekAuthBar auth={dsAuth} onSync={checkDeepSeekAuth} onOpenDeepSeek={() => markDeepSeekOpenedToday()} />}
      <ChatMessages key={draftKey} messages={messages} running={running} run={run} retry={() => send(messages.findLast((item) => item.role === 'user' && !item.hidden && !item.agentReport)?.content, true)}>
        <div className="m-auto flex w-full max-w-md flex-col items-center gap-3 py-5 text-center">
          <div className="bg-primary/10 text-primary grid size-12 place-items-center rounded-2xl"><Bot className="size-6" /></div>
          <div><h3 className="text-lg font-semibold">{mode === 'agent' ? '一起验证你的思路' : '从哪里开始？'}</h3>
            <p className="text-muted-foreground mt-1 text-xs leading-5">{mode === 'agent' ? `Agent 可在浏览器运行代码，最多自动验证 ${AGENT_MAX_ROUNDS} 轮。` : '选择一个方向，或直接输入问题。'}</p>
          </div>
          <div className="flex flex-wrap justify-center gap-1.5">{prompts.map(([Icon, label, text, hint]) => <Button key={label} disabled={!activeId || !!other?.pending || !canSend} size="sm" className="gap-1.5 rounded-full px-2.5" variant="outline" title={hint} onClick={() => { changeInput(text); inputRef.current?.focus(); }}><Icon />{label}</Button>)}</div>
          {isDeepSeek ? (
            <p className="text-muted-foreground text-xs leading-5">
              请求经浏览器扩展代理发送；只要浏览器已登录过{' '}
              {dsAuth.status === 'need_login' || dsAuth.status === 'error' ? (
                <span className="font-medium">chat.deepseek.com</span>
              ) : (
                <a className="text-primary hover:underline" href={`${DEEPSEEK_ORIGIN}/`} target="_blank" rel="noreferrer" onClick={() => markDeepSeekOpenedToday()}>chat.deepseek.com</a>
              )}
              ，扩展会在后台自动读取登录态（未登录时请先前往官网登录）。
            </p>
          )
            : !ready && <div className="text-muted-foreground text-xs"><a className="text-primary hover:underline" href="/settings#ai">配置自己的 API</a>，或切换到 <button type="button" className="text-primary hover:underline" disabled={!!other?.pending} onClick={() => { dismiss(); patch({ source: 'deepseek' }); }}>DeepSeek 网页</button></div>}
        </div>
      </ChatMessages>
      {running && <div role="status" className="text-muted-foreground shrink-0 px-4 pb-2 text-xs">{current.stage || '正在生成…'}{current.round > 0 ? ` · 第 ${current.round}/${AGENT_MAX_ROUNDS} 轮` : ''}</div>}
      {other?.pending ? <p className="px-4 pb-4 text-sm">{notice || '载入题目中…'}</p> : <div className="bg-background focus-within:border-primary/60 mx-2 mb-3 shrink-0 rounded-2xl border p-2 shadow-sm @sm:mx-4 @sm:mb-4">
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="sm" className="text-muted-foreground h-7 gap-1 px-1.5" onClick={() => setPopup('附带上下文')}><Paperclip />上下文</Button>
          <Button variant="ghost" size="sm" aria-pressed={mode === 'agent'} disabled={running} title="让模型在浏览器自动运行代码并根据结果迭代" className="text-muted-foreground aria-pressed:text-primary aria-pressed:bg-primary/10 h-7 gap-1 px-1.5" onClick={switchMode}><Sparkles />Agent</Button>
          <Button variant="ghost" size="sm" className="text-muted-foreground ml-auto h-7 gap-1 px-1.5" onClick={() => run({ code: getCurrentCode(problem ? `${problem.platform}:${problem.id}` : null, { requireMatch: !!other }), language: getCurrentEditorLang() })}><CodeXml />试跑</Button>
        </div>
        <textarea ref={inputRef} disabled={!activeId || !canSend} aria-label="向 AI 提问" rows={2} value={input} onChange={(event) => changeInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229 && (event.metaKey || event.ctrlKey || !matchMedia('(pointer: coarse)').matches)) {
              event.preventDefault(); send(input);
            }
          }} placeholder={isDeepSeek ? '向 DeepSeek 提问…' : '向 AI 提问…'} className="block max-h-[18dvh] min-h-8 w-full resize-none bg-transparent px-2 py-1.5 text-base leading-5 outline-none @sm:text-sm" />
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="sm" aria-label="选择模型" title={isDeepSeek ? deepseekLabel : cfg.model || '选择模型'} className="min-w-0 gap-1 px-1.5" onClick={() => setPopup('选择模型')}><span className="truncate">{isDeepSeek ? deepseekLabel : cfg.model || '选择模型'}</span><ChevronDown /></Button>
          {!isDeepSeek && <Button variant="ghost" size="sm" aria-label="思考强度" className="text-muted-foreground shrink-0 gap-1 px-1.5" onClick={() => setPopup('思考强度')}><Brain /><span><span className="hidden @sm:inline">思考 · </span>{efforts[cfg.thinking] || '自动'}</span></Button>}
          {isDeepSeek && <span className="text-muted-foreground hidden truncate text-[11px] @sm:inline">经扩展代理</span>}
          <Button type="button" aria-label={running ? '停止生成' : '发送'} size="icon" className="ml-auto size-9 shrink-0 rounded-full" disabled={!running && (!input.trim() || !activeId || !canSend)} onClick={() => running ? chatClient.stop(scope) : send(input)}>{running ? <Square className="fill-current" /> : <ArrowUp />}</Button>
        </div>
      </div>}
    </>}
  </ChatWindow>;
}
