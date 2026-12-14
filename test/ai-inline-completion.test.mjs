import assert from 'node:assert/strict';
import test from 'node:test';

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

function delayedSseResponse(steps, signal) {
  let timer = null;
  let closed = false;
  const body = new ReadableStream({
    start(controller) {
      let i = 0;
      const pushNext = () => {
        if (closed || signal?.aborted) return;
        if (i >= steps.length) {
          closed = true;
          controller.close();
          return;
        }
        const step = steps[i++];
        if (step.delayMs > 0) {
          timer = setTimeout(() => {
            timer = null;
            if (closed || signal?.aborted) return;
            controller.enqueue(encoder.encode(step.chunk));
            pushNext();
          }, step.delayMs);
        } else {
          controller.enqueue(encoder.encode(step.chunk));
          pushNext();
        }
      };
      signal?.addEventListener('abort', () => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        if (!closed) {
          closed = true;
          try {
            controller.error(signal.reason ?? new DOMException('Aborted', 'AbortError'));
          } catch {}
        }
      }, { once: true });
      pushNext();
    },
    cancel() {
      closed = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    },
  });
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/event-stream; charset=utf-8' },
  });
}

test('hasCompleteLine and trimToCompleteLines respect complete line boundaries', () => {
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

test('provider omits debounceDelayMs so Monaco adaptive debounce stays active', () => {
  const { monaco, getProvider } = createMockMonaco();
  registerAiInlineCompletions(monaco, () => deepSeekAi(), () => {});
  const provider = getProvider();
  assert.equal(Object.prototype.hasOwnProperty.call(provider, 'debounceDelayMs'), false);
  assert.equal(provider.debounceDelayMs, undefined);
});

test('short multi-token streaming completion returns full text instead of first 3-char token', async (t) => {
  installMockWindow(t);
  t.mock.method(globalThis, 'fetch', async (_url, init) => delayedSseResponse([
    { delayMs: 5, chunk: 'data: {"choices":[{"text":"cin"}]}\n\n' },
    { delayMs: 10, chunk: 'data: {"choices":[{"text":" >> a >> b;\\n"}]}\n\n' },
    { delayMs: 10, chunk: 'data: {"choices":[{"text":"    cout << a + b << endl;"}]}\n\n' },
    { delayMs: 5, chunk: 'data: [DONE]\n\n' },
  ], init.signal));

  const { monaco, getProvider } = createMockMonaco();
  const statuses = [];
  registerAiInlineCompletions(monaco, () => deepSeekAi(), (s) => statuses.push(s), {
    streamFirstLineGraceMs: 120,
  });

  const model = createMockModel('int main() {\n    \n}');
  const res = await getProvider().provideInlineCompletions(
    model,
    { lineNumber: 2, column: 5 },
    { triggerKind: 0 },
    createMockToken(),
  );

  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].insertText, 'cin >> a >> b;\n    cout << a + b << endl;');
  assert.equal(statuses.at(0), 'thinking');
  assert.equal(statuses.at(-1), 'idle');
});

test('single-line streaming completion without newline waits and returns full line', async (t) => {
  installMockWindow(t);
  t.mock.method(globalThis, 'fetch', async (_url, init) => delayedSseResponse([
    { delayMs: 5, chunk: 'data: {"choices":[{"text":"return"}]}\n\n' },
    { delayMs: 10, chunk: 'data: {"choices":[{"text":" 0;"}]}\n\n' },
    { delayMs: 5, chunk: 'data: [DONE]\n\n' },
  ], init.signal));

  const { monaco, getProvider } = createMockMonaco();
  registerAiInlineCompletions(monaco, () => deepSeekAi(), () => {}, {
    streamFirstLineGraceMs: 40,
  });

  const model = createMockModel('int main() {\n    \n}');
  const res = await getProvider().provideInlineCompletions(
    model,
    { lineNumber: 2, column: 5 },
    { triggerKind: 0 },
    createMockToken(),
  );

  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].insertText, 'return 0;');
});

test('long multi-line stream returns clean line-boundary preview after grace and caches full completion', async (t) => {
  installMockWindow(t);
  let fetchCalls = 0;
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    fetchCalls += 1;
    return delayedSseResponse([
      { delayMs: 5, chunk: 'data: {"choices":[{"text":"int a, b;\\n"}]}\n\n' },
      { delayMs: 5, chunk: 'data: {"choices":[{"text":"    cin >>"}]}\n\n' },
      { delayMs: 90, chunk: 'data: {"choices":[{"text":" a >> b;\\n    cout << a + b << endl;"}]}\n\n' },
      { delayMs: 5, chunk: 'data: {"choices":[{"text":"","finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":15}}\n\n' },
      { delayMs: 5, chunk: 'data: [DONE]\n\n' },
    ], init.signal);
  });

  const { monaco, getProvider } = createMockMonaco();
  registerAiInlineCompletions(monaco, () => deepSeekAi(), () => {}, {
    streamFirstLineGraceMs: 40,
    streamTailCapMs: 2000,
  });

  const model = createMockModel('int main() {\n    \n}');
  const previewRes = await getProvider().provideInlineCompletions(
    model,
    { lineNumber: 2, column: 5 },
    { triggerKind: 0 },
    createMockToken(),
  );
  // Must NOT include the half-written "    cin >>" line
  assert.equal(previewRes.items.length, 1);
  assert.equal(previewRes.items[0].insertText, 'int a, b;');

  // Wait for background tail stream to finish and populate cache
  await new Promise((r) => setTimeout(r, 150));

  const cachedRes = await getProvider().provideInlineCompletions(
    model,
    { lineNumber: 2, column: 5 },
    { triggerKind: 0 },
    createMockToken(),
  );
  assert.equal(fetchCalls, 1);
  assert.equal(cachedRes.items.length, 1);
  assert.equal(cachedRes.items[0].insertText, 'int a, b;\n    cin >> a >> b;\n    cout << a + b << endl;');
});

