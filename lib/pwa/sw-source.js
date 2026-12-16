/**
 * Service Worker 源码。以字符串形式导出，由 app/sw.js/route.js 在构建期注入
 * 版本号后作为 /sw.js 预渲染输出（文件内容随构建变化 → 浏览器自动检测更新）。
 *
 * 缓存桶名固定（不随部署换名），内容新鲜度靠 SWR 后台刷新维持：
 * 每次部署后 SW 文件字节变化 → 新 SW install/activate → 不清缓存 →
 * 用户首次访问仍命中旧 HTML（秒开），后台 revalidate 拉新，下次导航即新版；
 * 新 HTML 引用的新 chunk（哈希文件名）在运行时自动入缓存。旧 chunk 留在缓存
 * 里供仍被旧页引用时使用，超出上限后按插入序（最旧优先）淘汰。
 *
 * 策略表：
 *  - 导航请求（HTML 页面）      版本门卫 SWR（PAGES，SHELL 首访迁移）：
 *                               缓存 HTML 的 X-AC-Build 与线上一致（或探测不到
 *                               线上版本——离线）→ 秒开回缓存 + 后台 revalidate；
 *                               已知缓存属旧版构建（或旧条目无版本头）→ 网络优
 *                               先，失败回退缓存。HTML 绑定整版应用（chunk 引用
 *                               + 组件树），跨版本回缓存会把整套旧界面（旧设置
 *                               弹窗/旧题面）连同旧 chunk 一起喂给用户，且旧页
 *                               客户端路由与新版服务端混跑会让翻页等交互失灵。
 *  - RSC（Next 客户端路由）    版本门卫 SWR（与导航同一判据）：缓存载荷的
 *                                X-AC-Build 与线上不一致 → 网络优先；离线未命中
 *                                → 307 回退整页导航走已缓存 HTML
 *  - /_next/static/*、/_next/image   cache-first（哈希文件名不可变）
 *  - /compiler*（clang/lld WASM 运行时 + bridge/worker）cache-first：
 *    首次在线使用后即离线可用
 *  - 其余同源 GET               network-first → 缓存兜底
 *  - /api/*                     直连（MT/AI 代理必须走网络）
 *  - 牛客图床 uploadfiles.nowcoder.com  cache-first（opaque，上限 600 条）
 *  - /offline-manifest.json     仅 SW 自身 fetch（不走 fetch handler）
 *
 * 后台同步 syncOffline(limit)：拉 /offline-manifest.json（构建期生成的最近
 * 100 场比赛清单），预取比赛详情页 + 全部题目页（并发 4，已缓存跳过），再从
 * 已缓存页面 HTML 收割 /_next/static 资源引用补进 ASSETS，保证页面离线可完整
 * 渲染（KaTeX/高亮/字体/Monaco chunk 全部同源自托管）。进度经 postMessage
 * 广播（OFFLINE_SYNC），设置面板「离线缓存」区块消费。
 *
 * 注意：SW 代码必须避免模板字符串（本文件是外层模板字面量）。
 */

