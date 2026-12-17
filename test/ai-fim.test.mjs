import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';

import {
  buildCompletionRequest,
  parseCompletionSse,
  parseUsage,
  requestAiCompletion,
} from '../lib/ai/providers.js';

const encoder = new TextEncoder();

function streamResponse(parts, contentType = 'text/event-stream; charset=utf-8') {
  const chunks = parts.map((part) => typeof part === 'string' ? encoder.encode(part) : part);
  let index = 0;
  const body = new ReadableStream({
    pull(controller) {
      if (index >= chunks.length) {
        controller.close();
        return;
      }
      controller.enqueue(chunks[index++]);
    },
  });
  return new Response(body, { status: 200, headers: { 'content-type': contentType } });
}

function mockStalledStream(context, firstChunk) {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const cancel = context.mock.fn();
  context.mock.method(globalThis, 'fetch', async () => {
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(firstChunk));
      },
      cancel,
    });
    return new Response(body, { headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
  });
  return cancel;
}

function deepSeek(overrides = {}) {
  return {
    apiType: 'deepseek-fim',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-flash',
    prefix: '',
    suffix: '',
    maxTokens: 128,
    temperature: 0,
    useProxy: false,
    ...overrides,
  };
}

describe('AI 补全请求构建', () => {
  test('DeepSeek FIM 使用规范的 JSON 接口并默认开启流式输出', () => {
    const spec = buildCompletionRequest(deepSeek(), 'def add(a, b):\n    ', '\n');
    assert.equal(spec.url, 'https://api.deepseek.com/beta/completions');
    assert.equal(spec.headers['Content-Type'], 'application/json');
    assert.equal(spec.body.model, 'deepseek-flash');
    assert.equal(spec.body.prompt, 'def add(a, b):\n    ');
    assert.equal(spec.body.suffix, '\n');
    assert.equal(spec.body.temperature, 0);
    assert.equal(spec.body.stream, true);

    const explicit = buildCompletionRequest(deepSeek({ baseUrl: 'https://api.deepseek.com/beta', stream: false }), 'p', 's');
    assert.equal(explicit.url, 'https://api.deepseek.com/beta/completions');
    assert.equal(explicit.body.stream, false);
  });

  test('OpenAI 兼容服务商默认使用非流式请求', () => {
    const chat = buildCompletionRequest({
      apiType: 'openai-chat', baseUrl: 'https://example.test/v1', model: 'chat',
      fimTemplate: 'none', temperature: 0, maxTokens: 64,
    }, 'prefix', 'suffix');
    assert.equal(chat.url, 'https://example.test/v1/chat/completions');
    assert.equal(chat.body.stream, false);
    assert.equal(chat.body.temperature, 0);

    const completion = buildCompletionRequest({
      apiType: 'openai-completion', baseUrl: 'https://example.test/v1', model: 'fim',
      fimTemplate: 'none', temperature: 0, maxTokens: 64,
    }, 'prefix', 'suffix');
    assert.equal(completion.body.stream, false);
  });
});

describe('AI 补全 SSE 解析与用量统计', () => {
  test('跨块拼接 UTF-8 文本，跳过心跳注释并识别 CRLF 结束标记', () => {
    const usage = {
      prompt_tokens: 12,
      completion_tokens: 4,
      total_tokens: 16,
      prompt_cache_hit_tokens: 7,
      prompt_cache_miss_tokens: 5,
    };
    const first = encoder.encode('data: {"choices":[{"text":"你"}]}\r\n\r\n');
    const secondText = encoder.encode('data: {"choices":[{"text":"好"}]}\n\n');
    const usageText = encoder.encode(`data: ${JSON.stringify({ choices: [{ text: '', finish_reason: 'stop' }], usage })}\n\n`);
    const bytes = new Uint8Array([...first, ...secondText, ...usageText, ...encoder.encode(': keep-alive\n\ndata: [DONE]\r\n\r\n')]);
    const seen = [];
    const youOffset = first.indexOf(0xe4);
    const result = parseCompletionSse([
      bytes.slice(0, 1),
      bytes.slice(1, youOffset + 1),
      bytes.slice(youOffset + 1, first.length - 1),
      bytes.slice(first.length - 1),
    ], { onText: (full) => seen.push(full) });
    assert.equal(result.text, '你好');
    assert.deepEqual(seen, ['你', '你好']);
    assert.deepEqual(result.usage, { prompt: 12, completion: 4, total: 16, prompt_cache_hit_tokens: 7, prompt_cache_miss_tokens: 5 });
    assert.equal(result.done, true);
  });

  test('忽略损坏的 JSON 并接收末尾缺少空行的事件', () => {
    const result = parseCompletionSse([
      'data: {broken\n\n',
      'data: {"choices":[{"text":"ok"}]}',
    ]);
    assert.equal(result.text, 'ok');
    assert.equal(result.done, false);
  });

  test('DeepSeek 缺少输入输出用量时仍保留缓存命中和未命中数', () => {
    assert.deepEqual(parseUsage({ apiType: 'deepseek-fim' }, {
      usage: { prompt_tokens: 2, completion_tokens: 3, prompt_cache_hit_tokens: 1, prompt_cache_miss_tokens: 1 },
    }), { prompt: 2, completion: 3, prompt_cache_hit_tokens: 1, prompt_cache_miss_tokens: 1 });
    assert.deepEqual(parseUsage({ apiType: 'deepseek-fim' }, {
      usage: { prompt_cache_hit_tokens: 8, prompt_cache_miss_tokens: 0 },
    }), { prompt: 0, completion: 0, prompt_cache_hit_tokens: 8, prompt_cache_miss_tokens: 0 });
  });
});