test('token cancellation, pre-debounce new trigger, and model edit immediately abort stale requests', async (t) => {
  installMockWindow(t);
  const signals = [];
  t.mock.method(globalThis, 'fetch', (_url, init) => {
    signals.push(init.signal);
    return new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        reject(init.signal.reason ?? new DOMException('Aborted', 'AbortError'));
      }, { once: true });
    });
  });

  const { monaco, getProvider } = createMockMonaco();
  let ai = deepSeekAi({ debounceMs: 0 });
  registerAiInlineCompletions(monaco, () => ai, () => {}, { onlineTimeoutMs: 5000 });
  const provider = getProvider();

  // Case A: token.cancel() aborts in-flight fetch immediately
  const modelA = createMockModel('int main() {\n    a\n}');
  const tokA = createMockToken();
  const pA = provider.provideInlineCompletions(modelA, { lineNumber: 2, column: 6 }, { triggerKind: 0 }, tokA);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(signals.length, 1);
  assert.equal(signals[0].aborted, false);
  tokA.cancel();
  const resA = await pA;
  assert.deepEqual(resA, { items: [] });
  assert.equal(signals[0].aborted, true);

  // Case B: new trigger with debounceMs > 0 aborts previous operation BEFORE waiting debounce
  const pB1 = provider.provideInlineCompletions(modelA, { lineNumber: 2, column: 6 }, { triggerKind: 0 }, createMockToken());
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(signals.length, 2);
  assert.equal(signals[1].aborted, false);

  ai = deepSeekAi({ debounceMs: 80 });
  modelA.setText('int main() {\n    ab\n}'); // even before debounce, edit listener or next call aborts
  assert.equal(signals[1].aborted, true);
  await pB1;

  // Case C: model.onDidChangeContent aborts active operation even without a subsequent trigger (e.g. manual mode)
  ai = deepSeekAi({ trigger: 'manual', debounceMs: 0 });
  const pC = provider.provideInlineCompletions(modelA, { lineNumber: 2, column: 7 }, { triggerKind: 1 }, createMockToken());
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(signals.length, 3);
  assert.equal(signals[2].aborted, false);
  modelA.setText('int main() {\n    abc\n}');
  assert.equal(signals[2].aborted, true);
  await pC;
});

test('new trigger entering debounce aborts previous operation even without content event', async (t) => {
  installMockWindow(t);
  const signals = [];
  t.mock.method(globalThis, 'fetch', (_url, init) => {
    signals.push(init.signal);
    return new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        reject(init.signal.reason ?? new DOMException('Aborted', 'AbortError'));
      }, { once: true });
    });
  });

  const { monaco, getProvider } = createMockMonaco();
  let ai = deepSeekAi({ debounceMs: 0 });
  registerAiInlineCompletions(monaco, () => ai, () => {}, { onlineTimeoutMs: 5000 });
  const provider = getProvider();
  const model = createMockModel('int main() {\n    xy\n}');

  const p1 = provider.provideInlineCompletions(model, { lineNumber: 2, column: 6 }, { triggerKind: 0 }, createMockToken());
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(signals.length, 1);
  assert.equal(signals[0].aborted, false);

  // Move cursor to different offset while setting debounceMs=100 (no onDidChangeContent fired)
  ai = deepSeekAi({ debounceMs: 100 });
  const tok2 = createMockToken();
  const p2 = provider.provideInlineCompletions(model, { lineNumber: 2, column: 7 }, { triggerKind: 0 }, tok2);
  // Immediately aborted BEFORE 100ms debounce elapses
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(signals[0].aborted, true);
  tok2.cancel();
  await Promise.all([p1, p2]);
});

