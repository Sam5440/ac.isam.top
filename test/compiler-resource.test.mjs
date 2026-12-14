import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../public/compiler-js/cpp-worker.js', import.meta.url), 'utf8');
const wasm = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0);

function setup({ cached, compileStreaming, fetchResource = () => new Response(wasm) } = {}) {
  const requests = [];
  const messages = [];
  const context = {
    self: { location: { href: 'https://compiler.invalid/compiler-js/cpp-worker.js?v=test' } },
    URL, Response, TransformStream, importScripts() {},
    WebAssembly: { compile: WebAssembly.compile, compileStreaming },
    caches: { open: async () => ({ match: cached }) },
    fetch(url) {
      if (url instanceof URL && url.pathname === '/compiler-js/shared.js') return new Promise(() => {});
      requests.push(url);
      return fetchResource(url);
    },
    setTimeout: queueMicrotask,
    postMessage(message) { messages.push(message); },
  };
  const read = runInNewContext(`${source}\nreadResource`, context);
  return { read, requests, messages };
}

test('运行时流式编译使用正确 MIME，网络资源上报进度，缺少流式接口时回退', async () => {
  for (const compileStreaming of [WebAssembly.compileStreaming, undefined]) {
    const { read, requests, messages } = setup({
      compileStreaming,
      fetchResource: () => new Response(wasm, { headers: { 'Content-Length': String(wasm.length) } }),
    });
    assert.ok(await read('clang22', true) instanceof WebAssembly.Module);
    assert.deepEqual(requests, ['/compiler/clang22']);
    assert.equal(messages.at(-1).dl.got, wasm.length);
  }
});

test('流式编译已消费响应才失败，重新打开本地缓存后仍可离线编译', async () => {
  let reads = 0;
  const { read, requests } = setup({
    cached() { reads++; return new Response(wasm); },
    async compileStreaming(response) { await response.arrayBuffer(); throw new Error('unsupported'); },
  });
  assert.ok(await read('memfs', true) instanceof WebAssembly.Module);
  assert.equal(reads, 2);
  assert.equal(requests.length, 0);
});

test('运行时缓存不可用时可从站内加载，断网有界重试后明确报错', async () => {
  const { read, requests } = setup({
    cached() { throw new Error('disabled'); },
    fetchResource(url) {
      if (url === '/compiler/sysroot22.tar') return new Response(wasm);
      throw new Error('offline');
    },
  });
  assert.deepEqual(new Uint8Array(await read('sysroot22.tar')), wasm);
  await assert.rejects(read('lld22', true), { name: 'WasmLoadError', message: /lld22.*offline/ });
  assert.equal(requests.filter((url) => url.endsWith('/lld22')).length, 3);
});
