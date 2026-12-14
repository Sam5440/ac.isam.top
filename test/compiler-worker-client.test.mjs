import assert from 'node:assert/strict';
import test from 'node:test';
import { artifactKey, CppClient } from '../lib/compiler/cpp-client.js';
import { pauseCompilerPreparation, scheduleCompilerPreparation } from '../lib/compiler/prepare.mjs';
import { PyClient } from '../lib/compiler/py-client.js';
import { versionedWorkerUrl } from '../lib/compiler/worker-client.js';

test('编译 Worker URL 使用页面构建号并保留已有查询参数', () => {
  assert.equal(versionedWorkerUrl('/compiler-js/cpp-worker.js', 'build-123'), '/compiler-js/cpp-worker.js?v=build-123');
  assert.equal(versionedWorkerUrl('/compiler-js/py-worker.js?mode=module', 'build-123'), '/compiler-js/py-worker.js?mode=module&v=build-123');
});

test('缓存键包含源码、工具链、标准和优化等级，动态宏与用户头文件跳过复用', () => {
  const settings = { std: 'c++17', source: '#include <bits/stdc++.h>\nint main(){}' };
  const key = artifactKey('clang22', settings);
  assert.ok(key);
  assert.equal(key, artifactKey('clang22', { ...settings, optimization: 'O0', stdin: 'other' }));
  assert.notEqual(key, artifactKey('clang23', settings));
  for (const changed of [{ std: 'c++26' }, { optimization: 'O2' }, { source: settings.source + ' ' }]) {
    assert.notEqual(key, artifactKey('clang22', { ...settings, ...changed }));
  }
  for (const source of ['__TIME__', '__DATE__', '__FILE__', '__builtin_FILE()', 'std::source_location::current()', '#include "mine.h"', '#include HEADER', '#include <../tmp.h>', '__TI##ME__']) {
    assert.equal(artifactKey('clang22', { ...settings, source }), null);
  }
});

test('预测产物可跨 Worker 运行，过期消息不入缓存，前台抢占后能继续编译', async (context) => {
  const workers = mockWorkers(context);
  const first = new CppClient();
  const second = new CppClient();
  const options = { source: 'int main(){}', optimization: 'O1', std: 'c++17' };
  const ready = { type: 'ready', cacheVersion: 'shared-test' };
  const artifact = new WebAssembly.Module(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0));
  const cancelled = first.prepare({ ...options, predict: true });
  workers[0].emit(ready);
  const run = first.run(options);
  await assert.rejects(cancelled, /抢占/);
  assert.ok(workers[0].stopped);
  workers[0].reply({ type: 'artifact', artifact });
  workers[1].emit(ready);
  assert.equal(workers[1].sent[0].artifact, undefined);
  assert.equal(await first.prepare(options), null);
  workers[1].reply({ ok: true, run: {} });
  await run;
  const preparation = first.prepare({ ...options, predict: true });
  assert.equal(workers[1].sent.at(-1).predict, true);
  workers[1].reply({ type: 'artifact', artifact });
  workers[1].reply({ ok: true, prepared: { cacheHit: false } });
  await preparation;
  const cases = second.runCases({ ...options, stdins: ['1', '2'] });
  workers[2].emit(ready);
  assert.equal(workers[2].sent[0].artifact, artifact);
  workers[2].reply({ ok: true, runCases: {} });
  await cases;
  const interactive = first.run({ ...options, interactive: true });
  assert.equal(workers[1].sent.at(-1).artifact, artifact);
  workers[1].reply({ ok: true, run: {} });
  await interactive;
  first.dispose();
  second.dispose();
});

