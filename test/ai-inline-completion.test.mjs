import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';

import {
  hasCompleteLine,
  registerAiInlineCompletions,
  trimToCompleteLines,
} from '../lib/ai/inlineCompletion.js';
import { getTokenStats, resetTokenStats } from '../lib/ai/tokenStats.js';

const encoder = new TextEncoder();

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
  };
}

function installMockWindow(t) {
  const prevWindow = globalThis.window;
  globalThis.window = { localStorage: createMemoryStorage() };
  resetTokenStats();
  t.after(() => {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  });
}

function createMockMonaco() {
  let provider = null;
  const monaco = {
    languages: {
      InlineCompletionTriggerKind: { Automatic: 0, Explicit: 1 },
      registerInlineCompletionsProvider(_langs, p) {
        provider = p;
        return { dispose() {} };
      },
    },
  };
  return {
    monaco,
    getProvider: () => provider,
  };
}

function createMockModel(initial = '') {
  let value = initial;
  let versionId = 1;
  const contentListeners = new Set();
  const disposeListeners = new Set();

  const getOffsetAt = (pos) => {
    const lines = value.split('\n');
    let offset = 0;
    for (let i = 0; i < pos.lineNumber - 1 && i < lines.length; i++) {
      offset += lines[i].length + 1;
    }
    return Math.min(value.length, offset + Math.max(0, pos.column - 1));
  };

  const getPositionAt = (offset) => {
    const clamped = Math.max(0, Math.min(value.length, offset));
    const head = value.slice(0, clamped);
    const parts = head.split('\n');
    return {
      lineNumber: parts.length,
      column: parts[parts.length - 1].length + 1,
    };
  };

  return {
    getValue: () => value,
    getValueLength: () => value.length,
    getVersionId: () => versionId,
    getOffsetAt,
    getPositionAt,
    getValueInRange(range) {
      const start = getOffsetAt({ lineNumber: range.startLineNumber, column: range.startColumn });
      const end = getOffsetAt({ lineNumber: range.endLineNumber, column: range.endColumn });
      return value.slice(start, end);
    },
    setText(next) {
      value = next;
      versionId += 1;
      for (const cb of [...contentListeners]) cb();
    },
    dispose() {
      for (const cb of [...disposeListeners]) cb();
    },
    onDidChangeContent(cb) {
      contentListeners.add(cb);
      return { dispose() { contentListeners.delete(cb); } };
    },
    onWillDispose(cb) {
      disposeListeners.add(cb);
      return { dispose() { disposeListeners.delete(cb); } };
    },
  };
}

function createMockToken() {
  const listeners = new Set();
  const token = {
    isCancellationRequested: false,
    onCancellationRequested(cb) {
      listeners.add(cb);
      return { dispose() { listeners.delete(cb); } };
    },
    cancel() {
      if (token.isCancellationRequested) return;
      token.isCancellationRequested = true;
      for (const cb of [...listeners]) cb();
    },
  };
  return token;
}

function deepSeekAi(overrides = {}) {
  return {
    enabled: true,
    activeId: 'p_ds',
    name: 'DeepSeek',
    apiType: 'deepseek-fim',
    baseUrl: 'https://api.deepseek.com',
    apiKey: 'sk-test-placeholder',
    model: 'deepseek-flash',
    fimTemplate: 'none',
    temperature: 0.2,
    maxTokens: 256,
    trigger: 'auto',
    debounceMs: 0,
    useProxy: false,
    stream: true,
    ...overrides,
  };
}

function setupProvider(t, { settings, ...options } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  installMockWindow(t);
  const { monaco, getProvider } = createMockMonaco();
  const ai = deepSeekAi(settings);
  const statuses = [];
  registerAiInlineCompletions(monaco, () => ai, (status) => statuses.push(status), options);
  const complete = (model, column, { token = createMockToken(), triggerKind = 0 } = {}) =>
    getProvider().provideInlineCompletions(model, { lineNumber: 2, column }, { triggerKind }, token);
  return { ai, complete, statuses };
}

