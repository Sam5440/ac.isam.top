import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProblemIdeStore } from '../lib/problem-ide-store.mjs';

test('problemIdeStore: 切题时新题目接管注册，全程不触发卸载释放', async () => {
  const store = createProblemIdeStore({ releaseDelayMs: 40 });
  const events = [];
  store.subscribe((v) => events.push(v ? v.problem.id : null));

  const t1 = Symbol('p1');
  const t2 = Symbol('p2');

  store.register(t1, { contest: null, problem: { id: 'arc234_c' }, problemData: null });
  // 模拟切题：旧页 unmount 触发 release，随后新页 mount 立即 register
  store.release(t1);
  store.register(t2, { contest: null, problem: { id: 'arc234_d' }, problemData: null });

  await new Promise((r) => setTimeout(r, 80));
  assert.deepEqual(events, ['arc234_c', 'arc234_d']);
  assert.equal(store.get()?.problem.id, 'arc234_d');
});

test('problemIdeStore: 离开题目页且宽限期满后释放', async () => {
  const store = createProblemIdeStore({ releaseDelayMs: 30 });
  const events = [];
  store.subscribe((v) => events.push(v ? v.problem.id : null));

  const t1 = Symbol('p1');
  store.register(t1, { contest: null, problem: { id: 'arc234_c' }, problemData: null });
  store.release(t1);

  assert.equal(store.get()?.problem.id, 'arc234_c');
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(store.get(), null);
  assert.deepEqual(events, ['arc234_c', null]);
});