test('准备任务等到空闲，编辑取消、卡顿暂停、节流网络不预取', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const calls = [];
  const host = Object.assign(new EventTarget(), {
    setTimeout, clearTimeout, requestIdleCallback(callback) { this.callback = callback; return 1; },
    cancelIdleCallback() { this.callback = null; },
  });
  const options = {
    valid: () => true, runtimeReady: async () => true, predict: false,
    snapshot: { code: 'int main(){}', version: 'c++17', optimization: 'O1' },
    getClient: () => ({ prepare: (payload) => calls.push(payload) }),
  };
  const cancel = scheduleCompilerPreparation(options, host);
  context.mock.timers.tick(4000);
  assert.equal(calls.length, 0);
  cancel();
  assert.equal(host.callback, null);
  scheduleCompilerPreparation({ ...options, predict: true }, host);
  context.mock.timers.tick(2200);
  await host.callback();
  assert.equal(calls[0].predict, true);
  assert.equal(calls[0].optimization, 'O1');
  pauseCompilerPreparation(host);
  assert.ok(calls[0].signal.aborted);
  assert.equal(scheduleCompilerPreparation(options, host), undefined);
  context.mock.timers.tick(61000);
  pauseCompilerPreparation(host);
  assert.equal(scheduleCompilerPreparation(options, host), undefined);
  context.mock.timers.tick(61000);
  host.navigator = { connection: { saveData: true } };
  assert.equal(scheduleCompilerPreparation(options, host), undefined);
});

function mockWorkers(context) {
  const original = globalThis.Worker;
  const isolated = globalThis.crossOriginIsolated;
  const workers = [];
  globalThis.crossOriginIsolated = true;
  globalThis.Worker = class {
    constructor(url, options) {
      this.url = url;
      this.options = options;
      this.sent = [];
      this.stopped = false;
      workers.push(this);
    }
    terminate() { this.stopped = true; }
    postMessage(message) { this.sent.push(message); }
    emit(data) { this.onmessage({ data }); }
    reply(data) { this.emit({ id: this.sent.at(-1).id, ...data }); }
  };
  context.mock.timers.enable({ apis: ['setTimeout'] });
  context.after(() => {
    if (original === undefined) delete globalThis.Worker;
    else globalThis.Worker = original;
    if (isolated === undefined) delete globalThis.crossOriginIsolated;
    else globalThis.crossOriginIsolated = isolated;
  });
  return workers;
}

test('C++ 初始化期间新运行打断旧任务，旧握手、日志和崩溃不影响新任务', async (context) => {
  const workers = mockWorkers(context);
  const client = new CppClient();
  const events = [];
  client.onLog = (line) => events.push(line);
  const old = client.check({ source: 'old' });
  const ready = client.ensureWorker();
  const next = client.run({ source: 'new' });
  await assert.rejects(old, /终止/);
  await assert.rejects(ready, /终止/);
  assert.ok(workers[0].stopped);
  workers[0].emit({ type: 'ready' });
  workers[0].emit({ type: 'log', text: 'old' });
  workers[0].onerror({ message: 'late' });
  assert.deepEqual(events, []);
  assert.equal(workers[1].sent.length, 0);
  workers[1].emit({ type: 'ready' });
  assert.equal(workers[1].sent[0].source, 'new');
  workers[1].reply({ ok: true, run: { exitCode: 0 } });
  assert.deepEqual(await next, { exitCode: 0 });
  client.dispose();
});

test('C++ 停止、初始化报错、脚本加载失败和初始化超时均可再次运行', async (context) => {
  const workers = mockWorkers(context);
  const client = new CppClient();
  const cancelled = client.runCases({ source: '' });
  client.stop();
  await assert.rejects(cancelled, /终止/);
  const failed = client.run({ source: '' });
  workers.at(-1).emit({ type: 'init-error', message: '文件缺失' });
  await assert.rejects(failed, /文件缺失/);
  const crashed = client.complete({ source: '' });
  workers.at(-1).onerror({ message: '脚本加载失败' });
  await assert.rejects(crashed, /脚本加载失败/);
  const timeout = client.check({ source: '' });
  context.mock.timers.tick(180000);
  await assert.rejects(timeout, /超时/);
  assert.ok(workers.every((worker) => worker.stopped));
  const retry = client.check({ source: 'fixed' });
  workers.at(-1).emit({ type: 'ready' });
  workers.at(-1).reply({ ok: true, check: { diagnostics: [] } });
  assert.deepEqual(await retry, { diagnostics: [] });
  client.dispose();
});