async function advance(t, ms) {
  t.mock.timers.tick(ms);
  await nextTurn();
}

function mockStream(t) {
  let stream;
  const request = t.mock.method(globalThis, 'fetch', async (_url, { signal }) => {
    const body = new ReadableStream({
      start(controller) {
        stream = controller;
        signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
      },
    });
    return new Response(body, { headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
  });
  async function send(event) {
    stream.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
    await nextTurn();
  }
  return {
    request,
    text: (text) => send({ choices: [{ text }] }),
    async finish(usage) {
      if (usage) await send({ choices: [{ text: '', finish_reason: 'stop' }], usage });
      stream.enqueue(encoder.encode('data: [DONE]\n\n'));
      stream.close();
      await nextTurn();
    },
  };
}

function mockPendingFetch(t) {
  const signals = [];
  t.mock.method(globalThis, 'fetch', (_url, { signal }) => {
    signals.push(signal);
    return new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  });
  return signals;
}

test('行内补全：识别完整行时忽略空白行并截去未写完的末行', () => {
  assert.equal(hasCompleteLine('cin'), false);
  assert.equal(hasCompleteLine('   \ncin'), false);
  assert.equal(hasCompleteLine('cin >> a;\n'), true);
  assert.equal(hasCompleteLine('cin >> a;\n  cout'), true);

  assert.equal(trimToCompleteLines('cin'), '');
  assert.equal(trimToCompleteLines('  \ncin'), '');
  assert.equal(trimToCompleteLines('cin >> a;\n'), 'cin >> a;');
  assert.equal(trimToCompleteLines('cin >> a;\n    cout << a'), 'cin >> a;');
  assert.equal(trimToCompleteLines('line1\nline2\npartial'), 'line1\nline2');
});

test('行内补全：注册提供器时保留 Monaco 的自适应防抖', () => {
  const { monaco, getProvider } = createMockMonaco();
  registerAiInlineCompletions(monaco, () => deepSeekAi(), () => {});
  const provider = getProvider();
  assert.equal(Object.prototype.hasOwnProperty.call(provider, 'debounceDelayMs'), false);
  assert.equal(provider.debounceDelayMs, undefined);
});

test('行内补全：首行等待期内收齐多个分块时返回全文并恢复空闲', async (t) => {
  const { complete, statuses } = setupProvider(t, { streamFirstLineGraceMs: 120 });
  const stream = mockStream(t);
  const model = createMockModel('int main() {\n    \n}');
  const pending = complete(model, 5);
  await stream.text('cin');
  await stream.text(' >> a >> b;\n');
  await advance(t, 119);
  await stream.text('    cout << a + b << endl;');
  await stream.finish();

  const res = await pending;
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].insertText, 'cin >> a >> b;\n    cout << a + b << endl;');
  assert.equal(statuses.at(0), 'thinking');
  assert.equal(statuses.at(-1), 'idle');
});

test('行内补全：单行分块没有换行符时等到流结束再返回整行', async (t) => {
  const { complete, statuses } = setupProvider(t, { streamFirstLineGraceMs: 40 });
  const stream = mockStream(t);
  const model = createMockModel('int main() {\n    \n}');
  const pending = complete(model, 5);
  await stream.text('return');
  await advance(t, 40);
  assert.equal(statuses.at(-1), 'thinking');
  await stream.text(' 0;');
  await stream.finish();

  const res = await pending;
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].insertText, 'return 0;');
});

