import assert from 'node:assert/strict';
import test from 'node:test';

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

test('DeepSeek FIM URL, JSON headers, stream defaults, and zero temperature', () => {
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

test('generic OpenAI-compatible providers remain non-streaming by default', () => {
  const chat = buildCompletionRequest({
    apiType: 'openai-chat', baseUrl: 'https://example.test/v1', model: 'chat',
    fimTemplate: 'none', temperature: 0, maxTokens: 64,
  }, 'prefix', 'suffix');
  assert.equal(chat.url, 'https://example.test/v1/chat/completions');
  assert.equal(chat.body.stream, false);
  assert.equal(chat.body.temperature, 0);

  const completion = buildCompletionRequest({
    apiType: 'openai-completion', baseUrl: 'https://example.test/v1', model: 'fim',
    fimTemplate: 'none', maxTokens: 64,
  }, 'prefix', 'suffix');
  assert.equal(completion.body.stream, false);
});

test('SSE parser handles UTF-8 split bytes, CRLF, comments, [DONE], and cache usage', () => {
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

test('SSE parser accepts final unterminated event and ignores malformed payloads', () => {
  const result = parseCompletionSse([
    'data: {broken\n\n',
    'data: {"choices":[{"text":"ok"}]}',
  ]);
  assert.equal(result.text, 'ok');
  assert.equal(result.done, false);
});

test('parseUsage preserves DeepSeek cache fields', () => {
  assert.deepEqual(parseUsage({ apiType: 'deepseek-fim' }, {
    usage: { prompt_tokens: 2, completion_tokens: 3, prompt_cache_hit_tokens: 1, prompt_cache_miss_tokens: 1 },
  }), { prompt: 2, completion: 3, prompt_cache_hit_tokens: 1, prompt_cache_miss_tokens: 1 });
  assert.deepEqual(parseUsage({ apiType: 'deepseek-fim' }, {
    usage: { prompt_cache_hit_tokens: 8, prompt_cache_miss_tokens: 0 },
  }), { prompt: 0, completion: 0, prompt_cache_hit_tokens: 8, prompt_cache_miss_tokens: 0 });
});

test('requestAiCompletion parses direct SSE and reports cumulative cleaned progress', async (context) => {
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

test('stream progress removes suffix overlap before showing ghost text', async (context) => {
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

test('requestAiCompletion parses proxy SSE and JSON fallback without a key', async (context) => {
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

test('SSE stream finishes within finishGraceMs when finish_reason arrives without [DONE]', async (context) => {
  let cancelled = false;
  let sentFirst = false;
  context.mock.method(globalThis, 'fetch', async () => {
    const body = new ReadableStream({
      pull(controller) {
        if (!sentFirst) {
          sentFirst = true;
          controller.enqueue(encoder.encode('data: {"choices":[{"text":"int x = 1;","finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":4}}\n\n'));
          return;
        }
        // Keep stream open without sending [DONE]
        return new Promise(() => {});
      },
      cancel() {
        cancelled = true;
      },
    });
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
  });

  let usage = null;
  const text = await requestAiCompletion(deepSeek(), {
    prefix: 'p',
    suffix: '',
    streamIdleTimeoutMs: 500,
    finishGraceMs: 40,
    onUsage: (u) => { usage = u; },
  });
  assert.equal(text, 'int x = 1;');
  assert.equal(cancelled, true);
  assert.equal(usage?.prompt, 3);
  assert.equal(usage?.completion, 4);
});

test('SSE stream throws TimeoutError when stream sends only keep-alive without output', async (context) => {
  let cancelled = false;
  let sentKeepAlive = false;
  context.mock.method(globalThis, 'fetch', async () => {
    const body = new ReadableStream({
      pull(controller) {
        if (!sentKeepAlive) {
          sentKeepAlive = true;
          controller.enqueue(encoder.encode(': keep-alive\n\n'));
          return;
        }
        return new Promise(() => {});
      },
      cancel() {
        cancelled = true;
      },
    });
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
  });

  await assert.rejects(
    requestAiCompletion(deepSeek(), {
      prefix: 'p',
      suffix: '',
      streamIdleTimeoutMs: 45,
      finishGraceMs: 20,
    }),
    (err) => err?.name === 'TimeoutError' && /流式响应超时/.test(err.message),
  );
  assert.equal(cancelled, true);
});

test('SSE stream returns partial text gracefully when stream stalls mid-output', async (context) => {
  let cancelled = false;
  let sentChunk = false;
  context.mock.method(globalThis, 'fetch', async () => {
    const body = new ReadableStream({
      pull(controller) {
        if (!sentChunk) {
          sentChunk = true;
          controller.enqueue(encoder.encode('data: {"choices":[{"text":"cin >> a;"}]}\n\n'));
          return;
        }
        return new Promise(() => {});
      },
      cancel() {
        cancelled = true;
      },
    });
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
  });

  const text = await requestAiCompletion(deepSeek(), {
    prefix: 'p',
    suffix: '',
    streamIdleTimeoutMs: 45,
    finishGraceMs: 20,
  });
  assert.equal(text, 'cin >> a;');
  assert.equal(cancelled, true);
});
