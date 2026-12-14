import assert from 'node:assert/strict';
import test from 'node:test';
import { createClangd, CLANGD_WORKER_URL } from '../lib/compiler/clangd-engine.mjs';
import { createLspRpc } from '../lib/compiler/lsp-rpc.mjs';

class FakeWorker extends EventTarget {
  messages = [];
  stops = 0;
  postMessage(message) {
    this.messages.push(message);
    if (message.method === 'initialize') queueMicrotask(() => this.receive({ id: message.id, result: {} }));
  }
  receive(message) {
    this.dispatchEvent(new MessageEvent('message', { data: { jsonrpc: '2.0', ...message } }));
  }
  terminate() { this.stops++; }
}

function mockBrowser(context) {
  const original = { Worker: globalThis.Worker, WebAssembly: globalThis.WebAssembly };
  context.after(() => Object.assign(globalThis, original));
  const workers = [];
  globalThis.WebAssembly = Object.assign(Object.create(original.WebAssembly), { Suspending() {}, promising() {} });
  globalThis.Worker = class extends FakeWorker {
    constructor(url, options) {
      super();
      assert.equal(url, CLANGD_WORKER_URL);
      assert.equal(options.type, 'module');
      workers.push(this);
    }
  };
  return workers;
}

test('clangd 采用本地 WASI、所选标准和 UTF-16，每个实例独立收取诊断', async (context) => {
  const workers = mockBrowser(context);
  const reports = [];
  const first = await createClangd({ version: 'c++26', optimization: 'O2', onDiagnostics: (...args) => reports.push(args) });
  const second = await createClangd({ version: 'bad', onDiagnostics: () => assert.fail('跨实例串题') });
  const [init, ready, settings] = workers[0].messages;
  assert.deepEqual(init.params.capabilities.general.positionEncodings, ['utf-16']);
  assert.equal(ready.method, 'initialized');
  const command = (message) => message.params.settings.compilationDatabaseChanges['/workspace/main.cpp'].compilationCommand;
  assert.ok(command(settings).includes('-std=c++26'));
  assert.ok(command(settings).includes('-O2'));
  assert.ok(command(workers[1].messages[2]).includes('-O0'));
  assert.ok(command(settings).includes('--target=wasm32-wasip1'));
  assert.ok(command(settings).includes('/include/wasm32-wasip1/noeh/c++/v1'));
  assert.ok(command(workers[1].messages[2]).includes('-std=c++20'));
  first.update({ code: 'int a;', revision: 1 });
  second.update({ code: 'int b;', revision: 1 });
  const open = workers[0].messages.at(-1);
  assert.equal(open.method, 'textDocument/didOpen');
  const { uri } = open.params.textDocument;
  const publish = (version, file = uri) => workers[0].receive({
    method: 'textDocument/publishDiagnostics', params: { version, uri: file, diagnostics: [] },
  });
  first.update({ code: 'int c;', revision: 3 });
  first.update({ code: 'int old;', revision: 2 });
  first.update({ code: 'int c;', revision: 4 });
  assert.equal(workers[0].messages.length, 5);
  assert.equal(workers[0].messages.at(-1).method, 'textDocument/didChange');
  publish(1);
  publish(3, 'file:///workspace/unrelated.cpp');
  publish(3);
  first.update({ code: 'int c;', revision: 5 });
  first.dispose();
  publish(3);
  assert.deepEqual(reports, [[4, []], [5, []]]);
  assert.equal(workers[0].stops, 1);
  assert.equal(workers[1].stops, 0);
  second.dispose();
});

test('clangd 请求按 ID 匹配乱序响应，单次取消不影响其它请求', async (context) => {
  const workers = mockBrowser(context);
  const engine = await createClangd({});
  const [worker] = workers;
  engine.update({ code: 'int main(){ /*中文🐱*/ ', revision: 1 });
  const position = { line: 0, character: 21 };
  const cancel = new AbortController();
  const completion = engine.request('textDocument/completion', position, cancel.signal);
  const hover = engine.request('textDocument/hover', position);
  const signatures = engine.request('textDocument/signatureHelp', position);
  const [first, second, third] = worker.messages.slice(-3);
  assert.deepEqual(first.params.position, position);
  cancel.abort();
  await assert.rejects(completion, { name: 'AbortError' });
  assert.equal(worker.messages.at(-1).method, '$/cancelRequest');
  assert.equal(worker.messages.at(-1).params.id, first.id);
  worker.receive({ id: first.id, result: ['stale'] });
  worker.receive({ id: third.id, result: { signatures: [] } });
  worker.receive({ id: second.id, result: { contents: 'int' } });
  assert.deepEqual(await hover, { contents: 'int' });
  assert.deepEqual(await signatures, { signatures: [] });
  engine.dispose();
});

test('不支持 JSPI 不启动 Worker，初始化取消和引擎错误回收 Worker', async (context) => {
  const workers = mockBrowser(context);
  const controller = new AbortController();
  const opening = createClangd({ signal: controller.signal });
  controller.abort();
  await assert.rejects(opening, { name: 'AbortError' });
  const failures = [];
  const engine = await createClangd({ onError: (error) => failures.push(error.message) });
  const pending = engine.request('textDocument/hover', { line: 0, character: 0 });
  workers[1].receive({ method: 'clangd/failure', params: { message: 'sysroot 加载失败' } });
  await assert.rejects(pending, /sysroot/);
  engine.dispose();
  assert.deepEqual(failures, ['sysroot 加载失败']);
  globalThis.WebAssembly.Suspending = undefined;
  await assert.rejects(createClangd({}), /JSPI/);
  assert.deepEqual(workers.map((worker) => worker.stops), [1, 1]);
});

test('语言服务超时回收 Worker，拒绝全部在途请求且仅报告一次', async () => {
  const worker = new FakeWorker();
  const failures = [];
  const rpc = createLspRpc(worker, { onError: (error) => failures.push(error.name) });
  await Promise.all([
    assert.rejects(rpc.request('textDocument/hover', {}, null, 5), { name: 'TimeoutError' }),
    assert.rejects(rpc.request('textDocument/completion', {}), { name: 'TimeoutError' }),
  ]);
  rpc.dispose();
  assert.equal(worker.stops, 1);
  assert.deepEqual(failures, ['TimeoutError']);
});
