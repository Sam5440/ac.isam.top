import assert from 'node:assert/strict';
import test from 'node:test';

import { clearAllSiteData, clearUiCaches, inspectCleanupStats } from '../lib/data-cleanup.js';
import { createFolder, deleteFolder, putFile, readWorkspace } from '../lib/ide-workspace.js';

function memoryStorage(...keys) {
  const entries = new Set(keys);
  return {
    entries,
    get length() { return entries.size; },
    removeItem: (key) => entries.delete(key),
    clear: () => entries.clear(),
  };
}

function mockBrowser(context, indexedDB) {
  const buckets = new Set(['ac-shell', 'ac-pages', 'ac-runtime', 'compiler-runtime-v1', 'other']);
  const open = context.mock.fn();
  const unregister = context.mock.fn(async () => true);
  const serviceWorker = {
    getRegistrations: async () => [
      { async unregister() { throw new Error('注销失败'); } },
      { unregister: async () => false },
      { unregister },
    ],
  };
  const globals = {
    indexedDB,
    localStorage: memoryStorage('stmt-settings-v1', 'ysc-ide-samples-v1'),
    sessionStorage: memoryStorage('ac-stale-reload', 'other-session'),
    navigator: { serviceWorker, storage: { estimate: async () => ({ usage: 5.25 * 1048576 }) } },
    caches: {
      open,
      keys: async () => [...buckets],
      has: async (name) => buckets.has(name),
      delete: async (name) => buckets.delete(name),
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    context.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    });
  }
  return { buckets, open, unregister };
}

test('数据清理：只读统计保留工作区和已有缓存，避免创建空缓存桶', async (context) => {
  const { buckets, open } = mockBrowser(context);
  const beforeBuckets = new Set(buckets);
  try {
    await createFolder('stats/src');
    await putFile('stats/src/main.cpp', 'int main() {}');
    const before = await readWorkspace();
    assert.deepEqual(await inspectCleanupStats(), {
      ideFiles: 1, ideFolders: 2, uiCaches: 2, allCaches: 5, localStorageKeys: 2, usageMB: 5.3,
    });
    assert.equal(open.mock.callCount(), 0);
    assert.deepEqual(buckets, beforeBuckets);
    assert.deepEqual(await readWorkspace(), before);
  } finally {
    await deleteFolder('stats');
  }
});

test('数据清理：界面清理保留运行时、设置和工作区，仅计入注销成功的注册项', async (context) => {
  const deleteDatabase = context.mock.fn();
  const { buckets } = mockBrowser(context, { deleteDatabase });
  buckets.add('ac-assets');
  buckets.add('ac-imgs');
  assert.deepEqual(await clearUiCaches(), { deletedCaches: 4, unregisteredSw: 1 });
  assert.deepEqual([...buckets], ['ac-runtime', 'compiler-runtime-v1', 'other']);
  assert.deepEqual([...localStorage.entries], ['stmt-settings-v1', 'ysc-ide-samples-v1']);
  assert.deepEqual([...sessionStorage.entries], ['other-session']);
  assert.equal(deleteDatabase.mock.callCount(), 0);
});

test('数据清理：全站清理清空所有缓存和存储，数据库去重后逐个尝试并隔离失败', async (context) => {
  const attempts = [];
  const { buckets, unregister } = mockBrowser(context, {
    databases: async () => [{ name: 'ac-ide' }, { name: 'extra' }, { name: 'extra' }, {}],
    deleteDatabase(name) {
      attempts.push(name);
      if (name === 'ac-ide') throw new Error('拒绝访问');
      const request = {};
      const event = { 'ac-problem-zh': 'onblocked', 'ac-compiler-pch-v1': 'onerror' }[name] ?? 'onsuccess';
      queueMicrotask(() => request[event]());
      return request;
    },
  });
  assert.deepEqual(await clearAllSiteData(), { deletedCaches: 5, deletedDbs: 4 });
  assert.deepEqual(attempts.sort(), ['ac-compiler-pch-v1', 'ac-ide', 'ac-problem-zh', 'extra']);
  assert.equal(buckets.size, 0);
  assert.equal(localStorage.length, 0);
  assert.equal(sessionStorage.length, 0);
  assert.equal(unregister.mock.callCount(), 1);
});
