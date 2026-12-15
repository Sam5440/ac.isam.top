import test from 'node:test';
import assert from 'node:assert/strict';

import { resolveChatCfg, sendChat } from '../lib/chat.js';
import { createChatWorkerCore } from '../lib/chat-worker-core.mjs';

const messages = [
  { role: 'system', content: '题目、样例与当前代码' },
  { role: 'user', content: '请验证解法' },
];

function config(chat, apiFormat = 'openai') {
  return resolveChatCfg({
    aiProviders: {
      activeId: 'test',
      list: [{ id: 'test', baseUrl: 'https://model.example/v1/', apiKey: 'example', apiFormat, models: ['default-model'] }],
    },
    aiAssign: { chat, translation: { thinking: 'high' }, completion: { thinking: 'high' } },
  });
}

function response(content) {
  return Response.json({ choices: [{ message: { content } }] });
}

test('对话强度：自动或非法值不传字段，低中高只读对话分配，非流式思考不进正文', async (context) => {
  const requests = [];
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, body: JSON.parse(options.body) });
    return response('<think>分析</think>答案');
  });
  for (const thinking of [undefined, 'invalid', 'off', 'low', 'medium', 'high']) {
    const deltas = [];
    const result = await sendChat({ cfg: config({ thinking }), messages, onDelta: (...args) => deltas.push(args) });
    const { url, body } = requests.at(-1);
    assert.equal(url, 'https://model.example/v1/chat/completions');
    assert.deepEqual(body.messages, messages);
    assert.equal(body.model, 'default-model');
    assert.equal(body.reasoning_effort, ['low', 'medium', 'high'].includes(thinking) ? thinking : undefined);
    assert.equal(body.temperature, undefined);
    assert.equal(result, '答案');
    assert.deepEqual(deltas, [['答案', '答案', '分析']]);
  }
});

test('Anthropic 直连：系统提示独立、旧模型显式预算、流式思考与回复按块分开', async (context) => {
  const cfg = config({ model: 'claude-sonnet-4-20250514', thinking: 'high' }, 'anthropic');
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://model.example/v1/messages');
    assert.equal(options.headers['x-api-key'], 'example');
    assert.equal(options.headers.Authorization, undefined);
    const body = JSON.parse(options.body);
    assert.equal(body.system, messages[0].content);
    assert.deepEqual(body.messages, messages.slice(1));
    assert.deepEqual(body.thinking, { type: 'enabled', budget_tokens: 16384 });
    assert.ok(body.max_tokens > body.thinking.budget_tokens);
    assert.equal(body.reasoning_effort, undefined);
    const stream = [
      { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: '推导' } },
      { type: 'content_block_delta', delta: { type: 'signature_delta', signature: 'ignored' } },
      { type: 'content_block_delta', delta: { type: 'text_delta', text: '解法' } },
      { type: 'message_stop' },
    ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join('');
    return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
  });
  const deltas = [];
  assert.equal(await sendChat({ cfg, messages, onDelta: (...args) => deltas.push(args) }), '解法');
  assert.deepEqual(deltas, [['', '', '推导'], ['解法', '解法', '推导']]);
});

test('Anthropic 转发：新模型按档位自适应，非流式降级仍保留参数与上下文', async (context) => {
  const cfg = config({ model: 'claude-sonnet-4-6', thinking: 'low', proxy: true }, 'anthropic');
  const calls = [];
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/ai/proxy');
    const spec = JSON.parse(options.body);
    assert.equal(spec.url, 'https://model.example/v1/messages');
    assert.equal(spec.headers['x-api-key'], 'example');
    assert.equal(spec.headers['anthropic-dangerous-direct-browser-access'], undefined);
    calls.push(spec.body);
    if (spec.body.stream) return Response.json({ error: '不支持流式' }, { status: 400 });
    return Response.json({ content: [{ type: 'thinking', thinking: '分析' }, { type: 'text', text: '答案' }] });
  });
  const deltas = [];
  assert.equal(await sendChat({ cfg, messages, onDelta: (...args) => deltas.push(args) }), '答案');
  assert.deepEqual(deltas, [['答案', '答案', '分析']]);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1], { ...calls[0], stream: false });
  assert.deepEqual(calls[0].thinking, { type: 'adaptive' });
  assert.deepEqual(calls[0].output_config, { effort: 'low' });
  assert.equal(calls[0].system, messages[0].content);
});

test('模型明确拒绝指定强度时提示改用自动，不降级重发', async (context) => {
  const mock = context.mock.method(globalThis, 'fetch', async () =>
    Response.json({ error: { message: 'Unsupported parameter: reasoning_effort' } }, { status: 400 }));
  await assert.rejects(sendChat({ cfg: config({ thinking: 'high' }), messages }), /自动.*reasoning_effort/);
  assert.equal(mock.mock.callCount(), 1);
});

test('DeepSeek 的 Anthropic 兼容格式：自动不传参数，显式选择时使用 enabled 与 effort', async (context) => {
  const bodies = [];
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    bodies.push(JSON.parse(options.body));
    return Response.json({ content: [{ type: 'text', text: '答案' }] });
  });
  for (const thinking of ['off', 'high']) {
    const cfg = config({ model: 'deepseek-flash', thinking }, 'anthropic');
    await sendChat({ cfg, messages });
  }
  assert.equal(bodies[0].thinking, undefined);
  assert.equal(bodies[0].output_config, undefined);
  assert.deepEqual(bodies[1].thinking, { type: 'enabled' });
  assert.deepEqual(bodies[1].output_config, { effort: 'high' });
});

test('Agent 二次请求复用模型、强度和上下文，回灌沙盒报告但不发送思考过程', async (context) => {
  const cfg = config({ model: 'chosen-model', thinking: 'medium', proxy: true });
  const calls = [];
  const run = '<run language="python">print(1)</run>';
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/ai/proxy');
    calls.push(JSON.parse(options.body).body);
    return response(calls.length === 1 ? `<think>分析</think>${run}` : '通过');
  });
  const finished = Promise.withResolvers();
  const core = createChatWorkerCore({
    sendChat,
    requestSandbox: async () => ({ report: '1/1 通过' }),
    post: (event) => {
      if (event.t === 'running' && !event.running) finished.resolve();
    },
  });
  core.handle({ t: 'hydrate', scope: 'a', state: null });
  core.handle({ t: 'send', scope: 'a', payload: { cfg, mode: 'agent', system: messages[0].content, text: messages[1].content } });
  await finished.promise;
  assert.equal(calls.length, 2);
  assert.equal(calls[0].model, 'chosen-model');
  assert.equal(calls[0].reasoning_effort, 'medium');
  assert.deepEqual(calls[1], {
    ...calls[0],
    messages: [...messages, { role: 'assistant', content: run }, { role: 'user', content: '1/1 通过' }],
  });
});
