/**
 * AI 对话引擎的编排核心（纯逻辑，不直接碰网络 / DOM / 存储）。
 *
 * 这就是「方案 C」的关键：编排逻辑运行在 Web Worker（lib/chat-worker.js）里，
 * 不再挂在 React 组件上，所以题目页切换（组件卸载）不会中止在途的流式回复。
 *
 * 依赖全部注入，便于 node --test 覆盖：
 *   sendChat({messages, cfg, signal, onDelta}) → Promise<string>
 *   post(message)                         向主线程发消息
 *   requestSandbox({scope, reqs, req, samples}) → Promise<{report}>
 *   cancelSandbox(scope)                  终止该 scope 的沙盒（停止生成时）
 *
 * 主线程只负责三件「worker 做不了」的事：写 localStorage（persist 消息）、
 * 读 Monaco 代码（构造 system 提示词）、跑 wasm 沙盒（sandbox-run RPC）。
 */

import { AGENT_MAX_ROUNDS, agentRoundExceeded, extractRunRequests, stripRunBlocks } from './ai-agent.mjs';
import {
  applyDelta,
  appendMessage,
  appendTurn,
  beforeLastTurn,
  clearSession,
  createSession,
  deleteSession,
  dropTrailingAssistant,
  emptyState,
  messagesOf,
  normalizeSessions,
  patchLastAssistant,
  renameSession,
  setSessionMode,
  switchSession,
} from './chat-engine-core.mjs';

/** 流式过程中的落盘节流间隔（毫秒）；结构变化与结束时立即落盘。 */
export const PERSIST_DELAY = 250;
/** 随请求发送的历史消息条数上限。 */
export const MAX_HISTORY = 20;

