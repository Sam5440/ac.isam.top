import assert from 'node:assert/strict';
import test from 'node:test';
import { cacheResponseStream, countResponseBytes } from '../lib/compiler/runtime-download.mjs';
import { downloadAll } from '../lib/compiler/runtime-cache.js';

function memoryCache() {
  const entries = new Map();
  return {
    entries,
    async put(url, response) {
      const bytes = new Uint8Array(await response.arrayBuffer());
      entries.set(url, { bytes, headers: response.headers });
    },
  };
}

test('流式缓存保持二进制字节并逐块报告进度', async () => {
  const cache = memoryCache();
  const chunks = [new Uint8Array([0, 1, 2]), new Uint8Array([253, 254, 255])];
  const progress = [];
  const response = new Response(new ReadableStream({
    start(controller) {
      chunks.forEach((chunk) => controller.enqueue(chunk));
      controller.close();
    },
  }), { headers: { 'content-type': 'application/wasm', 'content-length': '6' } });

  const size = await cacheResponseStream(response, cache, '/runtime.wasm', { onProgress: (state) => progress.push(state) });
  assert.equal(size, 6);
  assert.deepEqual([...cache.entries.get('/runtime.wasm').bytes], [0, 1, 2, 253, 254, 255]);
  assert.deepEqual(progress.map(({ got, total }) => [got, total]), [[3, 6], [6, 6]]);
  assert.equal(cache.entries.get('/runtime.wasm').headers.get('content-type'), 'application/wasm');
});

test('取消的流式缓存不发布部分缓存条目', async () => {
  const cache = memoryCache();
  const controller = new AbortController();
  let cancelled = false;
  let emitted = false;
  const response = new Response(new ReadableStream({
    pull(streamController) {
      if (!emitted) {
        emitted = true;
        streamController.enqueue(new Uint8Array([1, 2, 3]));
      } else {
        return new Promise(() => {});
      }
    },
    cancel() {
      cancelled = true;
    },
  }));
  const pending = cacheResponseStream(response, cache, '/cancelled', { signal: controller.signal });
  await new Promise((resolve) => setTimeout(resolve, 0));
  controller.abort(new DOMException('cancelled', 'AbortError'));
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(cancelled, true);
  assert.equal(cache.entries.has('/cancelled'), false);
});

test('网络流错误不会发布部分缓存条目', async () => {
  const cache = memoryCache();
  const response = new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array([1, 2]));
      controller.error(new Error('stream failed'));
    },
  }));
  await assert.rejects(cacheResponseStream(response, cache, '/failed'), /stream failed/);
  assert.equal(cache.entries.has('/failed'), false);
});

test('旧缓存可无分配地流式统计长度', async () => {
  const response = new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(1024));
      controller.enqueue(new Uint8Array(2048));
      controller.close();
    },
  }));
  assert.equal(await countResponseBytes(response), 3072);
});

test('取消旧缓存计数会停止底层流，不发布部分长度', async () => {
  const controller = new AbortController();
  let cancelled = false;
  const response = new Response(new ReadableStream({ cancel() { cancelled = true; } }));
  const reading = countResponseBytes(response, controller.signal);
  controller.abort();
  await assert.rejects(reading, { name: 'AbortError' });
  assert.equal(cancelled, true);
  assert.equal(response.body.locked, false);
});

test('缓存长度元数据命中时不读取响应体', async (context) => {
  const previousCaches = globalThis.caches;
  const previousWindow = globalThis.window;
  globalThis.caches = {
    async open() {
      return {
        async match() {
          return {
            headers: new Headers(),
            clone() {
              throw new Error('cached body should not be read');
            },
          };
        },
      };
    },
  };
  globalThis.window = {
    localStorage: {
      getItem: () => JSON.stringify({ files: { '/cached-runtime': 4096 } }),
    },
  };
  context.after(() => {
    globalThis.caches = previousCaches;
    globalThis.window = previousWindow;
  });

  assert.deepEqual(await downloadAll([{ url: '/cached-runtime' }]), [4096]);
});

test('旧缓存缺少长度元数据时流式计数', async (context) => {
  let meta = '{"files":"invalid"}';
  let reads = 0;
  const previousCaches = globalThis.caches;
  const previousWindow = globalThis.window;
  globalThis.caches = {
    async open() {
      return {
        async match() {
          return {
            headers: new Headers(),
            get body() {
              reads++;
              return new Response(new Uint8Array(2048)).body;
            },
          };
        },
      };
    },
  };
  globalThis.window = {
    localStorage: {
      getItem: () => meta,
      setItem: (key, value) => { meta = value; },
    },
  };
  context.after(() => {
    globalThis.caches = previousCaches;
    globalThis.window = previousWindow;
  });

  assert.deepEqual(await downloadAll([{ url: '/legacy-runtime' }]), [2048]);
  const firstReads = reads;
  assert.ok(firstReads > 0);
  assert.deepEqual(await downloadAll([{ url: '/legacy-runtime' }]), [2048]);
  assert.equal(reads, firstReads);
});