test('C++ 编译期不占运行预算，多样例切阶段不重置预算，补全不打断运行', async (context) => {
  const workers = mockWorkers(context);
  const client = new CppClient();
  const results = [];
  const task = client.runCases({ source: 'cases', timeoutMs: 1000, onCase: (data) => results.push(data.index) });
  const worker = workers[0];
  worker.emit({ type: 'ready' });
  worker.reply({ type: 'stage', stage: '编译中' });
  context.mock.timers.tick(30000);
  assert.equal(worker.stopped, false);
  assert.deepEqual(await client.complete({ source: 'completion' }), []);
  assert.equal(worker.sent.length, 1);
  worker.reply({ type: 'stage', stage: '运行样例 1/2' });
  context.mock.timers.tick(600);
  worker.reply({ type: 'case', index: 0 });
  worker.reply({ type: 'stage', stage: '运行样例 2/2' });
  context.mock.timers.tick(400);
  await assert.rejects(task, /样例运行超时/);
  assert.equal(worker.stopped, true);
  worker.reply({ type: 'case', index: 1 });
  assert.deepEqual(results, [0]);
});

test('C++ 正常诊断复用 worker，真正重跑时终止旧 worker', async (context) => {
  const workers = mockWorkers(context);
  const client = new CppClient();
  const compile = client.run({ source: 'bad' });
  const first = workers[0];
  first.emit({ type: 'ready' });
  first.reply({ ok: false, error: { kind: 'compile', message: 'bad', diagnostics: [{ line: 1 }] } });
  await assert.rejects(compile, (error) => error.error.diagnostics[0].line === 1);
  const old = client.run({ source: 'loop' });
  assert.equal(first.sent.length, 2);
  first.reply({ type: 'stage', stage: '运行中' });
  const next = client.runCases({ source: 'next' });
  await assert.rejects(old, /终止/);
  assert.ok(first.stopped);
  workers[1].emit({ type: 'ready' });
  workers[1].reply({ ok: true, runCases: { results: [] } });
  assert.deepEqual(await next, { results: [] });
  client.dispose();
});

test('后台语法检查让位给前台运行', async (context) => {
  const workers = mockWorkers(context);
  const client = new CppClient();
  const check = client.check({ source: 'background', lane: 'background' });
  workers[0].emit({ type: 'ready' });
  assert.equal(workers[0].sent[0].type, 'check');
  const run = client.run({ source: 'foreground' });
  await assert.rejects(check, /抢占/);
  assert.equal(workers[0].stopped, true);
  workers[1].emit({ type: 'ready' });
  assert.equal(workers[1].sent[0].type, 'run');
  workers[1].reply({ ok: true, run: { exitCode: 0 } });
  assert.deepEqual(await run, { exitCode: 0 });
  client.dispose();
});

test('预先取消的编译与低优先级检查不会终止前台运行', async (context) => {
  const workers = mockWorkers(context);
  const client = new PyClient();
  const running = client.run({ code: 'current' });
  await assert.rejects(client.run({ code: 'cancelled', signal: AbortSignal.abort() }), { name: 'AbortError' });
  await assert.rejects(client.lint({ code: 'background', lane: 'background' }), /高优先级/);
  assert.equal(workers.length, 1);
  assert.equal(workers[0].stopped, false);
  workers[0].reply({ ok: true, run: { success: true } });
  assert.deepEqual(await running, { success: true });
  client.dispose();
});

test('停止或卸载会取消等待旧任务清理的重跑请求', async (context) => {
  const workers = mockWorkers(context);
  for (const action of ['stop', 'dispose']) {
    const client = new CppClient();
    const cleanup = Promise.withResolvers();
    const previous = client.run({ source: 'loop', cleanup: () => cleanup.promise });
    const pending = client.run({ source: 'next' });
    const count = workers.length;
    client[action]();
    cleanup.resolve();
    await Promise.all([assert.rejects(previous, /替代/), assert.rejects(pending, /终止/)]);
    assert.equal(workers.length, count);
    assert.equal(client.worker, null);
  }
});

test('样例客户端停止不会中断另一个客户端的交互运行', async (context) => {
  const workers = mockWorkers(context);
  const samples = new CppClient();
  const terminal = new CppClient();
  const output = [];
  const cases = samples.runCases({ source: 'cases' });
  const running = terminal.run({ source: 'terminal', interactive: true, onOutput: (kind, text) => output.push([kind, text]) });
  for (const worker of workers) worker.emit({ type: 'ready' });
  samples.stop();
  await assert.rejects(cases, /终止/);
  assert.equal(workers[1].stopped, false);
  workers[0].reply({ type: 'out', text: 'stale' });
  workers[1].reply({ type: 'out', text: 'ok' });
  workers[1].reply({ ok: true, run: { exitCode: 0 } });
  assert.deepEqual(await running, { exitCode: 0 });
  assert.deepEqual(output, [['out', 'ok']]);
  terminal.dispose();
});

