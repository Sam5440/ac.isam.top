import assert from 'node:assert/strict';
import test from 'node:test';

import { clearAllSiteData, clearUiCaches } from '../lib/data-cleanup.js';
import { abortSwSync, syncResult } from '../lib/pwa/sync-client.mjs';

function channelHarness() {
  const channels = [];
  const makePort = () => ({ closed: false, close() { this.closed = true; } });
  function createChannel() {
    const channel = { port1: makePort(), port2: makePort() };
    channels.push(channel);
    return channel;
  }
  function checkClosed() {
    for (const { port1, port2 } of channels) {
      assert.equal(port1.closed, true);
      assert.equal(port2.closed, true);
      assert.equal(port1.onmessage, null);
      assert.equal(port1.onmessageerror, null);
    }
  }
  return { channels, createChannel, checkClosed };
}

test('无 Service Worker、未注册或已失效时无需等待，活跃控制器与注册对象去重', async () => {
  assert.equal(await abortSwSync({ serviceWorker: null }), false);
  assert.equal(await abortSwSync({ serviceWorker: { getRegistration: async () => undefined } }), false);
  assert.equal(await abortSwSync({ serviceWorker: { controller: { state: 'redundant' } } }), false);
  let calls = 0;
  const active = { postMessage(message, [port]) {
    calls++;
    assert.equal(message.type, 'ABORT_SYNC');
    port.postMessage({ type: 'SYNC_ABORTED', aborted: false });
    port.close();
  } };
  const serviceWorker = { controller: active, getRegistration: async () => ({ active }) };
  assert.equal(await abortSwSync({ serviceWorker }), false);
  assert.equal(calls, 1);
});

test('换版期间控制器和激活的 Worker 均确认后才允许清理', async () => {
  const harness = channelHarness();
  const controller = { postMessage() {} };
  const active = { postMessage() {} };
  const serviceWorker = { controller, getRegistration: async () => ({ active }) };
  let settled = false;
  const task = abortSwSync({ serviceWorker, createChannel: harness.createChannel }).then((result) => {
    settled = true;
    return result;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(harness.channels.length, 2);
  harness.channels[0].port1.onmessage({ data: { type: 'SYNC_ABORTED', aborted: true } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false);
  harness.channels[1].port1.onmessage({ data: { type: 'SYNC_ABORTED', aborted: false } });
  assert.equal(await task, true);
  harness.checkClosed();
});

test('注册查询和确认等待均受超时限制，未收到确认也要关闭端口', async () => {
  await assert.rejects(abortSwSync({ serviceWorker: { getRegistration: () => new Promise(() => {}) }, timeoutMs: 10 }), /超时/);
  const harness = channelHarness();
  const serviceWorker = { controller: { postMessage() {} } };
  await assert.rejects(abortSwSync({ serviceWorker, createChannel: harness.createChannel, timeoutMs: 10 }), /超时/);
  assert.equal(harness.channels.length, 1);
  harness.checkClosed();
});

test('发送异常、错误消息与无效确认都会拒绝并关闭全部端口', async () => {
  for (const failure of ['send', 'read', 'invalid']) {
    const harness = channelHarness();
    const active = { postMessage() {
      const { port1 } = harness.channels.at(-1);
      if (failure === 'send') throw new Error('发送失败');
      if (failure === 'read') port1.onmessageerror();
      if (failure === 'invalid') port1.onmessage({ data: { type: 'OFFLINE_SYNC' } });
    } };
    const serviceWorker = { controller: { postMessage() {} }, getRegistration: async () => ({ active }) };
    await assert.rejects(abortSwSync({ serviceWorker, createChannel: harness.createChannel }), /发送失败|无法读取|未收到/);
    assert.equal(harness.channels.length, 2);
    harness.checkClosed();
  }
});

test('停止确认或缓存删除失败时，界面清理和全站清理不再继续删除', async (context) => {
  const operations = [];
  const serviceWorker = {
    controller: { postMessage() { throw new Error('未停止'); } },
    getRegistrations() { operations.push('unregister'); return []; },
  };
  const globals = {
    navigator: { serviceWorker },
    caches: { has: () => true, keys: () => ['ac-pages'], delete: () => operations.push('cache') },
    localStorage: { clear: () => operations.push('localStorage') },
    sessionStorage: { clear: () => operations.push('sessionStorage'), removeItem: () => operations.push('reload') },
    indexedDB: { deleteDatabase() { operations.push('indexedDB'); throw new Error('未授权'); } },
  };
  for (const [key, value] of Object.entries(globals)) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    context.after(() => {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    });
  }
  await assert.rejects(clearUiCaches(), /未停止/);
  await assert.rejects(clearAllSiteData(), /未停止/);
  assert.deepEqual(operations, []);
  serviceWorker.controller = null;
  globalThis.caches.keys = () => ['ac-shell', 'ac-pages'];
  globalThis.caches.delete = (name) => { operations.push(name); throw new Error('无法删除'); };
  await assert.rejects(clearUiCaches(), /无法删除/);
  await assert.rejects(clearAllSiteData(), /无法删除/);
  assert.deepEqual(operations, ['ac-shell', 'ac-shell']);
});

test('编译器部分下载失败按实际就绪文件计数，题库资源失败不提示成功', () => {
  const partial = syncResult({ meta: { compilerFiles: 10, failed: 3 }, added: 5 });
  assert.equal(partial.ok, false);
  assert.match(partial.message, /7\/10/);
  assert.doesNotMatch(partial.message, /同步完成/);
  assert.equal(syncResult({ meta: { compilerFiles: 10, failed: 0 } }).ok, true);
  assert.equal(syncResult({ meta: { pages: 100, failed: 1 } }).ok, false);
  assert.equal(syncResult({ total: 100, failed: 1 }).ok, false);
  assert.equal(syncResult({ total: 100, added: 50 }).ok, true);
});