describe('AI 补全流式请求', () => {
  test('直连服务商时逐步返回累计文本并报告实际用量', async (context) => {
    const calls = [];
    context.mock.method(globalThis, 'fetch', async (url, init) => {
      calls.push({ url, init });
      return streamResponse([
        'data: {"choices":[{"text":"return"}]}\r\n\r\n',
        'data: {"choices":[{"text":" 1"}]}\n\n',
        'data: {"choices":[{"text":"","finish_reason":"stop"}],"usage":{"prompt_tokens":4,"completion_tokens":2,"total_tokens":6,"prompt_cache_hit_tokens":1,"prompt_cache_miss_tokens":3}}\n\n',
        'data: [DONE]\n\n',
      ]);
    });
    const progress = [];
    let receivedUsage;
    const text = await requestAiCompletion(deepSeek(), {
      prefix: 'p', suffix: '\n',
      onProgress: (value) => progress.push(value),
      onUsage: (value) => { receivedUsage = value; },
    });
    assert.equal(text, 'return 1');
    assert.deepEqual(progress, ['return', 'return 1']);
    assert.deepEqual(receivedUsage, { prompt: 4, completion: 2, total: 6, prompt_cache_hit_tokens: 1, prompt_cache_miss_tokens: 3, estimated: false });
    assert.equal(calls[0].url, 'https://api.deepseek.com/beta/completions');
    assert.equal(calls[0].init.headers['Content-Type'], 'application/json');
    assert.equal(JSON.parse(calls[0].init.body).stream, true);
  });

  test('预览和最终文本都去除与代码后缀重叠的内容', async (context) => {
    context.mock.method(globalThis, 'fetch', async () => streamResponse([
      'data: {"choices":[{"text":"return;\\n"}]}\n\n',
      'data: [DONE]\n\n',
    ]));
    const progress = [];
    const text = await requestAiCompletion(deepSeek(), {
      prefix: 'return',
      suffix: ';\n',
      onProgress: (value) => progress.push(value),
    });
    assert.equal(text, 'return');
    assert.deepEqual(progress, ['return']);
  });

  test('代理可转发 SSE，直连收到 JSON 时回退到普通响应解析', async (context) => {
    const calls = [];
    context.mock.method(globalThis, 'fetch', async (url, init) => {
      calls.push({ url, init });
      if (calls.length === 1) return streamResponse(['data: {"choices":[{"text":"proxy"}]}\n\n', 'data: [DONE]\n\n']);
      return new Response(JSON.stringify({ choices: [{ text: 'json' }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    });
    const streamed = await requestAiCompletion(deepSeek({ useProxy: true }), { prefix: 'p', suffix: '' });
    assert.equal(streamed, 'proxy');
    assert.equal(calls[0].url, '/api/ai/proxy');
    const relay = JSON.parse(calls[0].init.body);
    assert.equal(relay.url, 'https://api.deepseek.com/beta/completions');
    assert.equal(relay.headers['Content-Type'], 'application/json');
    assert.equal(relay.body.stream, true);

    const fallback = await requestAiCompletion(deepSeek({ useProxy: false, stream: true }), { prefix: 'p', suffix: '' });
    assert.equal(fallback, 'json');
    assert.equal(calls[1].url, 'https://api.deepseek.com/beta/completions');
  });
});

describe('AI 补全流式响应超时', () => {
  test('收到完成原因但缺少结束标记时等到宽限期结束，保留文本和用量', async (context) => {
    const cancel = mockStalledStream(context,
      'data: {"choices":[{"text":"int x = 1;","finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":4}}\n\n');
    let usage;
    const result = requestAiCompletion(deepSeek(), {
      prefix: 'p',
      suffix: '',
      streamIdleTimeoutMs: 10,
      finishGraceMs: 40,
      onUsage: (value) => { usage = value; },
    });

    await nextTurn();
    context.mock.timers.tick(39);
    await nextTurn();
    assert.equal(cancel.mock.callCount(), 0);
    context.mock.timers.tick(1);
    assert.equal(await result, 'int x = 1;');
    assert.equal(cancel.mock.callCount(), 1);
    assert.equal(usage?.prompt, 3);
    assert.equal(usage?.completion, 4);
  });

  test('只收到心跳时在空闲超时后取消响应流并抛出超时错误', async (context) => {
    const cancel = mockStalledStream(context, ': keep-alive\n\n');
    const result = requestAiCompletion(deepSeek(), {
      prefix: 'p',
      suffix: '',
      streamIdleTimeoutMs: 45,
      finishGraceMs: 20,
    });
    const rejected = assert.rejects(result, (err) => err?.name === 'TimeoutError' && /流式响应超时/.test(err.message));

    await nextTurn();
    context.mock.timers.tick(44);
    await nextTurn();
    assert.equal(cancel.mock.callCount(), 0);
    context.mock.timers.tick(1);
    await rejected;
    assert.equal(cancel.mock.callCount(), 1);
  });

  test('收到部分文本后空闲超时会取消响应流并返回已有片段', async (context) => {
    const cancel = mockStalledStream(context, 'data: {"choices":[{"text":"cin >> a;"}]}\n\n');
    const result = requestAiCompletion(deepSeek(), {
      prefix: 'p',
      suffix: '',
      streamIdleTimeoutMs: 45,
      finishGraceMs: 20,
    });

    await nextTurn();
    context.mock.timers.tick(44);
    await nextTurn();
    assert.equal(cancel.mock.callCount(), 0);
    context.mock.timers.tick(1);
    assert.equal(await result, 'cin >> a;');
    assert.equal(cancel.mock.callCount(), 1);
  });
});
