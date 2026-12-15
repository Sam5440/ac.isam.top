import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cancelTabFetches,
  MAX_FETCH_TEXT_BYTES,
  readResponseText,
  runFetchTask,
} from '../extensions/ac-bridge/src/fetch-response.js';

test('原站响应可跨块解码中文，恰好 4 MiB 和空响应均可返回', async () => {
  const signal = new AbortController().signal;
  const bytes = new TextEncoder().encode('题库');
  const response = new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.slice(0, 2));
      controller.enqueue(bytes.slice(2));
      controller.close();
    },
  }));
  assert.equal(await readResponseText(response, signal), '题库');
  assert.equal(MAX_FETCH_TEXT_BYTES, 4 * 1024 * 1024);
  const boundary = new Response(new Uint8Array(MAX_FETCH_TEXT_BYTES));
  assert.equal((await readResponseText(boundary, signal)).length, MAX_FETCH_TEXT_BYTES);
  assert.equal(await readResponseText(new Response(null, { status: 204 }), signal), '');
});

test('原站响应按头或实际字节超限时取消流并拒绝，不返回截断文本', async () => {
  for (const declared of [MAX_FETCH_TEXT_BYTES + 1, null, 16]) {
    let cancelled = false;
    const response = new Response(new ReadableStream({
      start(controller) {
        if (declared !== MAX_FETCH_TEXT_BYTES + 1) {
          controller.enqueue(new Uint8Array(MAX_FETCH_TEXT_BYTES - 2));
          controller.enqueue(new TextEncoder().encode('题'));
        }
      },
      cancel() { cancelled = true; },
    }), { headers: declared ? { 'Content-Length': String(declared) } : {} });
    await assert.rejects(readResponseText(response, new AbortController().signal), /超过 4 MiB/);
    assert.equal(cancelled, true);
    assert.equal(response.body.locked, false);
  }
});

test('原站请求超时主动中止，覆盖等待响应和读取流两阶段', async () => {
  const pending = new Promise(() => {});
  let requestSignal;
  await assert.rejects(runFetchTask(1, (signal) => {
    requestSignal = signal;
    return pending;
  }, 10), { name: 'TimeoutError' });
  assert.equal(requestSignal.aborted, true);
  let aborted;
  const response = new Response(new ReadableStream({
    cancel(reason) { aborted = reason; },
  }));
  await assert.rejects(runFetchTask(1, (signal) => readResponseText(response, signal), 10), { name: 'TimeoutError' });
  assert.equal(aborted.name, 'TimeoutError');
  assert.equal(response.body.locked, false);
});

test('只取消关闭标签的请求，已完成的任务不再受影响', async () => {
  const completed = await runFetchTask(2, (signal) => signal);
  const first = runFetchTask(2, () => new Promise(() => {}));
  const second = runFetchTask(2, () => new Promise(() => {}));
  const separate = runFetchTask(3, async () => 'ok');
  cancelTabFetches(2);
  await Promise.all([first, second].map((request) => assert.rejects(request, { name: 'AbortError' })));
  assert.equal(await separate, 'ok');
  assert.equal(completed.aborted, false);
});

test('扩展报告设置部分同步失败，POST 响应过大只发一次且提示核查记录', async (context) => {
  const originalChrome = globalThis.chrome;
  context.after(() => {
    if (originalChrome === undefined) delete globalThis.chrome;
    else globalThis.chrome = originalChrome;
  });
  let handleMessage;
  let failure = '';
  let stored = { acBridgeSettings: { cookieCompat: false } };
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => {
    return new Response('too large', { headers: { 'Content-Length': String(MAX_FETCH_TEXT_BYTES + 1) } });
  });
  context.mock.method(console, 'warn', () => {});
  globalThis.chrome = {
    runtime: {
      getURL: (file) => `chrome-extension://mock/${file}`,
      onInstalled: { addListener() {} },
      onMessage: { addListener(callback) { handleMessage = callback; } },
    },
    storage: { local: {
      async get() { return stored; },
      async set(value) { stored = value; },
    } },
    declarativeNetRequest: {
      async getDynamicRules() { return []; },
      async updateDynamicRules() {
        if (failure === '动态规则') throw new Error('mock failed');
      },
    },
    scripting: {
      async getRegisteredContentScripts() { return []; },
      async unregisterContentScripts() {},
      async registerContentScripts() {
        if (failure === '内容脚本') throw new Error('mock failed');
      },
    },
  };
  await import('../extensions/ac-bridge/src/background.js');
  const send = (message) => new Promise((resolve) => {
    const url = message.channel === 'ac-bridge-ui' ? chrome.runtime.getURL('options.html') : 'https://ac.yslsy.top/';
    const sender = { url, tab: { id: 4 } };
    assert.equal(handleMessage(message, sender, resolve), true);
  });
  const save = () => send({ channel: 'ac-bridge-ui', type: 'SAVE_SETTINGS', patch: { customDomains: ['mock.invalid'] } });
  for (const subsystem of ['动态规则', '内容脚本']) {
    failure = subsystem;
    const result = await save();
    assert.equal(result.ok, false);
    assert.match(result.error, /设置已保存/);
    assert.ok(result.error.includes(subsystem));
  }
  failure = '';
  assert.equal((await save()).ok, true);
  const result = await send({
    channel: 'ac-bridge-site', type: 'FETCH', payload: { method: 'POST', url: 'https://mock.invalid/' },
  });
  assert.equal(fetchMock.mock.callCount(), 1);
  assert.equal(result.ok, false);
  assert.match(result.error, /超过 4 MiB/);
  assert.match(result.error, /避免重复提交/);
});