test('行内补全：首行等待期结束时只预览完整行，流结束后复用全文缓存', async (t) => {
  const { complete, statuses } = setupProvider(t, {
    streamFirstLineGraceMs: 40,
    streamTailCapMs: 2000,
  });
  const stream = mockStream(t);
  const model = createMockModel('int main() {\n    \n}');
  const pending = complete(model, 5);
  await stream.text('int a, b;\n');
  await advance(t, 5);
  await stream.text('    cin >>');
  await advance(t, 34);
  assert.equal(statuses.at(-1), 'thinking');
  await advance(t, 1);
  const previewRes = await pending;
  assert.equal(previewRes.items.length, 1);
  assert.equal(previewRes.items[0].insertText, 'int a, b;');

  await advance(t, 55);
  await stream.text(' a >> b;\n    cout << a + b << endl;');
  await stream.finish({ prompt_tokens: 10, completion_tokens: 15 });
  const cached = complete(model, 5);
  assert.equal(stream.request.mock.callCount(), 1);
  const cachedRes = await cached;
  assert.equal(cachedRes.items.length, 1);
  assert.equal(cachedRes.items[0].insertText, 'int a, b;\n    cin >> a >> b;\n    cout << a + b << endl;');
});

test('行内补全：取消令牌或编辑内容时立即中止自动和手动请求', async (t) => {
  const { ai, complete } = setupProvider(t, { onlineTimeoutMs: 5000 });
  const signals = mockPendingFetch(t);
  const model = createMockModel('int main() {\n    a\n}');
  const token = createMockToken();
  const pending = complete(model, 6, { token });
  await nextTurn();
  assert.equal(signals.length, 1);
  assert.equal(signals[0].aborted, false);
  token.cancel();
  assert.equal(signals[0].aborted, true);
  assert.deepEqual(await pending, { items: [] });

  const automatic = complete(model, 6);
  await nextTurn();
  assert.equal(signals.length, 2);
  assert.equal(signals[1].aborted, false);
  ai.debounceMs = 80;
  model.setText('int main() {\n    ab\n}');
  assert.equal(signals[1].aborted, true);
  assert.deepEqual(await automatic, { items: [] });

  ai.trigger = 'manual';
  ai.debounceMs = 0;
  const manual = complete(model, 7, { triggerKind: 1 });
  await nextTurn();
  assert.equal(signals.length, 3);
  assert.equal(signals[2].aborted, false);
  model.setText('int main() {\n    abc\n}');
  assert.equal(signals[2].aborted, true);
  assert.deepEqual(await manual, { items: [] });
});

test('行内补全：仅移动光标触发防抖时立即中止前一请求', async (t) => {
  const { ai, complete } = setupProvider(t, { onlineTimeoutMs: 5000 });
  const signals = mockPendingFetch(t);
  const model = createMockModel('int main() {\n    xy\n}');
  const first = complete(model, 6);
  await nextTurn();
  assert.equal(signals.length, 1);
  assert.equal(signals[0].aborted, false);

  ai.debounceMs = 100;
  const token = createMockToken();
  const second = complete(model, 7, { token });
  assert.equal(signals[0].aborted, true);
  token.cancel();
  assert.deepEqual(await first, { items: [] });
  assert.deepEqual(await second, { items: [] });
});

test('行内补全：防抖结束后才发出请求并获得完整的超时预算', async (t) => {
  const { complete } = setupProvider(t, {
    settings: { debounceMs: 60, stream: false },
    onlineTimeoutMs: 75,
  });
  const response = Promise.withResolvers();
  const request = t.mock.method(globalThis, 'fetch', () => response.promise);

  const model = createMockModel('int main() {\n    x\n}');
  const pending = complete(model, 6);
  await advance(t, 59);
  assert.equal(request.mock.callCount(), 0);
  await advance(t, 1);
  assert.equal(request.mock.callCount(), 1);
  await advance(t, 74);
  assert.equal(request.mock.calls[0].arguments[1].signal.aborted, false);
  response.resolve(Response.json({ choices: [{ text: 'ok;' }] }));
  const res = await pending;
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].insertText, 'ok;');
});

