import test from 'node:test';
import assert from 'node:assert/strict';
import { createTaskQueue } from '../lib/task-queue.mjs';
import { pLimit } from '../scripts/lib/util.mjs';

test('pLimit 复用任务队列，非法并发数立即报错', () => {
  assert.equal(pLimit, createTaskQueue);
  for (const value of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '2', undefined]) {
    assert.throws(() => pLimit(value), RangeError);
  }
});

test('空出一个名额就按 FIFO 启动下一项，独立队列互不阻塞', async () => {
  const limit = pLimit(2);
  const gates = Array.from({ length: 4 }, () => Promise.withResolvers());
  const started = [];
  const jobs = gates.map((gate, index) => limit(() => {
    started.push(index);
    return gate.promise;
  }));
  assert.equal(await pLimit(1)(() => 42), 42);
  assert.deepEqual(started, [0, 1]);
  gates[1].resolve('second');
  await jobs[1];
  assert.deepEqual(started, [0, 1, 2]);
  gates[2].resolve('third');
  await jobs[2];
  assert.deepEqual(started, [0, 1, 2, 3]);
  gates[0].resolve('first');
  gates[3].resolve('fourth');
  assert.deepEqual(await Promise.all(jobs), ['first', 'second', 'third', 'fourth']);
});

test('同步值、同步异常和异步拒绝均释放名额，队列清空后可再次使用', async () => {
  const limit = createTaskQueue(1);
  const thrown = new Error('sync');
  const rejected = new Error('async');
  const results = await Promise.allSettled([
    limit(() => 1),
    limit(() => { throw thrown; }),
    limit(() => Promise.reject(rejected)),
    limit(async () => 4),
  ]);
  assert.deepEqual(results, [
    { status: 'fulfilled', value: 1 },
    { status: 'rejected', reason: thrown },
    { status: 'rejected', reason: rejected },
    { status: 'fulfilled', value: 4 },
  ]);
  await assert.rejects(limit(null), TypeError);
  assert.equal(await limit(() => 5), 5);
});

test('大量同步失败不会递归耗尽调用栈或阻塞末尾任务', async () => {
  const limit = createTaskQueue(1);
  const gate = Promise.withResolvers();
  const first = limit(() => gate.promise);
  const failure = new Error('failed');
  const jobs = Array.from({ length: 12000 }, () => limit(() => { throw failure; }));
  const last = limit(() => 'done');
  gate.resolve();
  const results = await Promise.allSettled(jobs);
  assert.ok(results.every((result) => result.reason === failure));
  assert.deepEqual(await Promise.all([first, last]), [undefined, 'done']);
});
