import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { createPyright, PYRIGHT_WORKER_URL } from '../lib/compiler/pyright-engine.mjs';

function mockWorkers(context) {
  const workers = [];
  const original = globalThis.Worker;
  context.after(() => {
    if (original) globalThis.Worker = original;
    else delete globalThis.Worker;
  });
  globalThis.Worker = class extends EventTarget {
    messages = [];
    stopped = false;
    constructor(url) {
      super();
      assert.equal(url, PYRIGHT_WORKER_URL);
      workers.push(this);
    }
    postMessage(message, transfer) {
      this.messages.push(message);
      if (message.method === 'initialize') {
        queueMicrotask(() => this.receive({ jsonrpc: '2.0', id: message.id, result: {} }));
      }
      if (message.mode === 'background') assert.deepEqual(transfer, [message.port]);
    }
    receive(data) { this.dispatchEvent(new MessageEvent('message', { data })); }
    terminate() { this.stopped = true; }
  };
  return workers;
}

test('Pyright 自托管资源和依赖版本一致，项目版本映射到 CPython 版本', async (context) => {
  const manifest = createRequire(import.meta.url)('browser-basedpyright/package.json');
  assert.equal(PYRIGHT_WORKER_URL, `/language-services/pyright-${manifest.version}/pyright.worker.js`);
  const workers = mockWorkers(context);
  for (const [version, expected] of [['0.26.4', '3.12'], ['0.27.7', '3.12'], ['0.29.3', '3.13'], ['314.0.7', '3.14']]) {
    const engine = await createPyright({ version });
    const [boot, init, ready] = workers.at(-1).messages;
    assert.deepEqual(boot, { type: 'browser/boot', mode: 'foreground' });
    assert.equal(init.method, 'initialize');
    const files = init.params.initializationOptions.files;
    const config = JSON.parse(files['/workspace/pyrightconfig.json']);
    assert.equal(config.pythonVersion, expected);
    assert.equal(config.typeCheckingMode, 'standard');
    assert.equal(ready.method, 'initialized');
    engine.dispose();
  }
});

test('Pyright 跨题复用文档，只接收当前文件当前版本的诊断，含清空结果', async (context) => {
  const workers = mockWorkers(context);
  const reports = [];
  const engine = await createPyright({ onDiagnostics: (...args) => reports.push(args) });
  const [worker] = workers;
  engine.update({ code: 'print(missing)', revision: 1 });
  const open = worker.messages.at(-1);
  assert.equal(open.method, 'textDocument/didOpen');
  const { uri } = open.params.textDocument;
  engine.update({ code: 'print(42)', revision: 4 });
  engine.update({ code: 'print(stale)', revision: 2 });
  const change = worker.messages.at(-1);
  assert.equal(change.method, 'textDocument/didChange');
  assert.deepEqual(change.params, { textDocument: { uri, version: 4 }, contentChanges: [{ text: 'print(42)' }] });
  const publish = (version, file = uri) => worker.receive({
    jsonrpc: '2.0', method: 'textDocument/publishDiagnostics',
    params: { uri: file, version, diagnostics: [] },
  });
  publish(1);
  publish(4, 'file:///workspace/other.py');
  publish(undefined);
  publish(4);
  engine.dispose();
  publish(4);
  assert.deepEqual(reports, [[4, []]]);
});

test('Pyright 转发零基 LSP 光标和原始结果，取消后一起释放分析进程', async (context) => {
  const workers = mockWorkers(context);
  const controller = new AbortController();
  const engine = await createPyright({ signal: controller.signal });
  const [worker] = workers;
  const initialData = { serviceId: '1' };
  worker.receive({ type: 'browser/newWorker', initialData, port: {} });
  assert.deepEqual(workers[1].messages[0], { type: 'browser/boot', mode: 'background', initialData, port: {} });
  engine.update({ code: 'import math\nmath.', revision: 1 });
  const { uri } = worker.messages.at(-1).params.textDocument;
  const position = { line: 1, character: 5 };
  for (const method of ['textDocument/completion', 'textDocument/signatureHelp', 'textDocument/hover']) {
    const pending = engine.request(method, position);
    const sent = worker.messages.at(-1);
    assert.equal(sent.method, method);
    assert.deepEqual(sent.params, { textDocument: { uri }, position });
    const result = { value: 'sqrt' };
    worker.receive({ jsonrpc: '2.0', id: sent.id, result });
    assert.equal(await pending, result);
  }
  const pending = engine.request('textDocument/hover', position);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.ok(workers.every((entry) => entry.stopped));
});

test('Pyright 初始化被打断或后台进程出错时回收全部 Worker', async (context) => {
  const workers = mockWorkers(context);
  const controller = new AbortController();
  const pending = createPyright({ signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.ok(workers[0].stopped);
  const failures = [];
  await createPyright({ onError: (error) => failures.push(error.message) });
  workers[1].receive({ type: 'browser/newWorker', initialData: {}, port: {} });
  workers[2].onerror({ message: 'analysis failed' });
  assert.deepEqual(failures, ['analysis failed']);
  assert.ok(workers.every((entry) => entry.stopped));
});