export const SW_SOURCE = `/**
 * AC 题库 Service Worker（构建期生成，勿手改——源码在 lib/pwa/sw-source.js）
 */
const VERSION = __AC_SW_VERSION__;
const COMPILER_VERSION = __AC_COMPILER_VERSION__;

const SHELL = 'ac-shell';
const PAGES = 'ac-pages';
const ASSETS = 'ac-assets';
const RUNTIME = 'ac-runtime';
const IMGS = 'ac-imgs';
const ALL = [SHELL, PAGES, ASSETS, RUNTIME, IMGS];
const META_KEY = '/__offline_meta__';
const PAGE_CAP = 3500;
const ASSET_CAP = 800;
const IMG_CAP = 600;
const SYNC_CONCURRENCY = 4;
/** 版本门卫：/ac-build.json（或任意响应的 X-AC-Build 头）暴露当前部署的
    构建号。导航时缓存 HTML 的构建号与线上一致才走 SWR 秒开；已知过期则
    网络优先。BUILD_TTL 内复用探测结果；探测失败（离线/超时）退回 SWR，
    离线题库按缓存服务是离线功能的设计预期。 */
var BUILD_URL = '/ac-build.json';
var BUILD_TTL = 5 * 60 * 1000;
/** 探测失败时已知构建号只再信任这么久：旧实现每次都顺延满 BUILD_TTL，
    网络抖动/8xx 超时会连续 5 分钟把旧构建当成「线上最新」，旧 HTML 与旧
    RSC 载荷因此被放行（2026-11-17 排查的换版残留窗口）。 */
var BUILD_RETRY_TTL = 60 * 1000;
var BUILD_TIMEOUT = 800;
var currentBuild = null;
var currentBuildAt = 0;
/** 浏览器编译器同源运行时（clang/lld WASM + sysroot + worker 桥），
    随离线同步一并预取，使编译器首次同步后即可离线使用（约 150MB，
    已缓存自动跳过；Pyodide 为跨源 CDN，仍需在设置里手动下载）。 */
const COMPILER_FILES = [
  '/compiler/clang22',
  '/compiler/clang22-noeh',
  '/compiler/lld22',
  '/compiler/lld22-noeh',
  '/compiler/sysroot22.tar',
  '/compiler/memfs',
  '/compiler-js/bridge.js',
  '/compiler-js/cpp-worker.js',
  '/compiler-js/py-worker.js',
  '/compiler-js/shared.js',
].map(function (path) {
  return path.indexOf('/compiler-js/') === 0 ? path + '?v=' + encodeURIComponent(COMPILER_VERSION) : path;
});

function createRequestSignal(parentSignal, ms) {
  var ctrl = new AbortController();
  var timer = null;
  var onAbort = function () { ctrl.abort(parentSignal.reason); };
  if (parentSignal) {
    if (parentSignal.aborted) ctrl.abort(parentSignal.reason);
    else parentSignal.addEventListener('abort', onAbort, { once: true });
  }
  if (ms > 0) timer = setTimeout(function () { ctrl.abort(new Error('timeout')); }, ms);
  return {
    signal: ctrl.signal,
    cleanup: function () {
      if (timer) clearTimeout(timer);
      if (parentSignal) parentSignal.removeEventListener('abort', onAbort);
    },
  };
}

async function fetchWithTimeout(input, options, ms, consume) {
  var opts = options || {};
  var requestSignal = createRequestSignal(opts.signal, ms);
  try {
    var response = await fetch(input, Object.assign({}, opts, { signal: requestSignal.signal }));
    return consume ? await consume(response) : response;
  } finally {
    requestSignal.cleanup();
  }
}

async function fetchAndCache(input, cache, key, options, ms, required) {
  var opts = options || {};
  var requestSignal = createRequestSignal(opts.signal, ms);
  try {
    var res = await fetch(input, Object.assign({}, opts, { signal: requestSignal.signal }));
    if (res && res.status === 200 && !requestSignal.signal.aborted) {
      try { await putNormalized(cache, key, res); } catch (e) { if (required) throw e; }
    }
    return res;
  } finally {
    requestSignal.cleanup();
  }
}

/** 用户/页面请求中止当前同步（clearAll 前先停同步,避免删完又被写回）。 */
var syncAbortCtrl = null;

function broadcast(state) {
  self.clients.matchAll({ includeUncontrolled: true }).then(function (cs) {
    cs.forEach(function (c) { c.postMessage(Object.assign({ type: 'OFFLINE_SYNC' }, state)); });
  });
}

/** 统一入库：去掉 Vary 后按 URL 字符串为键存储，匹配时不再受请求头影响。 */
function putNormalized(cache, url, res) {
  var h = new Headers(res.headers);
  h.delete('Vary');
  var body = res.ok || res.type === 'default' ? res.body : null;
  return cache.put(new Request(url, { method: 'GET' }), new Response(body, { status: res.status, statusText: res.statusText, headers: h }));
}

/** 记录线上构建号（来自任意成功响应的 X-AC-Build 头），TTL 顺延。 */
function noteBuild(b) {
  if (typeof b === 'string' && b) {
    currentBuild = b;
    currentBuildAt = Date.now();
  }
}

/** 探测线上当前构建号（TTL 缓存）。失败时若持有旧值只顺延 BUILD_RETRY_TTL
    ——离线期间不该每次导航都白等 BUILD_TIMEOUT，但也不能把旧构建当成最新；
    返回 null 表示未知（调用方退回 SWR）。 */
var checkingBuild = null;
function getBuild() {
  if (!checkingBuild) checkingBuild = probeBuild().finally(function () { checkingBuild = null; });
  return checkingBuild;
}

async function probeBuild() {
  if (currentBuild && Date.now() - currentBuildAt < BUILD_TTL) return currentBuild;
  if (self.navigator && self.navigator.onLine === false) return currentBuild;
  var startedAt = currentBuildAt;
  try {
    var b = await fetchWithTimeout(BUILD_URL, { cache: 'no-store' }, BUILD_TIMEOUT, async function (res) {
      var build = res.headers.get('x-ac-build');
      if (build) return build;
      try { return (await res.json()).build || null; } catch (e) { return null; }
    });
    if (currentBuildAt !== startedAt) return currentBuild;
    if (b) noteBuild(b);
    return b || null;
  } catch (e) {
    // 探测失败（离线/超时）：已知值只顺延 BUILD_RETRY_TTL，下一次导航重新探测
    if (currentBuild && currentBuildAt === startedAt) currentBuildAt = Date.now() - (BUILD_TTL - BUILD_RETRY_TTL);
    return currentBuild;
  }
}

function cachePage(event, req, res, pages) {
  try {
    var copy = res.clone();
    var write = Promise.resolve(pages || caches.open(PAGES)).then(function (cache) {
      return putNormalized(cache, req.url, copy);
    }).catch(function () {});
    event.waitUntil(write);
  } catch (error) {}
}

async function revalidate(req, servedBuild, clientId) {
  try {
    var res = await fetch(req, { cache: 'no-store' });
    if (res && res.status === 200) {
      noteBuild(res.headers.get('x-ac-build'));
      await putNormalized(await caches.open(PAGES), req.url, res);
      // 秒开页属于旧版构建、线上已换版：刚给用户的是整套旧界面（旧客户端
      // 路由与新版服务端混跑，翻页等交互会失灵）。通知该页自愈重载一次
      // （客户端 sessionStorage 按构建号去重，不会循环刷新）。
      if (servedBuild && currentBuild && servedBuild !== currentBuild) {
        var win = clientId ? await self.clients.get(clientId) : null;
        var msg = { type: 'AC_STALE_RELOAD', build: currentBuild };
        if (win) win.postMessage(msg);
        else self.clients.matchAll({ type: 'window' }).then(function (ws) {
          ws.forEach(function (w) { w.postMessage(msg); });
        });
      }
    }
  } catch (e) { /* 离线时静默 */ }
}

function maybePrune(cache, cap, keepPaths) {
  if (Math.random() > 0.05) return Promise.resolve();
  return pruneCache(cache, cap, keepPaths);
}

/** 资源淘汰保护:已缓存页面 HTML 仍引用的 /_next/static 资源不得被淘汰,
    否则离线刷新旧页时 chunk 504 → hydration 失败 → 白屏。引用集由
    harvestAssets 在每次同步后写入 '/__asset_refs__'。 */
function assetKeepPaths() {
  return caches.match(META_KEY + 'asset_refs__').then(function (r) {
    return r ? r.json() : [];
  }).catch(function () { return []; });
}

function pruneAssets(cache, cap) {
  if (Math.random() > 0.05) return Promise.resolve();
  return assetKeepPaths().then(function (keep) { return pruneCache(cache, cap, keep); });
}

/** 淘汰候选排序（PWA-3/PWA-8 修复）：
 *  1. keepPaths 里的条目按「前缀」保护（META_KEY 家族含 asset_refs/debug 等
 *     meta 条目,旧实现只精确匹配 META_KEY 自身,保护条目自己反而会被淘汰,
 *     v1.3 修掉的离线白屏问题会因此复发）;
 *  2. RSC 载荷（URL 含 _rsc=）最先逐出 —— 它是导航副产物且随来源哈希变化,
 *     与离线题库页共享 PAGE_CAP 会把最早同步的比赛页挤出去;
 *  3. 其余按插入序（最旧优先）。 */
async function pruneCache(cache, cap, keepPaths) {
  var origin = self.location.origin;
  var metaPrefix = new URL(META_KEY, origin).href;
  var keep = (keepPaths || []).filter(function (path) { return typeof path === 'string' && path; }).map(function (path) {
    try { return new URL(path, origin).href; } catch (e) { return null; }
  }).filter(Boolean);
  var keys = await cache.keys();
  if (keys.length <= cap) return;
  var isKept = function (u) {
    if (u.indexOf(metaPrefix) === 0) return true;
    for (var i = 0; i < keep.length; i++) {
      if (u === keep[i]) return true;
      if (keep[i] === metaPrefix || keep[i].endsWith('/')) {
        if (u.indexOf(keep[i]) === 0) return true;
      }
    }
    return false;
  };
  var evictable = [];
  var rsc = [];
  for (var i = 0; i < keys.length; i++) {
    var u = keys[i].url;
    if (isKept(u)) continue;
    if (new URL(u).searchParams.has('_rsc')) rsc.push(keys[i]);
    else evictable.push(keys[i]);
  }
  var ordered = rsc.concat(evictable);
  var excess = keys.length - cap;
  var removed = 0;
  for (var j = 0; j < ordered.length && removed < excess; j++) {
    if (await cache.delete(ordered[j])) removed++;
  }
}

function offlineFallback() {
  var btn = 'display:inline-block;color:#5b8dff;text-decoration:none;border:1px solid #303038;'
    + 'border-radius:.5rem;padding:.5rem 1rem;margin:.15rem';
  var html = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<title>离线 · AC 题库</title>'
    + '<body style="margin:0;background:#16151a;color:#d4d4d8;font:15px/1.7 system-ui,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center">'
    + '<div style="max-width:26rem;padding:2rem;text-align:center">'
    + '<p style="font-size:2rem;margin:0 0 .5rem">📴</p>'
    + '<h1 style="font-size:1.1rem;margin:0 0 .5rem">当前离线</h1>'
    + '<p style="color:#9ca3af;margin:0 0 1.25rem">此页面尚未缓存。已缓存的最近 100 场比赛与题目仍可离线浏览；恢复联网后将自动打开本页。</p>'
    + '<div>'
    + '<a href="/" style="' + btn + '">🏠 返回首页</a>'
    + '<a href="/problems" style="' + btn + '">📚 题库</a>'
    + '<a href="/contests" style="' + btn + '">🏆 比赛</a>'
    + '</div>'
    + '<p id="st" style="color:#6b7280;margin:1rem 0 0;font-size:12px">等待网络恢复…（恢复后自动刷新）</p>'
    + '<script>window.addEventListener("online",function(){var s=document.getElementById("st");if(s)s.textContent="已恢复联网，正在刷新…";setTimeout(function(){location.reload()},400)});</script>'
    + '</div></body>';
  return new Response(html, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

/* ---------------- strategies ---------------- */

/** 导航（HTML）：版本门卫 SWR。缓存命中且构建号与线上一致（或探测不到线上
 *  版本——离线/超时）→ 秒开回缓存 + 后台 revalidate（发现换版会通知页面自愈
 *  重载）；已知缓存属旧版构建（含无版本头的存量旧条目）→ 网络优先拿新版整
 *  页，网络失败再回退缓存。SHELL 命中先迁移到 PAGES。revalidate 挂到
 *  event.waitUntil（PWA-10）：SW 提前回收时后台刷新不被截断。 */
async function navigationHandler(req, event) {
  var pages = await caches.open(PAGES);
  var cached = await pages.match(req.url);
  if (!cached) {
    var shell = await caches.open(SHELL);
    cached = await shell.match(req.url);
    if (cached) pages.put(new Request(req.url), cached.clone()).catch(function () {});
  }
  var netBuild = cached ? await getBuild() : null;
  if (cached && netBuild && cached.headers.get('x-ac-build') !== netBuild) {
    // 缓存是旧版应用的整页：直接回缓存 = 用户看到旧界面（旧设置弹窗/旧题
    // 面），且旧客户端路由与新版服务端混跑（翻页失灵）。改走网络；失败回退。
    try {
      var fresh = await fetch(req, { cache: 'no-store' });
      if (fresh && fresh.status === 200) {
        noteBuild(fresh.headers.get('x-ac-build'));
        cachePage(event, req, fresh, pages);
      }
      return fresh;
    } catch (e) { /* 网络失败（多半离线）→ 回退缓存 */ }
    return cached;
  }
  if (cached) {
    var servedBuild = cached.headers.get('x-ac-build');
    try {
      event.waitUntil(revalidate(req, servedBuild, event.clientId));
    } catch (e) {
      revalidate(req, servedBuild, event.clientId);
    }
    return cached;
  }
  try {
    var res = await fetch(req);
    if (res && res.status === 200) {
      noteBuild(res.headers.get('x-ac-build'));
      cachePage(event, req, res, pages);
    }
    return res;
  } catch (e) {
    return offlineFallback();
  }
}

/** RSC（客户端路由载荷）：版本门卫 SWR；离线未命中 → 307 回退整页导航（走缓存 HTML）。
 *  为什么 RSC 也要门卫（2026-11-17 排查）：_rsc 缓存键只是几个请求头的哈希、
 *  与构建号无关（Next 15 的 setCacheBustingSearchParam），部署后同一链接算出
 *  的 URL 不变，旧构建的载荷必然命中缓存。把它喂给新构建的客户端至少会让
 *  Next 的 buildId 守卫多触发一次整页导航（用户看到闪一下重载），载荷与客户端
 *  双错配时还可能直接渲染失败落到错误边界。判据与 navigationHandler 一致：
 *  已知跨版本 → 网络优先；探测失败（离线）→ 回缓存。 */
async function rscHandler(req, event) {
  var cached = await caches.match(req.url);
  var netBuild = cached ? await getBuild() : null;
  var servedBuild = cached ? cached.headers.get('x-ac-build') : null;
  if (cached && netBuild && servedBuild !== netBuild) {
    try {
      var fresh = await fetch(req, { cache: 'no-store' });
      if (fresh && fresh.status === 200) {
        noteBuild(fresh.headers.get('x-ac-build'));
        cachePage(event, req, fresh);
      }
      return fresh;
    } catch (e) { /* 网络失败（多半离线）→ 回退缓存 */ }
    return cached;
  }
  if (cached) {
    // 带 servedBuild：后台刷新发现换版时也能通知页面自愈重载（旧实现不传，
    // RSC 路径永远不会触发 AC_STALE_RELOAD）
    try { event.waitUntil(revalidate(req, servedBuild, event.clientId)); } catch (e) { revalidate(req, servedBuild, event.clientId); }
    return cached;
  }
  try {
    var res = await fetch(req);
    if (res && res.status === 200) {
      cachePage(event, req, res);
    }
    return res;
  } catch (e) {
    // 离线未命中:一律 307 回退整页导航。已缓存页命中缓存 HTML;未缓存页落到
    // offlineFallback(带「返回首页/题库/比赛」)。绝不能把 503 HTML 当 RSC
    // flight 载荷返回——Next 客户端路由会解析失败,白屏报错且无任何出口。
    var u = new URL(req.url);
    var plain = u.origin + u.pathname;
    // 307 已剥掉 _rsc 查询;若此刻已在裸路径上,再 307 就是自指死循环
    // (实测 fetch 最终 Failed to fetch)——此时直接给离线引导页,
    // Next 收到非 flight 响应会转整页导航,落到同一张引导页。
    if (req.url === plain) return offlineFallback();
    return Response.redirect(plain, 307);
  }
}

async function cacheFirst(req, name, cap) {
  var cached = await caches.match(req.url);
  if (cached) return cached;
  try {
    var res = await fetch(req);
    if (res && res.status === 200) {
      var cache = await caches.open(name);
      putNormalized(cache, req.url, res.clone()).then(function () {
        return name === ASSETS ? pruneAssets(cache, cap) : maybePrune(cache, cap);
      }).catch(function () {});
    }
    return res;
  } catch (e) {
    return new Response('', { status: 504 });
  }
}

async function imgCacheFirst(req) {
  var cached = await caches.match(req.url);
  if (cached) return cached;
  try {
    var res = await fetch(req, { mode: 'no-cors' });
    if (res && (res.type === 'opaque' || res.ok)) {
      var cache = await caches.open(IMGS);
      cache.put(new Request(req.url, { method: 'GET' }), res.clone()).then(function () { maybePrune(cache, IMG_CAP); }).catch(function () {});
    }
    return res;
  } catch (e) {
    return new Response('', { status: 504 });
  }
}

async function networkFirst(req) {
  try {
    return await fetch(req);
  } catch (e) {
    var cached = await caches.match(req.url);
    if (cached) return cached;
    return new Response('', { status: 504 });
  }
}

/* ---------------- offline sync ---------------- */

var syncing = false;
var syncTask = Promise.resolve();

function trackSyncTask(event, task) {
  syncTask = task;
  task.catch(function () {});
  if (typeof event.waitUntil === 'function') {
    try { event.waitUntil(task); } catch (e) { /* 任务已启动，保留同一 Promise 供取消确认等待 */ }
  }
}

/** 调试埋点：SW 自身状态写入缓存，页面端可读（'/__sync_debug__'）。 */
async function markDbg(obj) {
  try {
    var c = await caches.open(PAGES);
    await c.put(META_KEY + 'debug__', new Response(JSON.stringify(Object.assign({ t: Date.now() }, obj)), { headers: { 'Content-Type': 'application/json' } }));
  } catch (e) { /* 忽略 */ }
}

async function syncOffline(limit) {
  if (syncing) { markDbg({ phase: 'skip-mutex' }); return; }
  syncing = true;
  syncAbortCtrl = new AbortController();
  var abortSignal = syncAbortCtrl.signal;
  var state = { phase: 'manifest', done: 0, total: 0, added: 0 };
  try {
    await markDbg({ phase: 'start', limit: limit });
    var manifest = await fetchWithTimeout('/offline-manifest.json', { cache: 'no-store', signal: abortSignal }, 20000, async function (res) {
      if (!res.ok) throw new Error('manifest HTTP ' + res.status);
      return res.json();
    });
    if (abortSignal.aborted) throw abortSignal.reason || new Error('aborted');
    await markDbg({ phase: 'manifest-ok', contests: (manifest.contests || []).length });
    var pages = await caches.open(PAGES);
    var urls = ['/', '/problems', '/contests'];
    var contests = (manifest.contests || []).slice(0, limit || 100);
    contests.forEach(function (c) {
      urls.push(c.page);
      (c.problems || []).forEach(function (p) { urls.push(p.page); });
    });
    urls = Array.from(new Set(urls.filter(Boolean).map(function (url) { return new URL(url, self.location.origin).href; })));
    state.phase = 'pages';
    state.total = urls.length;
    state.failed = 0;
    broadcast(state);
    await markDbg({ phase: 'pages-start', total: state.total });
    var queue = urls.slice();
    var worker = async function () {
      while (queue.length && !abortSignal.aborted) {
        var u = queue.shift();
        var failed = false;
        try {
          if (!(await pages.match(u))) {
            var r = await fetchAndCache(u, pages, u, { credentials: 'same-origin', signal: abortSignal }, 20000, true);
            if (r && r.status === 200) state.added++;
            else failed = true;
          }
        } catch (e) { if (!abortSignal.aborted) failed = true; }
        if (abortSignal.aborted) break;
        state.done++;
        if (failed) state.failed++;
        if (state.done % 20 === 0 || !queue.length) broadcast(state);
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    if (abortSignal.aborted) throw abortSignal.reason || new Error('aborted');
    await markDbg({ phase: 'pages-done', added: state.added, failed: state.failed, done: state.done });
    state.failed += await harvestAssets(abortSignal);
    if (abortSignal.aborted) throw abortSignal.reason || new Error('aborted');
    await pruneCache(pages, PAGE_CAP, [META_KEY]);

    var meta = {
      lastSyncAt: Date.now(),
      contests: contests.length,
      // 只统计真实页面 URL（PWA-17:RSC 变体与查询变体不再虚增「已离线 N 页」）
      pages: (await pages.keys()).filter(function (k) {
        return k.url.indexOf(META_KEY) !== 0 && k.url.indexOf('_rsc=') === -1;
      }).length,
      total: state.total,
      added: state.added,
      failed: state.failed,
      version: VERSION,
    };
    await pages.put(META_KEY, new Response(JSON.stringify(meta), { headers: { 'Content-Type': 'application/json' } }));
    state.phase = 'done';
    state.meta = meta;
    broadcast(state);
  } catch (e) {
    state.phase = abortSignal.aborted ? 'aborted' : 'error';
    state.error = String((e && e.message) || e);
    broadcast(state);
    await markDbg({ phase: state.phase, error: state.error });
  } finally {
    syncing = false;
    syncAbortCtrl = null;
  }
}

/** Download the large compiler runtime only after an explicit settings action. */
async function syncCompiler() {
  if (syncing) { markDbg({ phase: 'skip-compiler-busy' }); return; }
  syncing = true;
  syncAbortCtrl = new AbortController();
  var signal = syncAbortCtrl.signal;
  var state = { phase: 'compiler', done: 0, total: COMPILER_FILES.length, added: 0 };
  broadcast(state);
  try {
    var queue = COMPILER_FILES.slice();
    var worker = async function () {
      while (queue.length && !signal.aborted) {
        var url = queue.shift();
        state.done++;
        try {
          if (!(await caches.match(url))) {
            var runtime = await caches.open(RUNTIME);
            var response = await fetchAndCache(url, runtime, url, {
              credentials: 'same-origin', signal: signal,
            }, 120000, true);
            if (response && response.status === 200) state.added++;
            else state.failed = (state.failed || 0) + 1;
          }
        } catch (e) { if (!signal.aborted) state.failed = (state.failed || 0) + 1; }
        broadcast(state);
      }
    };
    await Promise.all([worker(), worker()]);
    if (signal.aborted) {
      state.phase = 'aborted';
    } else {
      state.phase = 'done';
      state.meta = { compilerFiles: COMPILER_FILES.length, added: state.added, failed: state.failed || 0, lastCompilerSyncAt: Date.now() };
    }
    broadcast(state);
  } finally {
    syncing = false;
    syncAbortCtrl = null;
  }
}

/** 从已缓存的页面 HTML 里收割 /_next/static 资源引用（chunk/字体/KaTeX 样式），
    缺的补进 ASSETS —— 这是离线页面能完整渲染（KaTeX/高亮/Monaco）的关键。
    扫描窗口按同步轮转（PWA-4：固定前 120 页会让「已同步但从未访问」的深处
    页面永远分不到资源;每轮偏移 120 页,多轮同步后覆盖全部清单页）。 */
var HARVEST_WINDOW = 120;
async function harvestAssets(signal) {
  var pages = await caches.open(PAGES);
  var assets = await caches.open(ASSETS);
  var all = (await pages.keys()).map(function (k) { return k.url; })
    .filter(function (u) { return u.indexOf(META_KEY) !== 0 && u.indexOf('_rsc=') === -1; });
  if (!all.length) return 0;
  var prev = 0;
  try {
    var cr = await pages.match(META_KEY + 'harvest__');
    if (cr) prev = Number((await cr.json()).offset || 0) || 0;
  } catch (e) { /* 忽略 */ }
  var start = prev % all.length;
  var windowUrls = [];
  for (var w = 0; w < Math.min(HARVEST_WINDOW, all.length); w++) {
    if (signal && signal.aborted) return 0;
    windowUrls.push(all[(start + w) % all.length]);
  }
  if (signal && signal.aborted) return 0;
  await pages.put(META_KEY + 'harvest__', new Response(JSON.stringify({ offset: start + windowUrls.length }),
    { headers: { 'Content-Type': 'application/json' } }));
  var found = new Set();
  var re = /\\/_next\\/(?:static|image)\\/[A-Za-z0-9._\\-/%]+/g;
  for (var i = 0; i < windowUrls.length; i++) {
    if (signal && signal.aborted) return 0;
    try {
      var r = await pages.match(windowUrls[i]);
      if (!r) continue;
      var html = await r.text();
      var m;
      while ((m = re.exec(html))) found.add(m[0]);
    } catch (e) { /* 跳过 */ }
  }
  var list = Array.from(found).slice(0, ASSET_CAP);
  var failed = 0;
  // 引用集持久化（供 pruneAssets 淘汰保护用；上限放宽到 2000）
  if (signal && signal.aborted) return 0;
  await pages.put(META_KEY + 'asset_refs__', new Response(JSON.stringify(Array.from(found).slice(0, 2000)),
    { headers: { 'Content-Type': 'application/json' } }));
  var queue = list.slice();
  var worker = async function () {
    while (queue.length) {
      if (signal && signal.aborted) return;
      var u = queue.shift();
      try {
        if (!(await assets.match(u))) {
          var response = await fetchAndCache(u, assets, u, { credentials: 'same-origin', signal: signal }, 20000, false);
          if (!response || response.status !== 200) failed++;
        }
      } catch (e) { if (!signal || !signal.aborted) failed++; }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return failed;
}

self.addEventListener('install', function (event) {
  event.waitUntil((async function () {
    var shell = await caches.open(SHELL);
    await Promise.allSettled(['/'].map(async function (u) {
      var res = await fetch(u, { credentials: 'same-origin', cache: 'no-store' });
      if (res && res.status === 200) await putNormalized(shell, u, res);
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', function (event) {
  event.waitUntil((async function () {
    var keep = new Set(ALL);
    // 编译器运行时是用户在设置页手动下载的（Pyodide 200MB / clang 145MB）,
    // 不在 ac-* 桶里 —— 不保留的话每次部署 SW 字节变化 → activate 必然把它
    // 删掉,与设置页「已下载的 Pyodide 缓存不受影响」的承诺直接矛盾（P1-9）
    keep.add('compiler-runtime-v1');
    var names = await caches.keys();
    await Promise.all(names.map(function (n) { return keep.has(n) ? null : caches.delete(n); }));
    await self.clients.claim();
    // 必须 await：waitUntil 结束后 SW 会被立即回收，脱离 waitUntil 的
    // 同步任务会在中途被杀（实测 616 页 0 入库）。await 后整个同步都在
    // extendable event 生命周期内，SW 不会被杀；后续 SYNC 消息触发时
    // syncing 互斥仍然成立（同步真在跑才跳过）。
  })());
});

self.addEventListener('message', function (event) {
  var data = event.data || {};
  if (data.type === 'SYNC_OFFLINE') {
    if (syncing) { markDbg({ phase: 'skip-mutex' }); return; }
    // waitUntil 不存在或抛错时仍追踪同一任务；不能重新调用同步并覆盖 Promise。
    trackSyncTask(event, syncOffline(data.limit || 100));
  } else if (data.type === 'SYNC_COMPILER') {
    if (syncing) { markDbg({ phase: 'skip-compiler-busy' }); return; }
    trackSyncTask(event, syncCompiler());
  } else if (data.type === 'ABORT_SYNC') {
    // 页面「清除离线缓存」前先停同步（PWA-7）,避免删完又被写回
    var aborted = false;
    try { aborted = !!(syncAbortCtrl && !syncAbortCtrl.signal.aborted); syncAbortCtrl && syncAbortCtrl.abort(); } catch (e) { /* 忽略 */ }
    var port = event.ports && event.ports[0];
    if (port) {
      var reply = Promise.resolve(syncTask).catch(function () {}).then(function () {
        port.postMessage({ type: 'SYNC_ABORTED', aborted: aborted });
        port.close();
      });
      if (typeof event.waitUntil === 'function') {
        try { event.waitUntil(reply); } catch (e) { /* reply 仍在当前任务完成后发送 */ }
      }
    }
  }
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) {
    if (/^https?:\\/\\/uploadfiles\\.nowcoder\\.com\\//.test(req.url)) event.respondWith(imgCacheFirst(req));
    return;
  }
  if (url.pathname === '/sw.js') return;
  if (url.pathname === '/ac-version.json') return;
  if (url.pathname.indexOf('/api/') === 0) return;
  // 扩展安装包等静态下载直接交给浏览器（保留原生下载、断点续传与流式写入，不进页面缓存）。
  if (url.pathname.indexOf('/downloads/') === 0) return;
  if (req.mode === 'navigate') { event.respondWith(navigationHandler(req, event)); return; }
  if (req.headers.get('RSC') === '1' || url.searchParams.has('_rsc')) { event.respondWith(rscHandler(req, event)); return; }
  if (url.pathname.indexOf('/compiler') === 0 || url.pathname.indexOf('/language-services/') === 0) { event.respondWith(cacheFirst(req, RUNTIME, 400)); return; }
  if (url.pathname.indexOf('/_next/static/') === 0 || url.pathname.indexOf('/_next/image') === 0) {
    event.respondWith(cacheFirst(req, ASSETS, ASSET_CAP));
    return;
  }
  // /offline-manifest.json 无独立分支（PWA-12:全站只有 SW 自身 fetch 该文件,
  // 而 SW 全局 fetch 不触发自身 fetch handler —— 旧 cacheFirst 分支是死代码,
  // 与表头「SWR」注释也不符）;落 networkFirst 对页面侧访问也无害。
  event.respondWith(networkFirst(req));
});
`;
