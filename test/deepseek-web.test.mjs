import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  DeepSeekStreamState,
  DeltaParser,
  SSEAccumulator,
  parseSSEBlock,
} from '../lib/deepseek-sse.mjs';
import {
  DeepSeekWebClient,
  DeepSeekWebError,
  buildDeepSeekPowHeader,
  buildSeedPrompt,
  buildSeedPrompt as seedPrompt,
  createDeepSeekStore,
  deepSeekConversationKey,
  resolveDeepSeekSelection,
  runDeepSeekChat,
} from '../lib/deepseek-web.mjs';

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
    dump: () => Object.fromEntries(data),
  };
}

function envelope(bizData) {
  return JSON.stringify({ code: 0, msg: '', data: { biz_code: 0, biz_msg: '', biz_data: bizData } });
}

function parseBody(body) {
  return body ? JSON.parse(body) : null;
}

function makeChallenge(target) {
  return { algorithm: 'DeepSeekHashV1', challenge: 'challenge-value', salt: 'salt-value', signature: 'sig', difficulty: 100, expire_at: 123456, target_path: target };
}

/** 构造成功的一轮 DeepSeek SSE 流：思考 + 正文 + title + close。 */
function sseStream({ readyId = 11, reasoning = '先分析样例。', content = '用前缀和即可。', title = '前缀和' } = {}) {
  return [
    `event: ready\ndata: ${JSON.stringify({ request_message_id: 10, response_message_id: readyId, model_type: 'default' })}\n\n`,
    `data: ${JSON.stringify({ v: { response: { message_id: readyId, parent_id: 10, role: 'ASSISTANT', status: 'WIP', fragments: [{ id: 1, type: 'THINK', content: reasoning.slice(0, 2) }] } } })}\n\n`,
    `data: ${JSON.stringify({ p: 'response/fragments/-1/content', o: 'APPEND', v: reasoning.slice(2) })}\n\n`,
    `data: ${JSON.stringify({ p: 'response/fragments', o: 'APPEND', v: [{ id: 2, type: 'RESPONSE', content }] })}\n\n`,
    `event: title\ndata: ${JSON.stringify({ content: title })}\n\n`,
    `data: ${JSON.stringify({ p: 'response/status', o: 'SET', v: 'FINISHED' })}\n\n`,
    `event: close\ndata: ${JSON.stringify({ click_behavior: 'none', auto_resume: false })}\n\n`,
  ].join('');
}

function fakeClientTransport(handlers) {
  const calls = [];
  const request = async (spec) => {
    calls.push({
      path: spec.path,
      method: spec.method,
      body: parseBody(spec.body),
      headers: { ...spec.headers },
      spec,
    });
    return handlers(spec);
  };
  return { calls, request };
}

test('DeepSeek 模型选择：解析思考与联网搜索，未知模型按名称回退', () => {
  assert.deepEqual(resolveDeepSeekSelection({ model: 'deepseek-chat' }), {
    requested: 'deepseek-chat',
    modelId: 'deepseek-chat',
    modelType: 'default',
    thinking: false,
    search: false,
  });
  const reasoner = resolveDeepSeekSelection({ model: 'deepseek-reasoner-search' });
  assert.equal(reasoner.thinking, true);
  assert.equal(reasoner.search, true);
  const alias = resolveDeepSeekSelection({ model: 'deepseek-r1' });
  assert.equal(alias.modelId, 'deepseek-reasoner');
  const withInlineCfg = resolveDeepSeekSelection({ model: 'deepseek-reasoner', thinking: 'off' });
  assert.equal(withInlineCfg.thinking, true, '站内 AI 的 thinking 强度字段不应关闭 DeepSeek 深度思考');
  assert.equal(resolveDeepSeekSelection({ model: 'deepseek-chat', thinking_enabled: true }).thinking, true);
  const inferred = resolveDeepSeekSelection({ model: 'my-think-model' });
  assert.equal(inferred.modelId, 'deepseek-reasoner');
  const fallback = resolveDeepSeekSelection({ model: 'whatever' });
  assert.equal(fallback.modelId, 'deepseek-chat');
});