test('同一 Worker 旧回调与崩溃不影响等待清理的新任务', async (context) => {
  const workers = mockWorkers(context);
  const client = new CppClient();
  const cleanup = Promise.withResolvers();
  const started = Promise.withResolvers();
  const previous = client.run({ source: 'old', cleanup: () => { started.resolve(); return cleanup.promise; } });
  workers[0].emit({ type: 'ready' });
  workers[0].reply({ ok: true, run: { exitCode: 0 } });
  await started.promise;
  const stages = [];
  const next = client.run({ source: 'next', onStage: (stage) => stages.push(stage) });
  workers[0].onerror({ message: 'late' });
  cleanup.resolve();
  await previous;
  workers[1].emit({ type: 'ready' });
  workers[0].reply({ type: 'stage', stage: 'old' });
  workers[1].reply({ type: 'stage', stage: 'next' });
  workers[1].reply({ ok: true, run: { exitCode: 0 } });
  assert.deepEqual(await next, { exitCode: 0 });
  assert.deepEqual(stages, ['next']);
  client.dispose();
});

test('交互等待时暂停预算，旧输入回调不影响新请求', async (context) => {
  const workers = mockWorkers(context);
  const client = new CppClient();
  let feed;
  const task = client.run({ source: 'cin', interactive: true, timeoutMs: 1000, onNeedInput: (callback) => { feed = callback; } });
  const worker = workers[0];
  worker.emit({ type: 'ready' });
  worker.reply({ type: 'stage', stage: '运行中' });
  worker.reply({ type: 'need-input' });
  context.mock.timers.tick(200000);
  assert.equal(worker.stopped, false);
  feed('42\n');
  feed('');
  assert.equal(new Int32Array(worker.sent[0].sab)[1], 3);
  context.mock.timers.tick(1000);
  await assert.rejects(task, /运行超时/);
});

test('Python 冷启动不占运行预算，SIGINT 后重启不受旧超时及迟到消息影响', async (context) => {
  const workers = mockWorkers(context);
  const client = new PyClient();
  const previous = client.run({ code: 'slow', timeoutMs: 1000 });
  const worker = workers[0];
  assert.equal(worker.options.type, 'module');
  context.mock.timers.tick(10000);
  assert.equal(worker.stopped, false);
  const interruptSab = new SharedArrayBuffer(4);
  worker.emit({ type: 'ready', interruptSab });
  context.mock.timers.tick(1000);
  assert.equal(new Int32Array(interruptSab)[0], 2);
  const events = [];
  const task = client.run({ code: 'new', onStage: (stage) => events.push(stage) });
  await assert.rejects(previous, /终止/);
  assert.equal(client.interrupt(), false);
  worker.emit({ type: 'stage', stage: 'old' });
  worker.emit({ type: 'ready', interruptSab });
  worker.onerror({ message: 'old' });
  assert.equal(client.interrupt(), false);
  context.mock.timers.tick(2000);
  assert.equal(workers[1].stopped, false);
  workers[1].emit({ type: 'ready' });
  workers[1].reply({ ok: true, run: { success: true } });
  assert.deepEqual(await task, { success: true });
  assert.deepEqual(events, []);
  client.dispose();
});

test('Python 对已加载解释器正常计时，捕获中断仍按超时上报', async (context) => {
  const workers = mockWorkers(context);
  const client = new PyClient();
  const lint = client.lint({ code: 'print(1)' });
  const worker = workers[0];
  worker.emit({ type: 'ready', interruptSab: new SharedArrayBuffer(4) });
  worker.reply({ ok: true, lint: { diagnostics: [] } });
  await lint;
  const run = client.run({ code: 'loop', timeoutMs: 1000 });
  context.mock.timers.tick(1000);
  worker.reply({ ok: true, run: { success: true } });
  await assert.rejects(run, /超时/);
  assert.equal(worker.stopped, true);
  const stuck = client.run({ code: 'stuck', timeoutMs: 1000 });
  workers[1].emit({ type: 'ready', interruptSab: new SharedArrayBuffer(4) });
  context.mock.timers.tick(1000);
  context.mock.timers.tick(2000);
  await assert.rejects(stuck, /超时/);
  assert.equal(workers[1].stopped, true);
});
