import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../public/compiler-js/bridge.js', import.meta.url), 'utf8');
const document = { input: 'editor.cc', contents: '#include <bits/stdc++.h>\nint main(){}', std: 'c++20' };

function storage() {
  const records = new Map();
  const store = {
    get(key) { return { result: structuredClone(records.get(key)) }; },
    put(record, key) { records.set(key, structuredClone(record)); },
    delete(key) { records.delete(key); },
    index() {
      return { getAllKeys() {
        const keys = { result: [...records.keys()] };
        queueMicrotask(() => keys.onsuccess());
        return keys;
      } };
    },
  };
  const indexedDB = {
    open() {
      const request = { result: {
        transaction() {
          const transaction = { objectStore: () => store };
          setImmediate(() => transaction.oncomplete?.());
          return transaction;
        },
        close() {},
      } };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  };
  return { records, store, indexedDB };
}

function worker(indexedDB, version = 'tool-a') {
  const self = {};
  runInNewContext(source, { self, indexedDB, crypto: webcrypto, Uint8Array, setTimeout, clearTimeout, TextEncoder });
  const { createClangApi, syntaxCheck, codeComplete } = self.CPBridge;
  const calls = [];
  const files = new Map();
  class MemFS {
    addFile(path, bytes) { files.set(path, bytes); }
    getFileContents(path) { return files.get(path); }
  }
  class APIClass {
    constructor(options) {
      this.memfs = new MemFS();
      this.clangCommonArgs = [];
      this.hostErr = options.hostErr;
    }
    getModule() { return {}; }
    async run(module, ...args) {
      calls.push(args);
      if (args.includes('-emit-pch')) {
        if (this.failBuild) throw new Error('failed to build precompiled header');
        this.memfs.addFile(args[args.indexOf('-o') + 1], Uint8Array.of(67, 80, 67, 72, 25));
      } else if (this.incompatible) {
        this.incompatible = false;
        this.hostErr('fatal error: precompiled header was built with a different compiler\n');
        throw Object.assign(new Error('clang exit'), { code: 1 });
      }
    }
  }
  const bundle = createClangApi({ APIClass, MemFS, hostWrite() {} });
  bundle.cacheVersion = version;
  return {
    calls, files, bundle,
    check: (optimization) => syntaxCheck(bundle, { ...document, optimization }),
    complete: (optimization) => codeComplete(bundle, { ...document, optimization, line: 2, col: 1 }),
  };
}

test('PCH 按工具链、标准、选项隔离，磁盘保留三份，一个 Worker 只挂载一个槽', async () => {
  const { indexedDB, records } = storage();
  const { bundle, calls, files, check, complete } = worker(indexedDB);
  const first = bundle.ensurePch('c++20');
  assert.equal(first, bundle.ensurePch('c++20', 'O0'));
  assert.equal((await first).restored, false);
  await check();
  await complete('O0');
  assert.equal(calls.filter((args) => args.includes('-emit-pch')).length, 1);
  assert.ok(calls.every((args) => args.includes('-O0')));
  await check('O2');
  assert.ok(calls.slice(-2).every((args) => args.includes('-O2')));
  assert.equal((await bundle.ensurePch('c++17', 'O1')).restored, false);
  assert.equal((await bundle.ensurePch('c++20', 'O0')).restored, true);
  assert.equal(files.size, 1);
  const changed = worker(indexedDB, 'tool-b');
  assert.equal((await changed.bundle.ensurePch('c++20', 'O0')).restored, false);
  assert.equal(records.size, 3);
  const fresh = worker(indexedDB);
  assert.equal((await fresh.bundle.ensurePch('c++20', 'O2')).restored, true);
  assert.equal(fresh.calls.length, 0);
});

test('持久头损坏或 Clang 拒绝加载时重建，并只发布重试后的诊断', async () => {
  const { indexedDB, records } = storage();
  await worker(indexedDB).check();
  records.values().next().value.bytes[4] ^= 1;
  const recovered = worker(indexedDB);
  assert.equal((await recovered.bundle.ensurePch('c++20')).restored, false);
  const next = worker(indexedDB);
  assert.equal((await next.bundle.ensurePch('c++20')).restored, true);
  next.bundle.api.incompatible = true;
  assert.equal((await next.check()).diagnostics.length, 0);
  assert.equal(next.calls.filter((args) => args.includes('-emit-pch')).length, 1);
});

test('禁用存储、写入配额不足和预编译失败均不影响普通检查', async () => {
  const { indexedDB, store } = storage();
  store.put = () => { throw new DOMException('quota exceeded', 'QuotaExceededError'); };
  for (const database of [undefined, { open() { throw new Error('disabled'); } }, indexedDB]) {
    const { check, calls } = worker(database);
    assert.equal((await check('unknown')).diagnostics.length, 0);
    assert.ok(calls.at(-1).includes('-include-pch'));
    assert.ok(calls.at(-1).includes('-O0'));
  }
  const { bundle, check, calls } = worker(indexedDB);
  bundle.api.failBuild = true;
  await check();
  await check();
  assert.equal(calls.filter((args) => args.includes('-emit-pch')).length, 1);
  assert.equal(calls.some((args) => args.includes('-include-pch')), false);
});
