import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import test from 'node:test';

import { SW_SOURCE } from '../lib/pwa/sw-source.js';

function createCacheStore(initial = {}) {
  const cachesByName = new Map(Object.entries(initial).map(([name, entries]) => [name, new Map(entries.map(([url, response]) => [url, response.clone()]))]));
  const makeCache = (name) => ({
    async match(input) {
      const url = typeof input === 'string' ? new URL(input, 'https://site.invalid').href : input.url;
      return cachesByName.get(name)?.get(url)?.clone() ?? null;
    },
    async put(input, response) {
      const url = typeof input === 'string' ? new URL(input, 'https://site.invalid').href : input.url;
      const bucket = cachesByName.get(name) ?? new Map();
      cachesByName.set(name, bucket);
      bucket.set(url, response.clone());
    },
    async delete(input) {
      const url = typeof input === 'string' ? new URL(input, 'https://site.invalid').href : input.url;
      return cachesByName.get(name)?.delete(url) ?? false;
    },
    async keys() {
      return [...(cachesByName.get(name)?.keys() ?? [])].map((url) => new Request(url));
    },
  });
  return {
    async open(name) {
      if (!cachesByName.has(name)) cachesByName.set(name, new Map());
      return makeCache(name);
    },
    async match(input) {
      const url = typeof input === 'string' ? new URL(input, 'https://site.invalid').href : input.url;
      for (const bucket of cachesByName.values()) if (bucket.has(url)) return bucket.get(url).clone();
      return null;
    },
    snapshot(name) { return [...(cachesByName.get(name)?.keys() ?? [])]; },
  };
}

function loadWorker({ cacheStore = createCacheStore(), fetchImpl = globalThis.fetch } = {}) {
  const listeners = new Map();
  const clients = { matchAll: async () => [], claim: async () => {}, get: async () => null };
  const self = {
    location: { origin: 'https://site.invalid' },
    navigator: { onLine: true },
    clients,
    addEventListener(type, listener) { listeners.set(type, listener); },
    skipWaiting: async () => {},
  };
  const context = {
    self,
    test: {},
    caches: cacheStore,
    fetch: fetchImpl,
    Request,
    Response,
    Headers,
    URL,
    AbortController,
    setTimeout,
    clearTimeout,
    Math,
    Date,
    Promise,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Error,
    console,
  };
  const source = SW_SOURCE
    .replace('__AC_SW_VERSION__', "'test'")
    .replace('__AC_COMPILER_VERSION__', "'test-build'");
  runInNewContext(source, context);
  return { listeners, cacheStore, self };
}

for (const mode of ['navigate', 'rsc']) {
  test(`${mode} 未命中时无需等待慢缓存写完，后台仍保存完整响应`, async () => {
    const cacheStore = createCacheStore();
    const release = Promise.withResolvers();
    const open = cacheStore.open;
    cacheStore.open = async (name) => {
      const cache = await open(name);
      const put = cache.put;
      cache.put = async (...args) => { await release.promise; await put(...args); };
      return cache;
    };
    const { listeners } = loadWorker({ cacheStore, fetchImpl: async () => new Response('page', { headers: { Vary: 'RSC', 'X-AC-Build': 'v1' } }) });
    const url = `https://site.invalid/problems${mode === 'rsc' ? '?_rsc=123' : ''}`;
    const pending = [];
    let response;
    listeners.get('fetch')({
      request: { url, mode, headers: new Headers(), method: 'GET' },
      respondWith(value) { response = value; },
      waitUntil(value) { pending.push(value); },
    });
    try {
      const delivered = await Promise.race([response, new Promise((resolve) => setImmediate(() => resolve(null)))]);
      assert.equal(await delivered?.text(), 'page');
      assert.equal(pending.length, 1);
      assert.equal(await cacheStore.match(url), null);
    } finally {
      release.resolve();
      await Promise.all(pending);
    }
    const cached = await cacheStore.match(url);
    assert.equal(await cached.text(), 'page');
    assert.equal(cached.headers.get('vary'), null);
    assert.equal(cached.headers.get('x-ac-build'), 'v1');
  });
}

