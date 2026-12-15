/**
 * AI 对话会话状态的纯逻辑（Web Worker 与主线程共用）。
 *
 * 不触碰 localStorage / window / fetch，因此：
 *  - worker 内可以直接跑（与 React 生命周期彻底解耦，切页不会中断流）；
 *  - node --test 可以直接覆盖（见 test/chat-engine-core.test.mjs）。
 *
 * 状态形状与 lib/chat-store.js 的持久化格式一致：
 *   { activeId, sessions: [{ id, title, createdAt, updatedAt, renamed, agent, messages }] }
 *
 * 约定：**运行时不要在每次消息更新后重新排序/截断**（那会让会话下拉在流式
 * 过程中反复跳动）。normalize 只在 hydrate 时调用一次。
 */

import { MAX_MESSAGES, MAX_SESSIONS, normalizeChatState } from './chat-store.js';

export { MAX_MESSAGES, MAX_SESSIONS };
/** 用首条用户消息自动生成会话标题时截取的字数。 */
export const TITLE_FROM_MSG = 12;
/** 默认会话标题（与 lib/chat-store.js 的 createSession 保持一致）。 */
export const DEFAULT_SESSION_TITLE = '新会话';

export const emptyState = () => ({ activeId: null, sessions: [] });

/** 载入态归一化（排序 / 截断 / 过滤非法项）。 */
export function normalizeSessions(raw) {
  return normalizeChatState(raw);
}

export function sessionOf(state, id) {
  if (!state || !Array.isArray(state.sessions)) return null;
  return state.sessions.find((s) => s.id === id) || null;
}

export function messagesOf(state, sessionId) {
  return sessionOf(state, sessionId)?.messages || [];
}

export function activeSessionOf(state) {
  return state?.activeId ? sessionOf(state, state.activeId) : null;
}

export function activeMessagesOf(state) {
  return activeSessionOf(state)?.messages || [];
}

export function beforeLastTurn(state, sessionId) {
  const messages = messagesOf(state, sessionId);
  const index = messages.findLastIndex((message) => message.role === 'user' && !message.hidden && !message.agentReport);
  return index < 0 ? state : replaceSession(state, sessionId, { messages: messages.slice(0, index) });
}

const DEFAULT_CREATED_AT = (now) => (Number.isFinite(now) ? now : Date.now());

/** 原地替换某个会话（保持数组顺序，不触发重排）。 */
function replaceSession(state, id, patch) {
  if (!state || !Array.isArray(state.sessions)) return state;
  let changed = false;
  const sessions = state.sessions.map((s) => {
    if (s.id !== id) return s;
    changed = true;
    return typeof patch === 'function' ? patch(s) : { ...s, ...patch };
  });
  return changed ? { ...state, sessions } : state;
}

/** 新建会话并置为 active。 */
export function createSession(state, { id, title, now, rand = Math.random } = {}) {
  const base = state || emptyState();
  const ts = DEFAULT_CREATED_AT(now);
  const sid = id || `s${ts.toString(36)}${String(rand()).slice(2, 6)}`;
  const session = {
    id: sid,
    title: (typeof title === 'string' && title.trim()) || DEFAULT_SESSION_TITLE,
    createdAt: ts,
    updatedAt: ts,
    messages: [],
  };
  const sessions = [session, ...(base.sessions || [])].slice(0, MAX_SESSIONS);
  return { activeId: sid, sessions };
}

export function switchSession(state, id) {
  if (!state || !sessionOf(state, id)) return state;
  return { ...state, activeId: id };
}

export function renameSession(state, id, title) {
  const text = String(title || '').trim();
  if (!state || !id || !text) return state;
  return replaceSession(state, id, (s) => ({ ...s, title: text, renamed: true, updatedAt: Date.now() }));
}

/** 删除会话；删 active 时回落到剩余第一个（可能为 null）。 */
export function deleteSession(state, id) {
  if (!state || !id) return state;
  const sessions = state.sessions.filter((s) => s.id !== id);
  if (sessions.length === state.sessions.length) return state;
  return {
    activeId: state.activeId === id ? sessions[0]?.id ?? null : state.activeId,
    sessions,
  };
}

/** 清空某个会话的消息（保留会话本身）。 */
export function clearSession(state, id, now = Date.now()) {
  return replaceSession(state, id, (s) => ({ ...s, messages: [], updatedAt: now }));
}

/** 设置某个会话的模式（chat / agent）。 */
export function setSessionMode(state, id, mode) {
  const target = mode === 'agent' ? 'agent' : 'chat';
  return replaceSession(state, id, (s) => ({ ...s, agent: { ...(s.agent || {}), mode: target } }));
}

/**
 * 追加一轮用户提问 + 空的 assistant 占位（streaming 标记由上层维护）。
 * 首条用户消息且未手动改名时，用前 12 字自动命名会话。
 */
export function appendTurn(state, { sessionId, text, now = Date.now() }) {
  const s = sessionOf(state, sessionId);
  if (!s) return state;
  const first = s.messages.length === 0;
  const autoTitle =
    first && !s.renamed && s.messages[0]?.role !== 'user' ? String(text || '').slice(0, TITLE_FROM_MSG) : null;
  const messages = [
    ...s.messages,
    { role: 'user', content: String(text || ''), ts: now },
    { role: 'assistant', content: '', streaming: true },
  ];
  return replaceSession(state, sessionId, {
    messages: messages.slice(-MAX_MESSAGES),
    updatedAt: now,
    ...(autoTitle ? { title: autoTitle } : {}),
  });
}

/** 向会话追加一条消息（Agent 回灌报告等），保持上限。 */
export function appendMessage(state, { sessionId, message, now = Date.now() }) {
  const s = sessionOf(state, sessionId);
  if (!s || !message) return state;
  return replaceSession(state, sessionId, {
    messages: [...s.messages, message].slice(-MAX_MESSAGES),
    updatedAt: now,
  });
}

/**
 * 修补最后一条 assistant 消息（流式增量 / 结束 / 出错都走这里）。
 * `patch` 可以是对象或 (msg, session) => msg。
 */
export function patchLastAssistant(state, sessionId, patch) {
  const s = sessionOf(state, sessionId);
  if (!s || !s.messages.length) return state;
  let idx = -1;
  for (let i = s.messages.length - 1; i >= 0; i--) {
    if (s.messages[i].role === 'assistant') {
      idx = i;
      break;
    }
  }
  if (idx < 0) return state;
  const cur = s.messages[idx];
  const next = typeof patch === 'function' ? patch(cur, s) : { ...cur, ...patch };
  if (next === cur) return state;
  const messages = s.messages.slice();
  messages[idx] = next;
  return replaceSession(state, sessionId, { messages });
}

/** 流式增量：写入正文与思考过程（reasoning 为空时清掉旧值）。 */
export function applyDelta(state, { sessionId, content, reasoning }) {
  return patchLastAssistant(state, sessionId, (m) => ({
    ...m,
    content: String(content || ''),
    reasoning: reasoning || undefined,
    streaming: true,
  }));
}

/** 去掉会话末尾的 assistant 消息（「重试」前清理出错的那一条）。 */
export function dropTrailingAssistant(state, sessionId) {
  const s = sessionOf(state, sessionId);
  if (!s) return state;
  const messages = s.messages.slice();
  while (messages.length && messages[messages.length - 1].role === 'assistant') messages.pop();
  if (messages.length === s.messages.length) return state;
  return replaceSession(state, sessionId, { messages });
}
