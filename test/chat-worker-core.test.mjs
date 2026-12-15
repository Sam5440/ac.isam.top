import test from 'node:test';
import assert from 'node:assert/strict';

import { createChatWorkerCore } from '../lib/chat-worker-core.mjs';

/** 让链式 await 跑完（不依赖真实计时器）。 */
async function flush(times = 20) {
  for (let i = 0; i < times; i++) await Promise.resolve();
}

/** 一帧就返回的流式回复：先给半截，再给全文。 */
function reply(text) {
  return async ({ onDelta }) => {
    onDelta('', text.slice(0, 1), '');
    await Promise.resolve();
    onDelta('', text, '');
    return text;
  };
}

/** 永不结束、只在 abort 时拒绝的回复（用于「停止生成」）。 */
function hangingReply() {
  return ({ signal }) =>
    new Promise((_, reject) => {
      signal.addEventListener('abort', () => {
        const err = new Error('aborted');
        err.name = 'AbortError';
        reject(err);
      });
    });
}

function setup({ replies = [], sandbox } = {}) {
  const out = [];
  const timers = [];
  const calls = { send: 0, sandbox: 0 };
  const queue = [...replies];
  const core = createChatWorkerCore({
    sendChat: async (args) => {
      calls.send += 1;
      const next = queue.shift();
      if (!next) throw new Error('没有更多脚本化回复');
      return next(args);
    },
    post: (msg) => out.push(msg),
    requestSandbox: async ({ reqs, req, samples }) => {
      calls.sandbox += 1;
      calls.lastReqs = reqs;
      if (sandbox) return sandbox({ reqs, req, samples });
      return { report: `【沙盒运行结果】${req.language} 1/1 通过` };
    },
    cancelSandbox: () => {},
    schedule: (fn) => {
      timers.push(fn);
      return timers.length;
    },
    cancel: () => {},
    now: () => 1_700_000_000_000,
    persistDelay: 250,
  });
  const runTimers = () => {
    while (timers.length) timers.shift()();
  };
  return { core, out, calls, runTimers, queue };
}

const hydrate = (core, scope = 'a', state = null) => core.handle({ t: 'hydrate', scope, state });

const send = (core, scope = 'a', text = '你好', extra = {}) =>
  core.handle({
    t: 'send',
    scope,
    payload: { text, cfg: { model: 'm' }, mode: 'chat', system: 'SYS', samples: [], ...extra },
  });

const of = (out, t) => out.filter((m) => m.t === t);

test('send: 流式增量写入会话并广播运行状态', async () => {
  const { core, out, runTimers } = setup({ replies: [reply('答案是 42')] });
  hydrate(core);
  out.length = 0;

  send(core, 'a', '这道题怎么做？');
  await flush();
  runTimers();

  const state = core.getState('a');
  const msgs = state.sessions.find((s) => s.id === state.activeId).messages;
  assert.equal(msgs.length, 2);
  assert.equal(msgs[0].role, 'user');
  assert.equal(msgs[0].content, '这道题怎么做？');
  assert.equal(msgs[1].role, 'assistant');
  assert.equal(msgs[1].content, '答案是 42');
  assert.equal(msgs[1].streaming, false);
  assert.equal(msgs[1].error, undefined);

  assert.deepEqual(
    of(out, 'running').map((m) => m.running),
    [true, false],
  );
  assert.ok(of(out, 'stream').length >= 2);
  assert.ok(of(out, 'persist').length >= 1);
  assert.equal(core.getRuntime('a').running, false);
});

test('send: 同一 scope 不会并发出第二条流', async () => {
  const { core, calls } = setup({ replies: [reply('一'), reply('二')] });
  hydrate(core);
  send(core, 'a', '第一条');
  send(core, 'a', '第二条');
  await flush();
  assert.equal(calls.send, 1);
});

test('send: 不同 scope 可并行（A 题切到 B 题，A 继续跑）', async () => {
  const { core, calls } = setup({ replies: [reply('A 的回复'), reply('B 的回复')] });
  hydrate(core, 'A');
  hydrate(core, 'B');
  send(core, 'A', '问 A');
  send(core, 'B', '问 B');
  await flush();
  assert.equal(calls.send, 2);
  const a = core.getState('A');
  const b = core.getState('B');
  assert.equal(a.sessions[0].messages.at(-1).content, 'A 的回复');
  assert.equal(b.sessions[0].messages.at(-1).content, 'B 的回复');
});

