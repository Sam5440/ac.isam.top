import assert from 'node:assert/strict';
import test from 'node:test';
import { runAgentSandbox, runAgentSandboxBatch, stopAgentSandbox } from '../lib/ai-agent-runner.js';

function fixture(context) {
  const original = globalThis.Worker;
  const workers = [];
  globalThis.Worker = class {
    constructor(url) {
      this.url = url;
      this.sent = [];
      workers.push(this);
    }
    postMessage(request) { this.sent.push(request); }
    terminate() { this.stopped = true; }
    reply(payload) { this.onmessage({ data: { id: this.sent.at(-1)?.id, ...payload } }); }
  };
  context.mock.timers.enable({ apis: ['setTimeout'] });
  context.after(() => {
    if (original === undefined) delete globalThis.Worker;
    else globalThis.Worker = original;
  });
  return workers;
}

const cpp = { language: 'cpp', source: 'int main() {}' };
const python = { language: 'python', source: 'print(input())', inputs: [{ stdin: '1', expected: '1' }, { stdin: '2' }] };

test('Agent：停止一道题后不再启动下一例或下一段，手动试跑不受影响', async (context) => {
  const workers = fixture(context);
  const manual = Symbol('manual');
  const batch = runAgentSandboxBatch([python, cpp], { scope: 'atcoder:a' });
  const isolated = runAgentSandbox(cpp, { scope: manual, samples: [{ input: 'x', output: 'y' }] });
  stopAgentSandbox('atcoder:a');
  await assert.rejects(batch, { name: 'AbortError' });
  assert.equal(workers.length, 2);
  assert.equal(workers[0].stopped, true);
  assert.equal(workers[0].sent.length, 1);
  assert.ok(!workers[1].stopped);
  workers[1].reply({ type: 'ready' });
  assert.deepEqual(workers[1].sent[0].stdins, ['x']);
  workers[1].reply({ ok: true, runCases: { results: [{ stdout: 'y', exitCode: 0 }] } });
  assert.equal((await isolated).results[0].verdict, 'AC');
  assert.equal(workers[1].stopped, true);
});

test('Agent：同一个作用域重跑时终止旧任务，Python 自定义用例逐组运行', async (context) => {
  const workers = fixture(context);
  const obsolete = runAgentSandbox(cpp);
  const pending = runAgentSandbox(python, { samples: [{ input: 'sample' }] });
  await assert.rejects(obsolete, { name: 'AbortError' });
  workers[0].reply({ type: 'ready' });
  assert.equal(workers[0].sent.length, 0);
  const worker = workers[1];
  assert.equal(worker.sent[0].stdin, '1');
  worker.reply({ type: 'ready' });
  worker.reply({ type: 'out', text: '1\n' });
  worker.reply({ ok: true, run: { success: true } });
  await new Promise(setImmediate);
  assert.equal(worker.sent[1].stdin, '2');
  worker.reply({ type: 'out', text: '2\n' });
  worker.reply({ type: 'err', text: 'debug' });
  worker.reply({ ok: true, run: { success: true } });
  const { results } = await pending;
  assert.deepEqual(results.map((item) => item.verdict), ['AC', 'OUT']);
  assert.equal(results[1].actual, '2\n');
  assert.equal(results[1].stderr, 'debug');
  assert.equal(worker.stopped, true);
});

test('Agent：C++ 死循环按单例预算终止，保留之前已完成的样例', async (context) => {
  const workers = fixture(context);
  const pending = runAgentSandbox({ ...cpp, timeoutMs: 1000 }, {
    samples: [{ input: '1', output: '1' }, { input: '2' }, { input: '3' }],
  });
  const worker = workers[0];
  worker.reply({ type: 'ready' });
  worker.reply({ type: 'stage', stage: '运行样例 1/3' });
  worker.reply({ type: 'case', result: { stdout: '1', exitCode: 0 } });
  worker.reply({ type: 'stage', stage: '运行样例 2/3' });
  context.mock.timers.tick(1001);
  const { results } = await pending;
  assert.deepEqual(results.map((item) => item.verdict), ['AC', 'TE']);
  assert.match(results[1].note, /后续 1 组未运行/);
  assert.equal(worker.stopped, true);
});

test('Agent：编译错误给出行列和诊断，下次可正常启动', async (context) => {
  const workers = fixture(context);
  const pending = runAgentSandbox(cpp);
  workers[0].reply({ type: 'ready' });
  workers[0].reply({ ok: false, error: { diagnostics: [{ line: 3, col: 5, message: 'syntax error' }] } });
  assert.equal((await pending).compileError, '3:5 syntax error');
  const next = runAgentSandbox(cpp);
  workers[1].reply({ type: 'ready' });
  workers[1].reply({ ok: true, runCases: { results: [{ stdout: '', exitCode: 1 }] } });
  assert.equal((await next).results[0].verdict, 'RE');
});
