import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MAX_MESSAGES,
  appendMessage,
  appendTurn,
  applyDelta,
  clearSession,
  createSession,
  deleteSession,
  dropTrailingAssistant,
  emptyState,
  messagesOf,
  patchLastAssistant,
  renameSession,
  setSessionMode,
  switchSession,
} from '../lib/chat-engine-core.mjs';

const seed = () =>
  createSession(emptyState(), { id: 's1', title: '默认会话', now: 1000, rand: () => 0.5 });

test('createSession: 新会话置顶并激活', () => {
  const st = seed();
  assert.equal(st.activeId, 's1');
  assert.equal(st.sessions.length, 1);
  assert.equal(st.sessions[0].title, '默认会话');

  const st2 = createSession(st, { id: 's2', now: 2000 });
  assert.equal(st2.activeId, 's2');
  assert.deepEqual(
    st2.sessions.map((s) => s.id),
    ['s2', 's1'],
  );
});

test('appendTurn: 追加提问与 assistant 占位，首条消息自动命名', () => {
  const st = appendTurn(seed(), { sessionId: 's1', text: '这道题的贪心策略为什么正确？', now: 1100 });
  const s = st.sessions[0];
  assert.equal(s.messages.length, 2);
  assert.equal(s.messages[0].role, 'user');
  assert.equal(s.messages[0].content, '这道题的贪心策略为什么正确？');
  assert.equal(s.messages[1].role, 'assistant');
  assert.equal(s.messages[1].streaming, true);
  // 标题取前 12 字
  assert.equal(s.title, '这道题的贪心策略为什么正'); // 截前 12 字
});

test('appendTurn: 手动改名后不再自动改标题', () => {
  let st = renameSession(seed(), 's1', '我的会话');
  st = appendTurn(st, { sessionId: 's1', text: '第二条提问', now: 1200 });
  assert.equal(st.sessions[0].title, '我的会话');
});

test('applyDelta: 写入正文与思考过程', () => {
  let st = appendTurn(seed(), { sessionId: 's1', text: 'q', now: 1100 });
  st = applyDelta(st, { sessionId: 's1', content: '部分回复', reasoning: '先想一下' });
  const last = st.sessions[0].messages.at(-1);
  assert.equal(last.content, '部分回复');
  assert.equal(last.reasoning, '先想一下');
  assert.equal(last.streaming, true);

  st = applyDelta(st, { sessionId: 's1', content: '完整回复', reasoning: '' });
  assert.equal(st.sessions[0].messages.at(-1).reasoning, undefined);
});

test('patchLastAssistant: 只改最后一条 assistant', () => {
  let st = appendTurn(seed(), { sessionId: 's1', text: 'q', now: 1100 });
  st = patchLastAssistant(st, 's1', { streaming: false, error: '已停止生成' });
  assert.equal(st.sessions[0].messages.at(-1).error, '已停止生成');
  assert.equal(st.sessions[0].messages[0].error, undefined);
});

test('appendMessage: 追加隐藏的回灌报告', () => {
  let st = appendTurn(seed(), { sessionId: 's1', text: 'q', now: 1100 });
  st = appendMessage(st, {
    sessionId: 's1',
    message: { role: 'user', content: '【沙盒运行结果】1/1 通过', hidden: true, agentReport: true },
    now: 1200,
  });
  assert.equal(st.sessions[0].messages.length, 3);
  assert.equal(st.sessions[0].messages[2].agentReport, true);
});

test('dropTrailingAssistant: 重试前清理出错的 assistant', () => {
  let st = appendTurn(seed(), { sessionId: 's1', text: 'q', now: 1100 });
  st = dropTrailingAssistant(st, 's1');
  assert.deepEqual(
    st.sessions[0].messages.map((m) => m.role),
    ['user'],
  );
});

test('消息数量上限：只保留最新 MAX_MESSAGES 条', () => {
  let st = seed();
  for (let i = 0; i < MAX_MESSAGES; i++) {
    st = appendMessage(st, { sessionId: 's1', message: { role: 'user', content: `m${i}` }, now: 1000 + i });
  }
  st = appendTurn(st, { sessionId: 's1', text: 'last', now: 9999 });
  const msgs = messagesOf(st, 's1');
  assert.equal(msgs.length, MAX_MESSAGES);
  assert.equal(msgs.at(-1).role, 'assistant');
  assert.equal(msgs.at(-2).content, 'last');
});

test('switchSession / renameSession / deleteSession / clearSession', () => {
  let st = createSession(seed(), { id: 's2', now: 2000 });
  st = switchSession(st, 's1');
  assert.equal(st.activeId, 's1');
  assert.equal(switchSession(st, '不存在'), st);

  st = renameSession(st, 's1', '  重命名  ');
  assert.equal(st.sessions.find((s) => s.id === 's1').title, '重命名');

  st = clearSession(st, 's2');
  assert.deepEqual(st.sessions.find((s) => s.id === 's2').messages, []);

  st = deleteSession(st, 's1');
  assert.equal(st.activeId, 's2');
  st = deleteSession(st, 's2');
  assert.equal(st.activeId, null);
  assert.equal(st.sessions.length, 0);
});

test('setSessionMode: 只接受 chat / agent', () => {
  let st = setSessionMode(seed(), 's1', 'agent');
  assert.equal(st.sessions[0].agent.mode, 'agent');
  st = setSessionMode(st, 's1', 'nonsense');
  assert.equal(st.sessions[0].agent.mode, 'chat');
});

test('不存在的会话是 no-op', () => {
  const st = seed();
  assert.equal(appendTurn(st, { sessionId: 'nope', text: 'x' }), st);
  assert.equal(patchLastAssistant(st, 'nope', { content: 'x' }), st);
  assert.equal(applyDelta(st, { sessionId: 'nope', content: 'x' }), st);
});