test('stop: 中止在途请求并标记「已停止生成」', async () => {
  const { core } = setup({ replies: [hangingReply()] });
  hydrate(core);
  send(core, 'a', '慢问题');
  await flush();
  assert.equal(core.getRuntime('a').running, true);

  core.handle({ t: 'stop', scope: 'a' });
  await flush();

  const state = core.getState('a');
  const last = state.sessions[0].messages.at(-1);
  assert.equal(last.streaming, false);
  assert.equal(last.error, '已停止生成');
  assert.equal(core.getRuntime('a').running, false);
});

test('send: 未配置 / 空文本不会发起请求', async () => {
  const { core, calls } = setup({ replies: [reply('x')] });
  hydrate(core);
  send(core, 'a', '   ');
  await flush();
  assert.equal(calls.send, 0);
  assert.equal(core.getState('a').sessions[0].messages.length, 0);
});

test('agent: 解析 <run> → 回传沙盒结果 → 继续下一轮', async () => {
  const first = '<run language="cpp">int main(){return 0;}</run>';
  const { core, calls } = setup({ replies: [reply(first), reply('全部通过，复杂度 O(n)')] });
  hydrate(core);

  send(core, 'a', '写个解法', { mode: 'agent' });
  await flush();

  assert.equal(calls.sandbox, 1);
  const state = core.getState('a');
  const msgs = state.sessions[0].messages;
  assert.deepEqual(
    msgs.map((m) => m.role),
    ['user', 'assistant', 'user', 'assistant'],
  );
  assert.equal(msgs[1].content, '（已把代码提交到沙盒运行，结果见下方）');
  assert.equal(msgs[1].streaming, false);
  assert.equal(msgs[2].agentReport, true);
  assert.match(msgs[2].content, /1\/1 通过/);
  assert.equal(msgs[3].content, '全部通过，复杂度 O(n)');
  assert.equal(msgs[3].streaming, false);
});

test('agent: 一次回复里的多段 <run> 一起交给沙盒，并记录段数', async () => {
  const first = [
    '<run language="cpp" name="brute">int main(){return 0;}</run>',
    '<stdin>1 2</stdin>',
    '<run language="python" name="fast">print(1)</run>',
    '<stdin>3 4</stdin>',
    '<stdout>7</stdout>',
  ].join('\n');
  const { core, calls } = setup({ replies: [reply(first), reply('对拍完成')] });
  hydrate(core);

  send(core, 'a', '对拍一下', { mode: 'agent' });
  await flush();

  assert.equal(calls.sandbox, 1, '同一轮的多个 run 只发一次沙盒请求');
  assert.equal(calls.lastReqs.length, 2);
  assert.deepEqual(
    calls.lastReqs.map((r) => [r.language, r.name, r.stdin, r.expected]),
    [
      ['cpp', 'brute', '1 2', null],
      ['python', 'fast', '3 4', '7'],
    ],
  );
  const msgs = core.getState('a').sessions[0].messages;
  assert.equal(msgs[1].agent.runs, 2);
  assert.equal(msgs[1].agent.language, 'cpp');
  assert.deepEqual(msgs[1].agent.languages, ['cpp', 'python']);
});

test('agent: 达到轮次上限后停止并要求总结', async () => {
  const runs = Array.from({ length: 10 }, () => reply('<run language="cpp">int main(){}</run>'));
  const { core, calls } = setup({ replies: runs });
  hydrate(core);

  send(core, 'a', '循环验证', { mode: 'agent' });
  await flush(60);

  assert.equal(calls.sandbox, 4);
  const last = core.getState('a').sessions[0].messages.at(-1);
  assert.equal(last.agent.stopped, true);
  assert.equal(core.getRuntime('a').running, false);
});

test('agent: 沙盒抛错时把错误作为报告回灌，不中断整条会话', async () => {
  const { core } = setup({
    replies: [reply('<run language="python">print(1)</run>'), reply('继续')],
    sandbox: () => {
      throw new Error('wasm 未就绪');
    },
  });
  hydrate(core);
  send(core, 'a', '跑一下', { mode: 'agent' });
  await flush();

  const msgs = core.getState('a').sessions[0].messages;
  assert.match(msgs[2].content, /wasm 未就绪/);
  assert.equal(msgs.at(-1).content, '继续');
});

