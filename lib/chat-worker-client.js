'use client';

/**
 * AI 对话引擎的主线程客户端（模块级单例）。
 *
 * 角色：UI 与 Web Worker 之间唯一的桥。组件订阅它、把「发送 / 停止 / 会话操作」
 * 转成 worker 消息；worker 回来的一切（流式增量、快照、落盘请求、沙盒 RPC）
 * 也由这里分发。
 *
 * 为什么是单例：`AiFab` / `IdePage` 里的面板会随路由与侧栏开关反复挂载卸载，
 * 而引擎必须活得比它们久。模块单例挂在 globalThis 上（HMR 也复用同一份）。
 *
 * 降级：浏览器不支持 Worker（或 worker 脚本 404 / 抛错）时，自动改用同一份
 * 编排逻辑在主线程内联运行（lib/chat-worker-core.mjs），功能不变，只是失去
 * 「不占主线程」的好处。
 */

import { agentSystemPrompt, formatAgentReport } from './ai-agent.mjs';
import { runAgentSandboxBatch, stopAgentSandbox } from './ai-agent-runner.js';
import { buildSystemPrompt, contextSamples, contextSwitches } from './chat-context.mjs';
import { applyDelta } from './chat-engine-core.mjs';
import { chatReady, resolveChatCfg, sendChat } from './chat.js';
import { clearDeepSeekConversations, runBrowserDeepSeekChat } from './deepseek-bridge.js';
import { loadSessions, saveSessions } from './chat-store.js';
import { createChatWorkerCore } from './chat-worker-core.mjs';
import { getCurrentCode } from './editor-bridge.js';
import { on as onIdeBus } from './ide-bus.js';
import { toast } from './toast.js';

const ENGINE_KEY = '__acChatEngine__';
const DEFAULT_SCOPE = 'global';

/** `${platform}:${id}` → 最近一次编译器运行结果（供上下文注入）。 */
const runResultCache = new Map();
// 模块级订阅：不依赖任何组件的挂载周期（切页后仍能拿到运行结果）。
onIdeBus('run-finished', (payload) => {
  const key = payload?.problemKey;
  if (key) runResultCache.set(key, payload);
});

export function readChatContext(problem, chatCfg) {
  const switches = contextSwitches(chatCfg);
  const problemKey = problem?.platform && problem?.id ? `${problem.platform}:${problem.id}` : null;
  const runResult = switches.includeRunErrors && problemKey ? runResultCache.get(problemKey) : null;
  const code = switches.includeCode ? getCurrentCode(problemKey, { requireMatch: chatCfg?.requireMatch }) : '';
  return buildSystemPrompt(problem, { ...switches, runResult }, code);
}