test('行内补全：请求超时和 HTTP 401 各自保留错误提示并累计错误次数', async (t) => {
  const { complete, statuses } = setupProvider(t, {
    settings: { stream: false },
    onlineTimeoutMs: 40,
  });
  const signals = mockPendingFetch(t);
  const model = createMockModel('int main() {\n    a\n}');

  const pending = complete(model, 6);
  await advance(t, 39);
  assert.equal(signals[0].aborted, false);
  assert.equal(statuses.at(-1), 'thinking');
  await advance(t, 1);
  assert.equal(signals[0].reason.name, 'TimeoutError');
  assert.deepEqual(await pending, { items: [] });
  assert.equal(statuses.at(-1)?.timeout, true);
  assert.match(statuses.at(-1)?.error || '', /超时/);

  globalThis.fetch.mock.mockImplementationOnce(async () =>
    Response.json({ error: { message: 'Invalid API Key' } }, { status: 401 }));
  model.setText('int main() {\n    ab\n}');
  assert.deepEqual(await complete(model, 7), { items: [] });
  assert.equal(statuses.at(-1)?.timeout, false);
  assert.equal(statuses.at(-1)?.error, 'Invalid API Key');

  const stats = getTokenStats();
  assert.equal(stats.profiles.p_ds.errors, 2);
});

test('行内补全：防抖到期前取消时恢复空闲且到期后不发新请求', async (t) => {
  const { ai, complete, statuses } = setupProvider(t, { onlineTimeoutMs: 5000 });
  const signals = mockPendingFetch(t);
  const model = createMockModel('int main() {\n    a\n}');

  const first = complete(model, 6);
  await nextTurn();
  assert.equal(statuses.at(-1), 'thinking');

  ai.debounceMs = 80;
  model.setText('int main() {\n    ab\n}');
  const token = createMockToken();
  const second = complete(model, 7, { token });
  await advance(t, 79);
  assert.equal(signals.length, 1);
  token.cancel();
  assert.deepEqual(await first, { items: [] });
  assert.deepEqual(await second, { items: [] });
  assert.equal(statuses.at(-1), 'idle');
  await advance(t, 1);
  assert.equal(signals.length, 1);
});

test('行内补全：请求失败后命中缓存时清除错误并恢复空闲', async (t) => {
  const { complete, statuses } = setupProvider(t, { settings: { stream: false } });
  const request = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ error: { message: 'boom' } }, { status: 500 }));
  request.mock.mockImplementationOnce(async () => Response.json({ choices: [{ text: 'cached_val;' }] }));
  const model = createMockModel('int main() {\n    a\n}');

  const ok = await complete(model, 6);
  assert.equal(ok.items[0].insertText, 'cached_val;');

  model.setText('int main() {\n    b\n}');
  await complete(model, 6);
  assert.equal(statuses.at(-1)?.error, 'boom');

  model.setText('int main() {\n    a\n}');
  const hit = await complete(model, 6);
  assert.equal(hit.items[0].insertText, 'cached_val;');
  assert.equal(statuses.at(-1), 'idle');
  assert.equal(request.mock.callCount(), 2);
});

test('行内补全：写入缓存满 15 秒仍命中，超过 15 秒后重新请求', async (t) => {
  const { complete } = setupProvider(t, { settings: { stream: false } });
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ choices: [{ text: 'fresh;' }] }));
  request.mock.mockImplementationOnce(async () => Response.json({ choices: [{ text: 'original;' }] }));
  const model = createMockModel('int main() {\n    a\n}');

  const first = await complete(model, 6);
  assert.equal(first.items[0].insertText, 'original;');
  await advance(t, 15_000);
  const hit = await complete(model, 6);
  assert.equal(hit.items[0].insertText, 'original;');
  assert.equal(request.mock.callCount(), 1);
  await advance(t, 1);
  const refreshed = await complete(model, 6);
  assert.equal(refreshed.items[0].insertText, 'fresh;');
  assert.equal(request.mock.callCount(), 2);
});