test('session: create / switch / rename / delete / clear / mode / retry', () => {
  const { core, out } = setup();
  hydrate(core);
  const firstId = core.getState('a').activeId;

  core.handle({ t: 'session', scope: 'a', action: 'rename', id: firstId, title: '改过的名字' });
  assert.equal(core.getState('a').sessions.find((s) => s.id === firstId).title, '改过的名字');

  core.handle({ t: 'session', scope: 'a', action: 'create' });
  const st = core.getState('a');
  assert.equal(st.sessions.length, 2);
  assert.notEqual(st.activeId, firstId);

  core.handle({ t: 'session', scope: 'a', action: 'switch', id: firstId });
  assert.equal(core.getState('a').activeId, firstId);

  core.handle({ t: 'session', scope: 'a', action: 'mode', id: firstId, mode: 'agent' });
  assert.equal(core.getState('a').sessions.find((s) => s.id === firstId).agent.mode, 'agent');

  core.handle({ t: 'session', scope: 'a', action: 'delete', id: firstId });
  const afterDelete = core.getState('a');
  assert.equal(afterDelete.sessions.length, 1);
  assert.ok(afterDelete.activeId);

  // 全部删完会自动补一个空会话，面板始终可用
  core.handle({ t: 'session', scope: 'a', action: 'delete', id: afterDelete.activeId });
  const afterAll = core.getState('a');
  assert.equal(afterAll.sessions.length, 1);
  assert.deepEqual(afterAll.sessions[0].messages, []);

  assert.ok(of(out, 'snapshot').length >= 5);
  assert.ok(of(out, 'persist').length >= 5);
});

test('浮窗新建复用空白会话，重试替换最近完整一轮，保留前文', async () => {
  const { core } = setup({ replies: [reply('第一次'), reply('错误结果'), reply('第二次')] });
  hydrate(core);
  core.handle({ t: 'session', scope: 'a', action: 'create', reuseEmpty: true });
  assert.equal(core.getState('a').sessions.length, 1);
  for (const payload of [{ text: '甲' }, { text: '乙' }, { text: '乙', retry: true }]) {
    core.handle({ t: 'send', scope: 'a', payload });
    await flush();
  }
  assert.deepEqual(core.getState('a').sessions[0].messages.map((message) => message.content), ['甲', '第一次', '乙', '第二次']);
});

test('hydrate: 从持久化状态恢复并归一化', () => {
  const { core } = setup();
  core.handle({
    t: 'hydrate',
    scope: 'a',
    state: {
      activeId: 'b',
      sessions: [
        { id: 'a', title: '旧会话', createdAt: 1, updatedAt: 2, messages: [{ role: 'user', content: 'hi' }] },
        { id: 'b', title: '新会话', createdAt: 3, updatedAt: 9, messages: [] },
      ],
    },
  });
  const st = core.getState('a');
  assert.equal(st.activeId, 'b');
  assert.equal(st.sessions.length, 2);
  assert.equal(st.sessions[0].id, 'b'); // 按 updatedAt 降序
});

test('hydrate: 空数据会自建一个会话', () => {
  const { core } = setup();
  hydrate(core);
  const st = core.getState('a');
  assert.equal(st.sessions.length, 1);
  assert.ok(st.activeId);
});

test('hydrate: 正在运行时迟到的 hydrate 不覆盖状态', async () => {
  const { core } = setup({ replies: [hangingReply()] });
  hydrate(core);
  send(core, 'a', '问题');
  await flush();
  assert.equal(core.getRuntime('a').running, true);
  const before = core.getState('a');
  core.handle({ t: 'hydrate', scope: 'a', state: { activeId: 'x', sessions: [] } });
  assert.equal(core.getState('a'), before);
  core.handle({ t: 'stop', scope: 'a' });
  await flush();
});

test('persist: 流式过程节流合并，结束时立即落盘', async () => {
  const { core, out, runTimers } = setup({ replies: [reply('过程')] });
  hydrate(core);
  out.length = 0;
  send(core, 'a', '问题');

  // 流式增量只安排一个定时器，不每条都写
  const duringStream = of(out, 'persist').length;
  runTimers();
  await flush();
  const afterStream = of(out, 'persist').length;
  assert.ok(afterStream >= duringStream + 1);
  // 结束后 running=false 与 persist 都在
  assert.ok(of(out, 'running').some((m) => m.running === false));
});

test('reset: 清空全部内存态', async () => {
  const { core } = setup({ replies: [reply('x')] });
  hydrate(core, 'a');
  hydrate(core, 'b');
  core.handle({ t: 'reset' });
  assert.equal(core.getState('a'), null);
  assert.equal(core.getState('b'), null);
});

test('createChatWorkerCore: 缺少依赖时立即报错', () => {
  assert.throws(() => createChatWorkerCore({}), /sendChat/);
  assert.throws(() => createChatWorkerCore({ sendChat: () => {} }), /post/);
});