test('首轮系统提示与历史折叠进单条 prompt；会话键随历史稳定变化', async () => {
  assert.equal(seedPrompt([], '你好'), '你好');
  assert.equal(
    seedPrompt([{ role: 'system', content: '你是教练' }], '你好'),
    '[系统指令]\n你是教练\n\n[当前用户消息]\n你好',
  );
  const folded = buildSeedPrompt(
    [
      { role: 'system', content: '你是教练' },
      { role: 'user', content: '问题 1' },
      { role: 'assistant', content: '回答 1' },
    ],
    '问题 2',
  );
  assert.match(folded, /\[系统指令\]\n你是教练/);
  assert.match(folded, /\[对话历史\]\n用户: 问题 1\n助手: 回答 1/);
  assert.match(folded, /\[当前用户消息\]\n问题 2/);

  const a = await deepSeekConversationKey([{ role: 'user', content: 'x' }], 'default');
  const b = await deepSeekConversationKey([{ role: 'user', content: 'x' }], 'default');
  const c = await deepSeekConversationKey([{ role: 'user', content: 'y' }], 'default');
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(a, /^[0-9a-f]{64}$/);
});

test('SSE 解析：事件块、增量快照、THINK/RESPONSE 累积与 title/hint', () => {
  const event = parseSSEBlock('event: ready\ndata: {"request_message_id":1}');
  assert.deepEqual(event, { event: 'ready', data: { request_message_id: 1 } });
  assert.equal(parseSSEBlock(''), null);

  const parser = new DeltaParser();
  assert.deepEqual(parser.parse({ p: 'response/status', o: 'SET', v: 'WIP' }), [
    { path: 'response/status', op: 'SET', value: 'WIP' },
  ]);
  assert.deepEqual(parser.parse({ v: 'FINISHED' }), [
    { path: 'response/status', op: 'SET', value: 'FINISHED' },
  ]);

  const state = new DeepSeekStreamState();
  const stream = sseStream();
  const acc = new SSEAccumulator();
  const events = [];
  // 分片推送累计快照（模拟扩展节流）
  for (let i = 1; i <= stream.length; i += 17) {
    for (const evt of acc.push(stream.slice(0, i))) events.push(evt);
  }
  for (const evt of acc.finish(stream)) events.push(evt);
  const deltas = [];
  for (const evt of events) {
    const out = state.applyEvent(evt);
    if (out?.type === 'delta') deltas.push(out);
  }
  assert.equal(state.content, '用前缀和即可。');
  assert.equal(state.reasoning, '先分析样例。');
  assert.equal(state.titleText, '前缀和');
  assert.equal(state.ready.responseMessageId, 11);
  assert.equal(state.isFinished, true);
  assert.ok(deltas.some((item) => item.reasoning));
  assert.ok(deltas.some((item) => item.content));
});

test('PoW 头为 base64(JSON)，包含目标路径与求解结果', () => {
  const challenge = makeChallenge('/api/v0/chat/completion');
  const header = buildDeepSeekPowHeader(challenge, 42, '/api/v0/chat/completion');
  const decoded = JSON.parse(Buffer.from(header, 'base64').toString('utf8'));
  assert.deepEqual(decoded, {
    algorithm: 'DeepSeekHashV1',
    challenge: 'challenge-value',
    salt: 'salt-value',
    answer: 42,
    signature: 'sig',
    target_path: '/api/v0/chat/completion',
  });
});