test('并发切页共用版本探测，换版后只交付新内容，离线仍可回退', async () => {
  const urls = ['https://site.invalid/ide?_rsc=a', 'https://site.invalid/guide?_rsc=b'];
  const cacheStore = createCacheStore({ 'ac-pages': urls.map((url) => [url, new Response('old')]) });
  let probes = 0;
  const { listeners } = loadWorker({ cacheStore, fetchImpl: async (input) => {
    if (input === '/ac-build.json') {
      probes++;
      return new Response('', { headers: { 'X-AC-Build': 'v2' } });
    }
    if (input.url === urls[1]) throw new Error('offline');
    return new Response('fresh', { headers: { 'X-AC-Build': 'v2' } });
  } });
  const pending = [];
  const output = await Promise.all(urls.map(async (url) => {
    let response;
    listeners.get('fetch')({ request: new Request(url), respondWith(value) { response = value; }, waitUntil(value) { pending.push(value); } });
    return (await response).text();
  }));
  await Promise.all(pending);
  assert.equal(probes, 1);
  assert.deepEqual(output, ['fresh', 'old']);
});

test('PAGES 淘汰先删 RSC，精确保留 URL，始终保护 meta 条目', async () => {
  const urls = [
    '/__offline_meta__', '/__offline_meta__asset_refs__', '/keep/a', '/keep/ab',
    '/rsc?x=1&_rsc=1', '/old/page', '/old/second',
  ];
  const initial = {
    'ac-pages': urls.map((url) => [new URL(url, 'https://site.invalid').href, new Response(String(url))]),
  };
  const store = createCacheStore(initial);
  const { self } = loadWorker({ cacheStore: store });
  const pruned = await vmFunction(self, 'pruneCache', store, 4, ['/keep/a']);
  assert.deepEqual(pruned.sort(), ['/__offline_meta__', '/__offline_meta__asset_refs__', '/keep/a', '/old/second'].sort());
  assert.ok(!pruned.includes('/keep/ab'), '精确保护 /keep/a 时不应误保留同前缀 /keep/ab');
  assert.equal(store.snapshot('ac-pages').length, 4);
});

async function vmFunction(self, name, cacheStore, cap, keepPaths) {
  const source = SW_SOURCE.slice(SW_SOURCE.indexOf(`async function ${name}(`));
  const fnBody = source.slice(0, source.indexOf('\n}\n') + 2);
  const functionContext = { self, caches: cacheStore, URL, Request, Response, Headers, Set, Math, META_KEY: '/__offline_meta__' };
  runInNewContext(`globalThis.__target = ${fnBody};`, functionContext);
  const cache = await cacheStore.open('ac-pages');
  await functionContext.__target(cache, cap, keepPaths);
  return (await cache.keys()).map((request) => new URL(request.url).pathname);
}

test('离线同步对重复页面去重，取消信号传给在途 fetch', async () => {
  let syncRequest;
  let settleFetch;
  const pendingFetch = new Promise((resolve) => { settleFetch = resolve; });
  const fetchImpl = async (input, options = {}) => {
    if (String(input).includes('offline-manifest')) return new Response(JSON.stringify({ contests: [{ page: '/same', problems: [{ page: '/same' }] }] }));
    syncRequest = options;
    return pendingFetch;
  };
  const { listeners } = loadWorker({ fetchImpl });
  let syncPromise;
  listeners.get('message')({ data: { type: 'SYNC_OFFLINE', limit: 1 }, waitUntil(promise) { syncPromise = promise; } });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(syncRequest.signal);
  let reply;
  listeners.get('message')({ data: { type: 'ABORT_SYNC' }, ports: [{ postMessage(message) { reply = message; }, close() {} }], waitUntil() {} });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(syncRequest.signal.aborted, true);
  assert.equal(reply, undefined);
  settleFetch(new Response('late body'));
  await syncPromise;
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(reply.type, 'SYNC_ABORTED');
});