function createEngine() {
  /** scope → 最近一次完整会话状态 */
  const states = new Map();
  /** scope → { running, stage, round } */
  const runtimes = new Map();
  /** scope → Set<fn> */
  const subs = new Map();
  /** 全局订阅（悬浮按钮的「其他会话生成中」角标） */
  const activitySubs = new Set();
  /** 已向引擎发起过 hydrate 的 scope */
  const hydrated = new Set();
  const stopping = new Set();

  let worker = null;
  let inline = null; // 降级用的主线程编排器
  let unsupported = false;
  /** DeepSeek 在途请求（由主线程执行，可在停止生成时中止扩展代理） */
  const deepseekRuns = new Map();

  /** 与站内 AI 共用的 sendChat 入口：DeepSeek 走扩展代理，其余走原 HTTP 实现。 */
  function engineSendChat(args) {
    if (args?.cfg?.source === 'deepseek') return runBrowserDeepSeekChat(args);
    return sendChat(args);
  }

  function handleDeepSeekRun(msg) {
    if (!msg || typeof msg !== 'object' || !msg.runId) return;
    const runId = String(msg.runId);
    const controller = new AbortController();
    deepseekRuns.set(runId, controller);
    const sendBack = (data) => {
      if (!worker) return;
      try {
        worker.postMessage(data);
      } catch {}
    };
    runBrowserDeepSeekChat({
      messages: msg.messages || [],
      cfg: msg.cfg || {},
      signal: controller.signal,
      onDelta: (_delta, content, reasoning) => {
        sendBack({ t: 'deepseek-delta', runId, content: String(content || ''), reasoning: String(reasoning || '') });
      },
    })
      .then((content) => {
        sendBack({ t: 'deepseek-done', runId, content: String(content || '') });
      })
      .catch((err) => {
        sendBack({
          t: 'deepseek-done',
          runId,
          error: err?.message || '请求失败',
          aborted: controller.signal.aborted || err?.name === 'AbortError',
        });
      })
      .finally(() => {
        deepseekRuns.delete(runId);
      });
  }

  /* ---------- 视图状态 ---------- */

  function runtimeOf(scope) {
    return runtimes.get(scope) || { running: false, stage: '', round: 0 };
  }

  function viewOf(scope) {
    const key = String(scope || DEFAULT_SCOPE);
    return { scope: key, state: states.get(key) || null, ...runtimeOf(key) };
  }

  function emit(scope) {
    const set = subs.get(scope);
    if (!set || !set.size) return;
    const view = viewOf(scope);
    for (const fn of [...set]) {
      try {
        fn(view);
      } catch {}
    }
  }

  function emitActivity() {
    if (!activitySubs.size) return;
    const runningScopes = [];
    for (const [scope, r] of runtimes) if (r.running) runningScopes.push(scope);
    for (const fn of [...activitySubs]) {
      try {
        fn({ runningScopes });
      } catch {}
    }
  }

  /* ---------- worker ⇄ 主线程 ---------- */

  function persistToStorage(scope, state) {
    saveSessions(scope, state);
    // 同标签页收不到 storage 事件：显式通知 IDE 把对话镜像进 workspace.json。
    try {
      window.dispatchEvent(new CustomEvent('ysc-chat-saved', { detail: { scope } }));
    } catch {}
  }

  async function handleSandboxRequest({ scope, runId, reqs, req, samples }) {
    if (!hydrated.has(scope) || stopping.has(scope)) return;
    try {
      const list = Array.isArray(reqs) && reqs.length ? reqs : req ? [req] : [];
      const runs = await runAgentSandboxBatch(list, {
        scope,
        samples: samples || [],
        onStage: (stage) => postMsg({ t: 'sandbox-stage', runId, stage }),
      });
      postMsg({ t: 'sandbox-answer', runId, report: formatAgentReport({ runs }) });
    } catch (exn) {
      if (exn?.name === 'AbortError') return;
      postMsg({
        t: 'sandbox-answer',
        runId,
        report: `【沙盒运行结果】沙盒启动失败：${exn?.message || exn}`,
      });
    }
  }

  function onMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    const scope = String(msg.scope || DEFAULT_SCOPE);
    switch (msg.t) {
      case 'snapshot':
        states.set(scope, msg.state);
        runtimes.set(scope, {
          running: Boolean(msg.running),
          stage: msg.stage || '',
          round: msg.round || 0,
        });
        emit(scope);
        emitActivity();
        break;
      case 'stream': {
        const st = states.get(scope);
        if (!st) break;
        states.set(
          scope,
          applyDelta(st, { sessionId: msg.sessionId, content: msg.content, reasoning: msg.reasoning }),
        );
        emit(scope);
        break;
      }
      case 'running': {
        if (!msg.running) stopping.delete(scope);
        runtimes.set(scope, { ...runtimeOf(scope), running: Boolean(msg.running) });
        emit(scope);
        emitActivity();
        break;
      }
      case 'stage':
        runtimes.set(scope, { ...runtimeOf(scope), stage: msg.stage || '', round: msg.round || 0 });
        emit(scope);
        break;
      case 'persist':
        persistToStorage(scope, msg.state);
        break;
      case 'error':
        if (msg.message) toast.error(`发送失败：${msg.message}`);
        break;
      case 'sandbox-run':
        void handleSandboxRequest(msg);
        break;
      case 'deepseek-run':
        handleDeepSeekRun(msg);
        break;
      case 'deepseek-abort': {
        const controller = deepseekRuns.get(String(msg.runId || ''));
        if (controller) {
          try {
            controller.abort();
          } catch {}
        }
        break;
      }
      default:
        break;
    }
  }

  /**
   * 内联降级：与 worker 使用完全相同的编排核心，只是 post 直接回调到本线程。
   * 沙盒在同一线程直接执行（与改造前的行为一致）。
   */
  function fallbackToInline(reason) {
    if (inline) return;
    try {
      worker?.terminate();
    } catch {}
    worker = null;
    if (reason) console.warn('[chat] worker 不可用，改为主线程运行：', reason);
    for (const controller of deepseekRuns.values()) {
      try {
        controller.abort();
      } catch {}
    }
    deepseekRuns.clear();
    inline = createChatWorkerCore({
      sendChat: engineSendChat,
      post: onMessage,
      requestSandbox: async ({ scope, reqs, req, samples, onStage }) => {
        const list = Array.isArray(reqs) && reqs.length ? reqs : req ? [req] : [];
        const runs = await runAgentSandboxBatch(list, { scope, samples: samples || [], onStage });
        return { report: formatAgentReport({ runs }) };
      },
      cancelSandbox: stopAgentSandbox,
    });
    // 把已知状态灌回内联引擎，避免切到降级后丢失上下文
    for (const scope of hydrated) {
      inline.handle({ t: 'hydrate', scope, state: states.get(scope) });
    }
  }

  function ensure() {
    if (worker || inline) return;
    if (typeof Worker === 'undefined' || typeof window === 'undefined') {
      unsupported = true;
      fallbackToInline(null);
      return;
    }
    try {
      worker = new Worker(new URL('./chat-worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = (ev) => onMessage(ev.data);
      worker.onerror = (e) => {
        fallbackToInline(e?.message || 'worker error');
      };
    } catch (exn) {
      fallbackToInline(exn?.message || exn);
    }
  }

  function postMsg(msg) {
    ensure();
    if (inline) {
      inline.handle(msg);
      return;
    }
    try {
      worker?.postMessage(msg);
    } catch (exn) {
      fallbackToInline(exn?.message || exn);
      inline?.handle(msg);
    }
  }

  /* ---------- 对外 API ---------- */

  /** 挂载某 scope：首次从 localStorage 载入，之后只请求快照。 */
  function attach(scope) {
    const key = String(scope || DEFAULT_SCOPE);
    if (!hydrated.has(key)) {
      hydrated.add(key);
      postMsg({ t: 'hydrate', scope: key, state: loadSessions(key) });
    } else {
      postMsg({ t: 'attach', scope: key });
    }
    return key;
  }

  /**
   * 发送一轮提问。system 提示词必须在这里（主线程）构建：worker 拿不到
   * Monaco 里的当前代码。返回 {ok:false, reason} 让面板提示未配置接口。
   */
  function send({ scope, problem, settings, text, mode, retry = false }) {
    const key = String(scope || DEFAULT_SCOPE);
    const cfg = resolveChatCfg(settings);
    if (!chatReady(cfg)) return { ok: false, reason: 'not-configured' };
    if (!String(text || '').trim()) return { ok: false, reason: 'empty' };

    const chatCfg = settings?.chat || {};
    const systemBase = readChatContext(problem, chatCfg);
    const samples = contextSamples(problem, chatCfg);
    const system =
      mode === 'agent' ? `${systemBase}\n\n${agentSystemPrompt({ hasSamples: samples.length > 0 })}` : systemBase;

    if (!hydrated.has(key)) attach(key);
    postMsg({
      t: 'send',
      scope: key,
      payload: { text: String(text), cfg, mode: mode === 'agent' ? 'agent' : 'chat', system, samples, retry },
    });
    return { ok: true };
  }

  function stop(scope) {
    const key = String(scope || DEFAULT_SCOPE);
    if (runtimeOf(key).running) stopping.add(key);
    stopAgentSandbox(key);
    postMsg({ t: 'stop', scope: key });
  }

  /** 会话操作：create / switch / rename / delete / clear / mode。 */
  function session(scope, action, extra = {}) {
    const key = String(scope || DEFAULT_SCOPE);
    if (!hydrated.has(key)) attach(key);
    postMsg({ t: 'session', scope: key, action, ...extra });
  }

  function subscribe(scope, fn) {
    const key = String(scope || DEFAULT_SCOPE);
    if (!subs.has(key)) subs.set(key, new Set());
    subs.get(key).add(fn);
    return () => {
      const set = subs.get(key);
      if (!set) return;
      set.delete(fn);
      if (!set.size) subs.delete(key);
    };
  }

  function subscribeActivity(fn) {
    activitySubs.add(fn);
    // 立即回一次当前状态，避免挂载瞬间角标与真实状态不一致
    const runningScopes = [];
    for (const [scope, r] of runtimes) if (r.running) runningScopes.push(scope);
    try {
      fn({ runningScopes });
    } catch {}
    return () => activitySubs.delete(fn);
  }

  /** 清空全部对话（设置页调用）：丢掉引擎内存态，下次挂载重新载入。 */
  function reset() {
    for (const scope of hydrated) stopAgentSandbox(scope);
    for (const controller of deepseekRuns.values()) {
      try {
        controller.abort();
      } catch {}
    }
    deepseekRuns.clear();
    clearDeepSeekConversations();
    stopping.clear();
    states.clear();
    runtimes.clear();
    hydrated.clear();
    postMsg({ t: 'reset' });
    emitActivity();
  }

  return {
    attach,
    send,
    stop,
    session,
    subscribe,
    subscribeActivity,
    viewOf,
    reset,
    /** 仅供测试/排障：当前引擎运行模式。 */
    mode: () => (inline ? 'inline' : worker ? 'worker' : 'idle'),
    /** 仅供测试：强制走内联降级。 */
    __fallback: () => fallbackToInline('forced'),
    isUnsupported: () => unsupported,
  };
}

/** 惰性单例：SSR 阶段不创建（Worker / localStorage 都不存在）。 */
function engine() {
  if (typeof window === 'undefined') return null;
  if (!globalThis[ENGINE_KEY]) globalThis[ENGINE_KEY] = createEngine();
  return globalThis[ENGINE_KEY];
}

export const chatClient = {
  attach(scope) {
    return engine()?.attach(scope);
  },
  send(args) {
    const e = engine();
    if (!e) return { ok: false, reason: 'ssr' };
    return e.send(args);
  },
  stop(scope) {
    engine()?.stop(scope);
  },
  session(scope, action, extra) {
    engine()?.session(scope, action, extra);
  },
  subscribe(scope, fn) {
    const e = engine();
    if (!e) return () => {};
    return e.subscribe(scope, fn);
  },
  subscribeActivity(fn) {
    const e = engine();
    if (!e) return () => {};
    return e.subscribeActivity(fn);
  },
  viewOf(scope) {
    return (
      engine()?.viewOf(scope) || {
        scope: String(scope || 'global'),
        state: null,
        running: false,
        stage: '',
        round: 0,
      }
    );
  },
  reset() {
    // 不主动创建引擎：没打开过对话时清空只需要清 localStorage
    if (typeof window === 'undefined') return;
    globalThis[ENGINE_KEY]?.reset();
  },
  mode() {
    return engine()?.mode() || 'idle';
  },
  __fallback() {
    engine()?.__fallback();
  },
};

export default chatClient;
