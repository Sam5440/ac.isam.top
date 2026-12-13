import assert from 'node:assert/strict';
import test from 'node:test';
import { CppClient } from '../lib/compiler/cpp-client.js';
import { PyClient } from '../lib/compiler/py-client.js';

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