export function createChatWorkerCore({
  sendChat,
  post,
  requestSandbox,
  cancelSandbox,
  now = () => Date.now(),
  schedule = (fn, ms) => setTimeout(fn, ms),
  cancel = (t) => clearTimeout(t),
  persistDelay = PERSIST_DELAY,
  maxHistory = MAX_HISTORY,
} = {}) {
  if (typeof sendChat !== 'function') throw new Error('createChatWorkerCore: 缺少 sendChat');
  if (typeof post !== 'function') throw new Error('createChatWorkerCore: 缺少 post');

  /** scope → 会话状态（持久化形状） */
  const states = new Map();
  /** scope → 运行时状态（不落盘） */
  const runtimes = new Map();

  const safePost = (msg) => {
    try {
      post(msg);
    } catch {
      /* 主线程已销毁时忽略 */
    }
  };

  function rt(scope) {
    let r = runtimes.get(scope);
    if (!r) {
      r = {
        running: false,
        stage: '',
        round: 0,
        ctrl: null,
        sessionId: null,
        samples: [],
        dirty: false,
        timer: null,
      };
      runtimes.set(scope, r);
    }
    return r;
  }

  function emitSnapshot(scope) {
    const r = rt(scope);
    safePost({
      t: 'snapshot',
      scope,
      state: states.get(scope) || emptyState(),
      running: r.running,
      stage: r.stage,
      round: r.round,
    });
  }

  /**
   * 落盘：immediate=true 时立刻发（结构变化 / 流结束）；否则按 persistDelay
   * 节流合并，避免每个 token 都写一次 localStorage。
   */
  function persist(scope, immediate) {
    const r = rt(scope);
    const flush = () => {
      r.dirty = false;
      r.timer = null;
      const st = states.get(scope);
      if (st) safePost({ t: 'persist', scope, state: st });
    };
    if (immediate) {
      if (r.timer) {
        cancel(r.timer);
        r.timer = null;
      }
      flush();
      return;
    }
    r.dirty = true;
    if (r.timer) return;
    r.timer = schedule(flush, persistDelay);
  }

  function setStage(scope, stage) {
    const r = rt(scope);
    r.stage = stage || '';
    safePost({ t: 'stage', scope, stage: r.stage, round: r.round });
  }

  function send(scope, payload) {
    const r = rt(scope);
    if (r.running) return; // 同一 scope 串行：重复点击不会发出第二条流
    let state = states.get(scope);
    const sessionId = state?.activeId;
    if (!state || !sessionId) return;
    const text = String(payload?.text || '').trim();
    if (!text) return;
    if (payload.retry) state = beforeLastTurn(state, sessionId);

    // 历史在追加本轮提问之前取（否则会把自己算进上下文）
    const history = messagesOf(state, sessionId)
      .filter((m) => !m.error && m.content)
      .slice(-maxHistory)
      .map(({ role, content }) => ({ role, content }));

    states.set(scope, appendTurn(setSessionMode(state, sessionId, payload.mode), { sessionId, text, now: now() }));
    r.running = true;
    r.round = 0;
    r.stage = '';
    r.sessionId = sessionId;
    r.samples = Array.isArray(payload.samples) ? payload.samples : [];
    emitSnapshot(scope);
    safePost({ t: 'running', scope, running: true });
    persist(scope, true);

    const ctrl = new AbortController();
    r.ctrl = ctrl;
    runLoop(scope, { sessionId, history, payload, ctrl, text }).catch(() => {
      /* runLoop 内部已把错误写进消息与运行时状态 */
    });
  }

  async function runLoop(scope, { sessionId, history, payload, ctrl, text }) {
    const r = rt(scope);
    const system = String(payload?.system || '');
    let turnMessages = [
      ...(system ? [{ role: 'system', content: system }] : []),
      ...history,
      { role: 'user', content: text },
    ];
    let round = 0;

    try {
      for (;;) {
        const reply = await sendChat({
          messages: turnMessages,
          cfg: payload.cfg,
          signal: ctrl.signal,
          onDelta: (_delta, content, reasoning) => {
            if (ctrl.signal.aborted) return;
            states.set(scope, applyDelta(states.get(scope), { sessionId, content, reasoning }));
            safePost({ t: 'stream', scope, sessionId, content: String(content || ''), reasoning: String(reasoning || '') });
            persist(scope, false);
          },
        });

        ctrl.signal.throwIfAborted();
        if (payload.mode !== 'agent') break;

        const reqs = extractRunRequests(reply);
        if (!reqs.length) break; // 模型没有要求验证 → 这一轮就是终稿

        if (agentRoundExceeded(round)) {
          states.set(
            scope,
            patchLastAssistant(states.get(scope), sessionId, (m) => ({
              ...m,
              content: stripRunBlocks(reply) || `本轮已验证 ${round} 次，达到自动运行上限。`,
              streaming: false,
              agent: { ...(m.agent || {}), stopped: true },
            })),
          );
          emitSnapshot(scope);
          persist(scope, true);
          break;
        }

        round += 1;
        r.round = round;
        setStage(scope, '沙盒准备中…');
        let report;
        try {
          const out = await requestSandbox?.({ scope, reqs, req: reqs[reqs.length - 1], samples: r.samples });
          report = out?.report || '【沙盒运行结果】没有返回结果。';
        } catch (exn) {
          report = `【沙盒运行结果】沙盒启动失败：${exn?.message || exn}`;
        }
        ctrl.signal.throwIfAborted();
        setStage(scope, '沙盒运行完成，等待模型继续');

        const prose = stripRunBlocks(reply);
        states.set(
          scope,
          patchLastAssistant(states.get(scope), sessionId, (m) => ({
            ...m,
            content: prose || '（已把代码提交到沙盒运行，结果见下方）',
            streaming: false,
            agent: {
              round,
              language: reqs[0].language,
              runs: reqs.length,
              ...(reqs.length > 1 ? { languages: reqs.map((q) => q.language) } : {}),
            },
          })),
        );
        states.set(
          scope,
          appendMessage(states.get(scope), {
            sessionId,
            message: { role: 'user', content: report, ts: now(), hidden: true, agentReport: true },
            now: now(),
          }),
        );
        states.set(
          scope,
          appendMessage(states.get(scope), {
            sessionId,
            message: { role: 'assistant', content: '', streaming: true },
            now: now(),
          }),
        );
        emitSnapshot(scope);
        persist(scope, true);
        const feedback = agentRoundExceeded(round) ? `${report}\n已达到自动验证上限，请直接总结，不再请求运行代码。` : report;
        turnMessages = [...turnMessages, { role: 'assistant', content: reply }, { role: 'user', content: feedback }];
      }

      states.set(
        scope,
        patchLastAssistant(states.get(scope), sessionId, (m) => ({ ...m, streaming: false })),
      );
      emitSnapshot(scope);
    } catch (e) {
      if (runtimes.get(scope) !== r) return;
      const aborted = ctrl.signal.aborted || e?.name === 'AbortError';
      states.set(
        scope,
        patchLastAssistant(states.get(scope), sessionId, (m) => ({
          ...m,
          streaming: false,
          error: aborted ? '已停止生成' : e?.message || '请求失败',
        })),
      );
      emitSnapshot(scope);
      safePost({ t: 'error', scope, message: aborted ? null : e?.message || '请求失败' });
    } finally {
      if (runtimes.get(scope) !== r) return;
      r.ctrl = null;
      r.running = false;
      r.round = 0;
      r.stage = '';
      safePost({ t: 'running', scope, running: false });
      persist(scope, true);
    }
  }

  function stop(scope) {
    const r = rt(scope);
    try {
      cancelSandbox?.(scope);
    } catch {}
    try {
      r.ctrl?.abort();
    } catch {}
  }

  function sessionOp(scope, msg) {
    const { action, id, title, mode } = msg || {};
    let st = states.get(scope) || createSession(emptyState(), { now: now() });
    switch (action) {
      case 'create':
        if (msg.reuseEmpty && !title) {
          const blank = st.sessions.find((item) => !item.renamed && !item.messages.length);
          if (blank) {
            st = switchSession(st, blank.id);
            break;
          }
        }
        st = createSession(st, { title, now: now() });
        break;
      case 'switch':
        st = switchSession(st, id);
        break;
      case 'rename':
        st = renameSession(st, id, title);
        break;
      case 'delete':
        st = deleteSession(st, id);
        if (!st.sessions.length) st = createSession(st, { now: now() });
        break;
      case 'clear':
        st = clearSession(st, id || st.activeId, now());
        break;
      case 'mode':
        st = setSessionMode(st, id || st.activeId, mode);
        break;
      case 'retry':
        st = dropTrailingAssistant(st, id || st.activeId);
        break;
      default:
        return;
    }
    states.set(scope, st);
    emitSnapshot(scope);
    persist(scope, true);
  }

  function handle(msg) {
    if (!msg || typeof msg !== 'object') return;
    const scope = String(msg.scope || 'global');
    switch (msg.t) {
      case 'hydrate': {
        // 正在跑的 scope 不被后来的 hydrate 覆盖（重复挂载 / 迟到的挂载）
        if (rt(scope).running) {
          emitSnapshot(scope);
          return;
        }
        const raw = msg.state ? normalizeSessions(msg.state) : null;
        const st = raw && raw.sessions.length ? raw : createSession(emptyState(), { now: now() });
        states.set(scope, st);
        emitSnapshot(scope);
        persist(scope, true);
        break;
      }
      case 'attach':
        emitSnapshot(scope);
        break;
      case 'send':
        send(scope, msg.payload);
        break;
      case 'stop':
        stop(scope);
        break;
      case 'stage':
        setStage(scope, msg.stage);
        break;
      case 'session':
        sessionOp(scope, msg);
        break;
      case 'reset':
        // 设置页「清空全部对话记录」：丢掉全部内存态，下次 attach 重新 hydrate
        reset();
        break;
      default:
        break;
    }
  }

  function dispose() {
    for (const scope of runtimes.keys()) {
      const r = rt(scope);
      if (r.timer) {
        cancel(r.timer);
        r.timer = null;
      }
      try {
        r.ctrl?.abort();
      } catch {}
    }
  }

  function reset() {
    dispose();
    states.clear();
    runtimes.clear();
  }

  return {
    handle,
    dispose,
    reset,
    getState: (scope) => states.get(scope) || null,
    getRuntime: (scope) => ({ ...rt(scope) }),
    /** 仅测试/调试用：当前活跃的 scope 列表。 */
    scopes: () => [...states.keys()],
    AGENT_MAX_ROUNDS,
  };
}