test('DeepSeek 多轮：首轮折叠 system+历史，次轮复用会话与 parent_message_id', async () => {
  const storage = memoryStorage();
  const store = createDeepSeekStore(storage);
  let streamText = '';
  const mock = fakeClientTransport((spec) => {
    if (spec.path === '/api/v0/chat/create_pow_challenge') {
      return { status: 200, headers: { 'content-type': 'application/json' }, text: envelope({ challenge: makeChallenge(spec.body.target_path) }) };
    }
    if (spec.path === '/api/v0/chat_session/create') {
      return { status: 200, headers: { 'content-type': 'application/json' }, text: envelope({ chat_session: { id: 'session-1' } }) };
    }
    if (spec.path === '/api/v0/chat/completion') {
      const body = parseBody(spec.body);
      streamText = sseStream({ readyId: body.parent_message_id ? 21 : 11, content: body.parent_message_id ? '第二轮回答' : '第一轮回答' });
      spec.onText?.(streamText.slice(0, 120));
      spec.onText?.(streamText);
      return { status: 200, headers: { 'content-type': 'text/event-stream' }, text: streamText };
    }
    throw new Error(`unexpected path ${spec.path}`);
  });
  let powCalls = 0;
  const client = new DeepSeekWebClient({
    request: mock.request,
    solvePow: async () => {
      powCalls += 1;
      return 42 + powCalls;
    },
  });

  const deltaLog = [];
  const first = await runDeepSeekChat({
    messages: [
      { role: 'system', content: '你是算法教练' },
      { role: 'user', content: '问题 1' },
    ],
    cfg: { model: 'deepseek-reasoner' },
    onDelta: (delta, content, reasoning) => deltaLog.push({ delta, content, reasoning }),
    client,
    store,
  });
  assert.equal(first, '第一轮回答');
  assert.ok(deltaLog.some((item) => item.reasoning.includes('先分析样例。')));
  assert.ok(deltaLog.some((item) => item.content.includes('第一轮回答')));
  const completion1 = mock.calls.find((call) => call.path === '/api/v0/chat/completion');
  assert.match(completion1.body.prompt, /\[系统指令\]\n你是算法教练/);
  assert.match(completion1.body.prompt, /\[当前用户消息\]\n问题 1/);
  assert.equal(completion1.body.thinking_enabled, true);
  assert.equal(completion1.body.search_enabled, false);
  const pow = JSON.parse(Buffer.from(completion1.headers['x-ds-pow-response'], 'base64').toString('utf8'));
  assert.equal(pow.target_path, '/api/v0/chat/completion');
  assert.equal(pow.answer, 43);

  mock.calls.length = 0;
  const second = await runDeepSeekChat({
    messages: [
      { role: 'system', content: '你是算法教练' },
      { role: 'user', content: '问题 1' },
      { role: 'assistant', content: '第一轮回答' },
      { role: 'user', content: '问题 2' },
    ],
    cfg: { model: 'deepseek-reasoner' },
    client,
    store,
  });
  assert.equal(second, '第二轮回答');
  assert.equal(mock.calls.some((call) => call.path === '/api/v0/chat_session/create'), false);
  const completion2 = mock.calls.find((call) => call.path === '/api/v0/chat/completion');
  assert.equal(completion2.body.chat_session_id, 'session-1');
  assert.equal(completion2.body.parent_message_id, 11);
  assert.equal(completion2.body.prompt, '问题 2');
});

