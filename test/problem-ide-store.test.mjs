import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProblemIdeStore } from '../lib/problem-ide-store.mjs';

test('题面 IDE：宽限期内切题由新题接管，旧题释放失效', (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const store = createProblemIdeStore({ releaseDelayMs: 40 });
  const events = [];
  store.subscribe((v) => events.push(v ? v.problem.id : null));

  const t1 = Symbol('p1');
  const t2 = Symbol('p2');

  store.register(t1, { contest: null, problem: { id: 'arc234_c' }, problemData: null });
  // 模拟切题：旧页 unmount 触发 release，随后新页 mount 立即 register
  store.release(t1);
  store.register(t2, { contest: null, problem: { id: 'arc234_d' }, problemData: null });
  store.release(t1);

  context.mock.timers.tick(40);
  assert.deepEqual(events, ['arc234_c', 'arc234_d']);
  assert.equal(store.get()?.problem.id, 'arc234_d');
});

test('题面 IDE：离开题目页后恰在宽限期满时释放', (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const store = createProblemIdeStore({ releaseDelayMs: 30 });
  const events = [];
  store.subscribe((v) => events.push(v ? v.problem.id : null));

  const t1 = Symbol('p1');
  store.register(t1, { contest: null, problem: { id: 'arc234_c' }, problemData: null });
  store.release(t1);

  assert.equal(store.get()?.problem.id, 'arc234_c');
  context.mock.timers.tick(29);
  assert.equal(store.get()?.problem.id, 'arc234_c');
  context.mock.timers.tick(1);
  assert.equal(store.get(), null);
  assert.deepEqual(events, ['arc234_c', null]);
});

test('题面 IDE：重置取消待释放任务，已退订的监听器不会再收到通知', (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const store = createProblemIdeStore({ releaseDelayMs: 30 });
  const token = Symbol('p1');
  const events = [];
  const unsubscribe = store.subscribe((entry) => events.push(entry?.problem.id ?? null));
  store.register(token, { problem: { id: 'a' } });
  store.release(token);
  store.reset();
  assert.equal(store.get(), null);
  unsubscribe();
  store.register(token, { problem: { id: 'b' } });
  context.mock.timers.tick(30);
  assert.equal(store.get().problem.id, 'b');
  assert.deepEqual(events, ['a', null]);
});
