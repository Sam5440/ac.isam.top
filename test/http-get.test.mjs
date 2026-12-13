import assert from 'node:assert/strict';
import test from 'node:test';
import { httpGet } from '../scripts/lib/http.mjs';

const url = 'https://fixture.invalid/problems';

function mockRequests(context, ...responses) {
  const events = [];
  context.mock.method(globalThis, 'fetch', async () => {
    events.push('fetch');
    const response = responses.shift();
    if (response instanceof Error) throw response;
    return response;
  });
  context.mock.method(Math, 'random', () => 0);
  context.mock.method(globalThis, 'setTimeout', (callback, delay) => {
    if (delay === 30000) return Symbol('timeout');
    events.push(delay);
    queueMicrotask(callback);
  });
  context.mock.method(globalThis, 'clearTimeout', () => events.push('clear'));
  return events;
}

test('HTTP 404 主动取消未读流，直接报错且只清理一次定时器', async (context) => {
  const response = new Response(new ReadableStream({
    cancel() { events.push('cancel'); },
  }), { status: 404 });
  const events = mockRequests(context, response);
  await assert.rejects(httpGet(url), { message: 'HTTP 404', noRetry: true });
  assert.deepEqual(events, ['fetch', 'cancel', 'clear']);
});

test('HTTP 429 和 5xx 在退避前取消响应流，成功后正常读取 JSON', async (context) => {
  const failures = [429, 503].map((status) => new Response(new ReadableStream({
    cancel() { events.push(`cancel ${status}`); },
  }), { status }));
  const events = mockRequests(context, ...failures, Response.json({ title: '题目' }));
  assert.deepEqual(await httpGet(url, { json: true }), { title: '题目' });
  assert.deepEqual(events, [
    'fetch', 'cancel 429', 'clear', 2000,
    'fetch', 'cancel 503', 'clear', 4000,
    'fetch', 'clear',
  ]);
});

test('空响应体或取消失败时保留 HTTP 状态，重试耗尽后不再等待', async (context) => {
  const broken = new Response(new ReadableStream({
    cancel() { return Promise.reject(new Error('cancel failed')); },
  }), { status: 502 });
  const events = mockRequests(context,
    new Response(null, { status: 403 }),
    { ok: false, status: 400, body: { cancel() { throw new Error('cancel failed'); } } },
    new Response(null, { status: 500 }), broken,
  );
  await assert.rejects(httpGet(url), { message: 'HTTP 403', noRetry: true });
  await assert.rejects(httpGet(url), { message: 'HTTP 400', noRetry: true });
  await assert.rejects(httpGet(url, { retries: 1 }), { message: 'HTTP 502' });
  assert.deepEqual(events, ['fetch', 'clear', 'fetch', 'clear', 'fetch', 'clear', 2000, 'fetch', 'clear']);
});

test('网络异常按原策略重试，成功的文本响应正常读取', async (context) => {
  const events = mockRequests(context, new TypeError('offline'), new Response('题面'));
  assert.equal(await httpGet(url, { retries: 1 }), '题面');
  assert.deepEqual(events, ['fetch', 'clear', 2000, 'fetch', 'clear']);
});
