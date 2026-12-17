import assert from 'node:assert/strict';
import test from 'node:test';
import { downloadFile, hasRuntime, recordDownload, removeRuntime, runtimeStats } from '../lib/compiler/runtime-cache.js';

const python = 'https://cdn.example/pyodide.wasm';

function mockBrowser(context) {
  const files = new Map();
  const sw = new Set();
  const storage = new Map();
  const localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  };
  const cache = {
    match: (url) => files.get(url),
    delete: (url) => files.delete(url),
    put: async (url, response) => files.set(url, await response.arrayBuffer()),
  };
  const caches = {
    open: (name) => name === 'compiler-runtime-v1' ? cache : undefined,
    match: (url) => sw.has(url) || files.has(url),
  };
  for (const [key, value] of Object.entries({ window: { localStorage }, caches })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    context.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    });
    Object.defineProperty(globalThis, key, { value, configurable: true });
  }
  const fetch = context.mock.method(globalThis, 'fetch', async () => new Response('wasm'));
  return { files, sw, fetch };
}

test('运行时缓存：同源文件可用 SW 缓存，跨域文件须命中编译器缓存', async (context) => {
  const { files, sw, fetch } = mockBrowser(context);
  const clang = '/compiler/clang.wasm';
  sw.add(clang);
  sw.add(python);
  assert.equal(await hasRuntime([clang, python]), false);
  files.set(python, new ArrayBuffer(4));
  assert.equal(await hasRuntime([clang, python]), true);
  assert.equal(fetch.mock.callCount(), 0);
});

test('运行时缓存：同源探测失败满 60 秒重试，成功后复用结果', async (context) => {
  const { fetch } = mockBrowser(context);
  context.mock.timers.enable({ apis: ['Date'] });
  fetch.mock.mockImplementationOnce(async () => { throw new Error('offline'); });
  const url = '/compiler/linker.wasm';
  assert.equal(await hasRuntime([url]), false);
  context.mock.timers.tick(59_999);
  assert.equal(await hasRuntime([url]), false);
  assert.equal(fetch.mock.callCount(), 1);
  context.mock.timers.tick(1);
  assert.equal(await hasRuntime([url]), true);
  context.mock.timers.tick(60_000);
  assert.equal(await hasRuntime([url]), true);
  const probes = fetch.mock.calls.map(({ arguments: [target, options] }) => [target, options?.method]);
  assert.deepEqual(probes, [[url, 'HEAD'], [url, 'HEAD']]);
});

test('运行时缓存：下载成功记入字节数，HTTP 失败保留已有记录', async (context) => {
  const { files, fetch } = mockBrowser(context);
  assert.equal(await downloadFile(python), 4);
  fetch.mock.mockImplementationOnce(async () => new Response(null, { status: 503 }));
  await assert.rejects(downloadFile('/compiler/missing.wasm'), /HTTP 503/);
  assert.deepEqual([...files.keys()], [python]);
  assert.deepEqual(runtimeStats().files, { [python]: 4 });
});

test('运行时缓存：删除 C++ 文件和汇总时保留 Python 缓存与统计', async (context) => {
  const { files } = mockBrowser(context);
  const cpp = ['/compiler/clang.wasm', '/compiler/sysroot.tar'];
  for (const url of [...cpp, python]) files.set(url, new ArrayBuffer(4));
  recordDownload(cpp, [4, 4], 'cpp');
  recordDownload([python], [4], 'python:3');
  const stats = runtimeStats();
  assert.deepEqual(stats.files, { [cpp[0]]: 4, [cpp[1]]: 4, [python]: 4 });
  assert.equal(stats.cpp.total, 8);
  assert.equal(stats['python:3'].total, 4);
  await removeRuntime(cpp, 'cpp');
  assert.deepEqual([...files.keys()], [python]);
  assert.deepEqual(runtimeStats(), { files: { [python]: 4 }, 'python:3': stats['python:3'] });
});
