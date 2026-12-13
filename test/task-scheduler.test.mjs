import assert from 'node:assert/strict';
import test from 'node:test';
import { TaskScheduler } from '../lib/task-scheduler.mjs';

test('更高优先级前台任务抢占后台任务并隔离 channel', async () => {
  const scheduler = new TaskScheduler();
  let backgroundSignal;
  const background = scheduler.schedule({ channel: 'compiler', lane: 'background' }, ({ signal }) => {
    backgroundSignal = signal;
    return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  });
  const unrelated = scheduler.schedule({ channel: 'terminal' }, async () => 'terminal');
  const foreground = scheduler.schedule({ channel: 'compiler', lane: 'foreground' }, async ({ requestId }) => requestId);

  await assert.rejects(background, /抢占/);
  assert.equal(backgroundSignal.aborted, true);
  assert.match(await foreground, /^task-/);
  assert.equal(await unrelated, 'terminal');
  assert.equal(scheduler.size, 0);
});

test('同优先级的跨 lane 请求不会同时占用同一通道', async () => {
  const scheduler = new TaskScheduler();
  let finish;
  const foreground = scheduler.schedule({ channel: 'compiler', lane: 'foreground', priority: 10 }, () => new Promise((resolve) => { finish = resolve; }));
  await assert.rejects(
    scheduler.schedule({ channel: 'compiler', lane: 'background', priority: 10 }, async () => 'background'),
    /同优先级任务占用/,
  );
  finish('foreground');
  assert.equal(await foreground, 'foreground');
  assert.equal(scheduler.size, 0);
});

test('抢占后的 lane 等待旧执行器清理后再启动', async () => {
  const scheduler = new TaskScheduler();
  const events = [];
  const background = scheduler.schedule({ channel: 'compiler', lane: 'background' }, ({ signal }) => new Promise((resolve, reject) => {
    events.push('background-start');
    signal.addEventListener('abort', () => {
      events.push('background-abort');
      reject(signal.reason);
    }, { once: true });
  }));
  const foreground = scheduler.schedule({ channel: 'compiler', lane: 'foreground' }, async () => {
    events.push('foreground-start');
    return 'foreground';
  });
  await assert.rejects(background, /抢占/);
  assert.equal(await foreground, 'foreground');
  assert.deepEqual(events, ['background-start', 'background-abort', 'foreground-start']);
});

test('同一 lane 的最新请求取消旧请求并执行清理', async () => {
  const scheduler = new TaskScheduler();
  let cleaned = 0;
  const previous = scheduler.schedule({ channel: 'compiler', lane: 'background', cleanup: () => cleaned++ }, ({ signal }) =>
    new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })),
  );
  const current = scheduler.schedule({ channel: 'compiler', lane: 'background' }, async () => 'current');

  await assert.rejects(previous, /替代/);
  assert.equal(await current, 'current');
  assert.equal(cleaned, 1);
});

test('超时可取消不响应 AbortSignal 的任务', async () => {
  const scheduler = new TaskScheduler();
  const result = scheduler.schedule({ timeoutMs: 20 }, () => new Promise(() => {}));
  await assert.rejects(result, (error) => error.name === 'TimeoutError' && error.error.kind === 'timeout');
  assert.equal(scheduler.size, 0);
});

test('任务按显式策略有限重试并保留 requestId', async () => {
  const scheduler = new TaskScheduler();
  let attempts = 0;
  const requestIds = new Set();
  const states = [];
  const result = await scheduler.schedule({
    retries: 2,
    retryOn: () => true,
    onState: (state, detail) => states.push([state, detail.attempt]),
  }, ({ requestId, attempt }) => {
    attempts++;
    requestIds.add(requestId);
    if (attempt < 2) throw new Error('temporary');
    return 'done';
  });
  assert.equal(result, 'done');
  assert.equal(attempts, 3);
  assert.equal(requestIds.size, 1);
  assert.deepEqual(states, [['running', 0], ['retrying', 1], ['retrying', 2], ['succeeded', 2]]);
});

test('外部取消及时结束任务并清除任务记录', async () => {
  const scheduler = new TaskScheduler();
  const controller = new AbortController();
  const states = [];
  const result = scheduler.schedule({ signal: controller.signal, onState: (state) => states.push(state) }, () => new Promise(() => {}));
  controller.abort(new Error('caller cancelled'));
  await assert.rejects(result, /caller cancelled/);
  assert.equal(scheduler.size, 0);
  assert.deepEqual(states, ['running', 'cancelled']);
});

test('提交前已取消的高优先级请求不抢占在途任务', async () => {
  const scheduler = new TaskScheduler();
  const existing = Promise.withResolvers();
  let existingSignal;
  const current = scheduler.schedule({ lane: 'background' }, ({ signal }) => {
    existingSignal = signal;
    return existing.promise;
  });
  const cancelled = scheduler.schedule({ signal: AbortSignal.abort() }, () => assert.fail('不得执行'));
  await assert.rejects(cancelled, { name: 'AbortError' });
  assert.equal(existingSignal.aborted, false);
  existing.resolve('done');
  assert.equal(await current, 'done');
});

test('连续替换时等待异步清理，被取消的中间任务不会执行', async () => {
  const scheduler = new TaskScheduler();
  const cleaned = Promise.withResolvers();
  const started = [];
  const previous = scheduler.schedule({ cleanup: () => cleaned.promise }, () => new Promise(() => {}));
  const pending = scheduler.schedule({}, () => started.push('pending'));
  const latest = scheduler.schedule({}, () => started.push('latest'));
  const interrupted = Promise.all([assert.rejects(previous, /替代/), assert.rejects(pending, /替代/)]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(started, []);
  assert.equal(scheduler.size, 1);
  cleaned.resolve();
  await interrupted;
  await latest;
  assert.deepEqual(started, ['latest']);
  assert.equal(scheduler.size, 0);
});

test('取消与已完成的执行器同一轮触发时不回报旧结果', async () => {
  const scheduler = new TaskScheduler();
  const states = [];
  const previous = scheduler.schedule({ onState: (state) => states.push(state) }, () => 'stale');
  const latest = scheduler.schedule({}, () => 'latest');
  await assert.rejects(previous, /替代/);
  assert.equal(await latest, 'latest');
  assert.deepEqual(states, ['running', 'cancelled']);
});

test('抢占触发的取消回调再次调度时仍由最新任务独占通道', async () => {
  const scheduler = new TaskScheduler();
  const started = [];
  let latest;
  const previous = scheduler.schedule({}, ({ signal }) => {
    signal.addEventListener('abort', () => {
      latest = scheduler.schedule({}, () => started.push('latest'));
    });
    return new Promise(() => {});
  });
  const pending = scheduler.schedule({}, () => started.push('pending'));
  await Promise.all([assert.rejects(previous, /替代/), assert.rejects(pending, /替代/), latest]);
  assert.deepEqual(started, ['latest']);
  assert.equal(scheduler.size, 0);
});

test('成功后解除 AbortSignal 监听器', async () => {
  const scheduler = new TaskScheduler();
  const controller = new AbortController();
  let listeners = 0;
  const add = controller.signal.addEventListener.bind(controller.signal);
  const remove = controller.signal.removeEventListener.bind(controller.signal);
  controller.signal.addEventListener = (...args) => { listeners++; return add(...args); };
  controller.signal.removeEventListener = (...args) => { listeners--; return remove(...args); };
  assert.equal(await scheduler.schedule({ signal: controller.signal }, async () => 'done'), 'done');
  assert.equal(listeners, 0);
});