test('debounce duration does not reduce HTTP request timeout budget', async (t) => {
  installMockWindow(t);
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, 45);
      init.signal?.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(init.signal.reason);
      }, { once: true });
    });
    return new Response(JSON.stringify({ choices: [{ text: 'ok;' }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });

  const { monaco, getProvider } = createMockMonaco();
  registerAiInlineCompletions(monaco, () => deepSeekAi({ debounceMs: 60, stream: false }), () => {}, {
    onlineTimeoutMs: 75,
  });

  const model = createMockModel('int main() {\n    x\n}');
  const res = await getProvider().provideInlineCompletions(
    model,
    { lineNumber: 2, column: 6 },
    { triggerKind: 0 },
    createMockToken(),
  );
  // Total wall time is ~105ms > 75ms, yet HTTP portion is 45ms < 75ms, so it succeeds
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].insertText, 'ok;');
});

test('TimeoutError and HTTP errors persist onStatus({error, timeout}) and increment tokenStats errors', async (t) => {
  installMockWindow(t);
  let mode = 'timeout';
  t.mock.method(globalThis, 'fetch', (_url, init) => {
    if (mode === 'timeout') {
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          reject(init.signal.reason);
        }, { once: true });
      });
    }
    return Promise.resolve(new Response(JSON.stringify({ error: { message: 'Invalid API Key' } }), {
      status: 401,
      headers: { 'content-type': 'application/json' },
    }));
  });

  const { monaco, getProvider } = createMockMonaco();
  const statuses = [];
  registerAiInlineCompletions(monaco, () => deepSeekAi({ stream: false }), (s) => statuses.push(s), {
    onlineTimeoutMs: 40,
  });
  const provider = getProvider();
  const model = createMockModel('int main() {\n    a\n}');

  const r1 = await provider.provideInlineCompletions(model, { lineNumber: 2, column: 6 }, { triggerKind: 0 }, createMockToken());
  assert.deepEqual(r1, { items: [] });
  assert.equal(statuses.at(-1)?.timeout, true);
  assert.match(statuses.at(-1)?.error || '', /超时/);

  mode = 'http401';
  model.setText('int main() {\n    ab\n}');
  const r2 = await provider.provideInlineCompletions(model, { lineNumber: 2, column: 7 }, { triggerKind: 0 }, createMockToken());
  assert.deepEqual(r2, { items: [] });
  assert.equal(statuses.at(-1)?.timeout, false);
  assert.equal(statuses.at(-1)?.error, 'Invalid API Key');

  const stats = getTokenStats();
  assert.equal(stats.profiles.p_ds.errors, 2);
});

test('cancelling debounced trigger while previous request was thinking resets status to idle', async (t) => {
  installMockWindow(t);
  t.mock.method(globalThis, 'fetch', (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
  }));

  const { monaco, getProvider } = createMockMonaco();
  const statuses = [];
  let ai = deepSeekAi({ debounceMs: 0 });
  registerAiInlineCompletions(monaco, () => ai, (s) => statuses.push(s), { onlineTimeoutMs: 5000 });
  const provider = getProvider();
  const model = createMockModel('int main() {\n    a\n}');

  const p1 = provider.provideInlineCompletions(model, { lineNumber: 2, column: 6 }, { triggerKind: 0 }, createMockToken());
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(statuses.at(-1), 'thinking');

  ai = deepSeekAi({ debounceMs: 80 });
  model.setText('int main() {\n    ab\n}');
  const tok2 = createMockToken();
  const p2 = provider.provideInlineCompletions(model, { lineNumber: 2, column: 7 }, { triggerKind: 0 }, tok2);
  await new Promise((r) => setTimeout(r, 15));
  tok2.cancel();
  await Promise.all([p1, p2]);
  assert.equal(statuses.at(-1), 'idle');
});

test('cache hit clears prior error status back to idle', async (t) => {
  installMockWindow(t);
  let fail = false;
  t.mock.method(globalThis, 'fetch', async () => {
    if (fail) {
      return new Response(JSON.stringify({ error: { message: 'boom' } }), {
        status: 500,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ choices: [{ text: 'cached_val;' }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });

  const { monaco, getProvider } = createMockMonaco();
  const statuses = [];
  registerAiInlineCompletions(monaco, () => deepSeekAi({ stream: false }), (s) => statuses.push(s));
  const provider = getProvider();
  const model = createMockModel('int main() {\n    a\n}');

  // First call caches result for 'a'
  const ok = await provider.provideInlineCompletions(model, { lineNumber: 2, column: 6 }, { triggerKind: 0 }, createMockToken());
  assert.equal(ok.items[0].insertText, 'cached_val;');

  // Second call on 'b' fails -> status has error
  fail = true;
  model.setText('int main() {\n    b\n}');
  await provider.provideInlineCompletions(model, { lineNumber: 2, column: 6 }, { triggerKind: 0 }, createMockToken());
  assert.equal(statuses.at(-1)?.error, 'boom');

  // Third call reverts to 'a' -> hits cache -> clears error to 'idle'
  model.setText('int main() {\n    a\n}');
  const hit = await provider.provideInlineCompletions(model, { lineNumber: 2, column: 6 }, { triggerKind: 0 }, createMockToken());
  assert.equal(hit.items[0].insertText, 'cached_val;');
  assert.equal(statuses.at(-1), 'idle');
});