test('PoW 过期重试一次；会话失效时重建并折叠历史', async () => {
  const storage = memoryStorage();
  const store = createDeepSeekStore(storage);
  let created = 0;
  let completionCalls = 0;
  const mock = fakeClientTransport((spec) => {
    if (spec.path === '/api/v0/chat/create_pow_challenge') {
      return { status: 200, headers: { 'content-type': 'application/json' }, text: envelope({ challenge: makeChallenge(spec.body.target_path) }) };
    }
    if (spec.path === '/api/v0/chat_session/create') {
      created += 1;
      return { status: 200, headers: { 'content-type': 'application/json' }, text: envelope({ chat_session: { id: `session-${created}` } }) };
    }
    if (spec.path === '/api/v0/chat/completion') {
      completionCalls += 1;
      if (completionCalls === 1) {
        return { status: 200, headers: { 'content-type': 'application/json' }, text: JSON.stringify({ code: 40301, msg: 'INVALID_POW_RESPONSE' }) };
      }
      const text = sseStream({ readyId: 77, content: '完成' });
      spec.onText?.(text);
      return { status: 200, headers: { 'content-type': 'text/event-stream' }, text };
    }
    throw new Error(spec.path);
  });
  const client = new DeepSeekWebClient({ request: mock.request, solvePow: async () => 7 });
  const result = await runDeepSeekChat({
    messages: [{ role: 'user', content: 'hi' }],
    cfg: { model: 'deepseek-chat' },
    client,
    store,
  });
  assert.equal(result, '完成');
  assert.equal(mock.calls.filter((call) => call.path === '/api/v0/chat/create_pow_challenge').length, 2);
  assert.equal(mock.calls.filter((call) => call.path === '/api/v0/chat/completion').length, 2);

  // 注入一个失效会话绑定，验证重建会话并再次完整请求
  const prev = [{ role: 'system', content: 'sys' }];
  const key = await deepSeekConversationKey(prev, 'default');
  store.set(key, { sessionId: 'stale-session', parentMessageId: 9, modelType: 'default' });
  let staleCalls = 0;
  const staleMock = fakeClientTransport((spec) => {
    if (spec.path === '/api/v0/chat/create_pow_challenge') {
      return { status: 200, headers: { 'content-type': 'application/json' }, text: envelope({ challenge: makeChallenge(spec.body.target_path) }) };
    }
    if (spec.path === '/api/v0/chat_session/create') {
      return { status: 200, headers: { 'content-type': 'application/json' }, text: envelope({ chat_session: { id: 'fresh-session' } }) };
    }
    if (spec.path === '/api/v0/chat/completion') {
      staleCalls += 1;
      if (parseBody(spec.body).chat_session_id === 'stale-session') {
        return { status: 200, headers: { 'content-type': 'application/json' }, text: JSON.stringify({ code: 0, data: { biz_code: 1, biz_msg: 'INVALID_SESSION_ID' } }) };
      }
      const text = sseStream({ readyId: 88, content: '重建后完成' });
      spec.onText?.(text);
      return { status: 200, headers: { 'content-type': 'text/event-stream' }, text };
    }
    throw new Error(spec.path);
  });
  const staleClient = new DeepSeekWebClient({ request: staleMock.request, solvePow: async () => 3 });
  const staleResult = await runDeepSeekChat({
    messages: [{ role: 'system', content: 'sys' }, { role: 'user', content: 'hi' }],
    cfg: { model: 'deepseek-chat' },
    client: staleClient,
    store,
  });
  assert.equal(staleResult, '重建后完成');
  assert.ok(staleCalls >= 2);
  const freshCall = staleMock.calls.find((call) => call.path === '/api/v0/chat/completion' && call.body.chat_session_id === 'fresh-session');
  assert.match(freshCall.body.prompt, /\[系统指令\]\nsys/);
});

test('DeepSeek 提示错误抛给调用方；登录失效提示需要重新登录', async () => {
  const mock = fakeClientTransport((spec) => {
    if (spec.path === '/api/v0/chat/create_pow_challenge') {
      return { status: 200, headers: { 'content-type': 'application/json' }, text: envelope({ challenge: makeChallenge(spec.body.target_path) }) };
    }
    if (spec.path === '/api/v0/chat_session/create') {
      return { status: 200, headers: { 'content-type': 'application/json' }, text: envelope({ chat_session: { id: 's' } }) };
    }
    if (spec.path === '/api/v0/chat/completion') {
      const text = `event: hint\ndata: ${JSON.stringify({ type: 'error', content: '消息发送过于频繁', finish_reason: 'rate_limit' })}\n\n`;
      spec.onText?.(text);
      return { status: 200, headers: { 'content-type': 'text/event-stream' }, text };
    }
    throw new Error(spec.path);
  });
  const client = new DeepSeekWebClient({ request: mock.request, solvePow: async () => 1 });
  await assert.rejects(
    runDeepSeekChat({ messages: [{ role: 'user', content: 'hi' }], cfg: {}, client, store: createDeepSeekStore(memoryStorage()) }),
    /消息发送过于频繁/,
  );

  const unauthorized = new DeepSeekWebClient({
    request: async () => ({ status: 401, headers: { 'content-type': 'application/json' }, text: '{}' }),
    solvePow: async () => 1,
  });
  await assert.rejects(
    runDeepSeekChat({ messages: [{ role: 'user', content: 'hi' }], cfg: {}, client: unauthorized, store: createDeepSeekStore(memoryStorage()) }),
    (err) => err instanceof DeepSeekWebError && err.needLogin === true,
  );
});