for (const waitUntilMode of ['missing', 'throws']) {
  test(`离线同步 waitUntil ${waitUntilMode} 时只启动一次，取消 ACK 等待任务彻底结束`, async () => {
    let manifestRequests = 0;
    let pageRequests = 0;
    let releasePages;
    const pagesReady = new Promise((resolve) => { releasePages = resolve; });
    const fetchImpl = async (input) => {
      if (String(input).includes('offline-manifest')) {
        manifestRequests++;
        return new Response(JSON.stringify({ contests: [{ page: '/same', problems: [{ page: '/same' }] }] }));
      }
      pageRequests++;
      await pagesReady;
      return new Response('page');
    };
    const store = createCacheStore();
    const { listeners } = loadWorker({ cacheStore: store, fetchImpl });
    const syncEvent = { data: { type: 'SYNC_OFFLINE', limit: 1 } };
    if (waitUntilMode === 'throws') syncEvent.waitUntil = () => { throw new Error('waitUntil unavailable'); };
    listeners.get('message')(syncEvent);
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(manifestRequests, 1);
    assert.equal(pageRequests, 4);

    let ack;
    let ackResolve;
    const acked = new Promise((resolve) => { ackResolve = resolve; });
    const abortEvent = {
      data: { type: 'ABORT_SYNC' },
      ports: [{ postMessage(message) { ack = message; ackResolve(); }, close() {} }],
      waitUntil(promise) { promise.catch(() => {}); },
    };
    listeners.get('message')(abortEvent);
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(ack, undefined, '取消确认必须等在途页面请求和同步 finally 完成');

    releasePages();
    await acked;
    assert.equal(ack.type, 'SYNC_ABORTED');
    assert.equal(ack.aborted, true);
    assert.equal(manifestRequests, 1, 'waitUntil 失败不能重新启动同步');
    assert.deepEqual(store.snapshot('ac-pages'), ['https://site.invalid/__offline_meta__debug__']);
  });
}

test('fetchAndCache 把单一响应流交给缓存，不额外 clone 分叉', async () => {
  const response = new Response('payload');
  let cloneCalls = 0;
  const originalClone = response.clone.bind(response);
  response.clone = () => {
    cloneCalls++;
    return originalClone();
  };
  let cachedResponse;
  const cache = { async put(_key, value) { cachedResponse = value; } };
  const context = {
    AbortController,
    fetch: async () => response,
    putNormalized: async (_cache, _key, value) => { cachedResponse = value; },
    setTimeout,
    clearTimeout,
  };
  const source = SW_SOURCE.slice(SW_SOURCE.indexOf('function createRequestSignal('));
  const end = source.indexOf('\n}\n', source.indexOf('async function fetchAndCache(')) + 2;
  const functions = source.slice(0, end);
  runInNewContext(`${functions}\nglobalThis.__fetchAndCache = fetchAndCache;`, context);
  const result = await context.__fetchAndCache('/asset', cache, '/asset', {}, 1000, true);
  assert.equal(result, response);
  assert.equal(cloneCalls, 0);
  assert.equal(cachedResponse, response);
});

test('版本化编译器脚本缓存离线仍按精确 URL 命中', async () => {
  let networkCalls = 0;
  const url = 'https://site.invalid/compiler-js/cpp-worker.js?v=test-build';
  const store = createCacheStore({
    'ac-runtime': [[url, new Response('versioned worker')]],
  });
  const { listeners } = loadWorker({
    cacheStore: store,
    fetchImpl: async () => {
      networkCalls++;
      throw new Error('offline');
    },
  });
  let responsePromise;
  listeners.get('fetch')({
    request: new Request(url),
    respondWith(promise) { responsePromise = promise; },
  });
  assert.equal(await (await responsePromise).text(), 'versioned worker');
  assert.equal(networkCalls, 0);
});

test('增强语言服务按完整版本路径缓存，离线时不请求网络', async () => {
  const url = 'https://site.invalid/language-services/clangd-0.2.0-r1/worker.mjs';
  const cacheStore = createCacheStore({ 'ac-runtime': [[url, new Response('engine')]] });
  let fetches = 0;
  const { listeners } = loadWorker({ cacheStore, fetchImpl: async () => { fetches++; throw new Error('offline'); } });
  let response;
  listeners.get('fetch')({ request: new Request(url), respondWith(value) { response = value; } });
  assert.equal(await (await response).text(), 'engine');
  assert.equal(fetches, 0);
});
