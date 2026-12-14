import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import { PassThrough, Readable } from 'node:stream';
import test from 'node:test';

import { createProxyHandler } from '../lib/ai-proxy.mjs';

function mockRelay(context, ...sources) {
  context.mock.method(https, 'request', (target, options, respond) => {
    const source = sources.shift();
    source.statusCode = 200;
    source.headers = { 'content-type': 'text/event-stream; charset=utf-8' };
    const request = new EventEmitter();
    request.end = () => respond(source);
    return request;
  });
  const handler = createProxyHandler({ blockPrivate: false, maxInFlight: 1 });
  return () => handler(new Request('https://app.invalid/api/ai/proxy', {
    method: 'POST',
    headers: { origin: 'https://app.invalid', host: 'app.invalid' },
    body: JSON.stringify({ url: 'https://192.0.2.1/stream' }),
  }));
}

test('SSE forwards chunks before upstream closes and releases the slot on completion', async (context) => {
  const source = new PassThrough();
  const send = mockRelay(context, source, Readable.from([]));
  const response = await send();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'text/event-stream; charset=utf-8');
  assert.equal(response.headers.get('cache-control'), 'no-cache');
  const reader = response.body.getReader();
  source.write('data: 你好\n\n');
  assert.equal(new TextDecoder().decode((await reader.read()).value), 'data: 你好\n\n');
  assert.equal((await send()).status, 429);
  source.end('data: [DONE]\n\n');
  assert.equal(new TextDecoder().decode((await reader.read()).value), 'data: [DONE]\n\n');
  assert.equal((await reader.read()).done, true);
  assert.equal((await send()).status, 200);
});

test('cancelling SSE destroys the upstream and releases the slot', async (context) => {
  const source = new PassThrough();
  const send = mockRelay(context, source, Readable.from([]));
  const response = await send();
  assert.equal(response.status, 200);
  await response.body.cancel();
  assert.equal(source.destroyed, true);
  assert.equal((await send()).status, 200);
});
