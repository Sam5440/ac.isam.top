import assert from 'node:assert/strict';
import fs from 'node:fs';
import { beforeEach, test } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import {
  DEEPSEEK_BG_PROBE_URL,
  DEEPSEEK_CLIENT_VERSION,
  isAllowedDeepSeekPath,
  isAllowedOriginRequestUrl,
  platformByHostname,
} from '../extensions/ac-bridge/src/config.js';
import {
  checkDeepSeekAuthStatus,
  clearDeepSeekAuthState,
  getDeepSeekAuth,
  getDeepSeekAuthSummary,
  handleDeepSeekAuthMessage,
  parseDeepSeekToken,
  performDeepSeekRequest,
  readDeepSeekCookieHeader,
  readStoredDeepSeekAuth,
  resetDeepSeekAuthProbeState,
  writeStoredDeepSeekAuth,
} from '../extensions/ac-bridge/src/deepseek.js';

const origin = 'https://chat.deepseek.com';

beforeEach((context) => {
  // 一条用例可多次切换模拟环境，结束时只恢复最初的 chrome。
  const before = globalThis.chrome;
  context.after(() => {
    resetDeepSeekAuthProbeState();
    if (before === undefined) delete globalThis.chrome;
    else globalThis.chrome = before;
  });
});

function probeClock(context) {
  const { timers } = context.mock;
  // 0 表示尚未记录冷却时间。每步让异步回调排完队，再推进到下一个时间点。
  timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.UTC(2026, 0, 1) });
  return async (request, budgetMs = 10000) => {
    let settled = false;
    const done = () => { settled = true; };
    request.then(done, done);
    await nextTurn();
    for (let ms = 0; !settled && ms < budgetMs; ms += 5) {
      timers.tick(5);
      await nextTurn();
    }
    assert.ok(settled, '模拟请求超出虚拟时间预算 ' + budgetMs + 'ms');
    return request;
  };
}

test('DeepSeek 只走独立代理白名单：不加入 OJ 请求、Cookie 兼容或响应头修改范围', () => {
  const read = (file) => JSON.parse(fs.readFileSync(new URL(`../extensions/ac-bridge/${file}`, import.meta.url), 'utf8'));
  const manifest = read('manifest.json');
  const matches = manifest.content_scripts.filter((item) => item.matches.includes(`${origin}/*`));
  assert.equal(matches.length, 1);
  assert.deepEqual(matches[0].matches, [`${origin}/*`]);
  assert.deepEqual(matches[0].js, ['src/content-deepseek.js']);
  assert.equal(matches[0].all_frames, false);
  assert.ok(manifest.host_permissions.includes(`${origin}/*`), '需要通过扩展宿主权限代理 chat.deepseek.com 请求');
  assert.equal(platformByHostname('chat.deepseek.com'), null);
  assert.equal(isAllowedOriginRequestUrl(origin, ['deepseek.com', 'chat.deepseek.com']), false);
  assert.doesNotMatch(JSON.stringify(read('rules/frame-headers.json')), /deepseek/i);

  assert.equal(isAllowedDeepSeekPath('/api/v0/chat/completion'), true);
  assert.equal(isAllowedDeepSeekPath('/api/v0/chat/create_pow_challenge'), true);
  assert.equal(isAllowedDeepSeekPath('/api/v1/chat/completion'), false);
  assert.equal(isAllowedDeepSeekPath('https://chat.deepseek.com/api/v0/chat/completion'), false);
  assert.equal(isAllowedDeepSeekPath('//evil.example/api/v0/x'), false);
  assert.equal(isAllowedDeepSeekPath('/api/v0/../admin'), false);
  assert.equal(isAllowedDeepSeekPath('/api/v0x/evil'), false);
  assert.equal(isAllowedDeepSeekPath('/api/v0/a?x=1'), true);
});

test('DeepSeek 登录态解析：支持 JSON 包装、裸 token 与 Cookie 值', () => {
  assert.equal(parseDeepSeekToken('{"value":"abc123","__version":"0"}'), 'abc123');
  assert.equal(parseDeepSeekToken(encodeURIComponent('{"value":"abc123"}')), 'abc123');
  assert.equal(parseDeepSeekToken('"plain-token"'), 'plain-token');
  assert.equal(parseDeepSeekToken('plain-token'), 'plain-token');
  assert.equal(parseDeepSeekToken({ value: 'obj-token' }), 'obj-token');
  assert.equal(parseDeepSeekToken(''), '');
});

function installChromeMock(
  { stored = null, settings = null, tabAuth = null, cookies = [], bgTabAuth = null, bgTabDelayMs = 0, bgTabStatus, bgTabUrl = null } = {},
) {
  resetDeepSeekAuthProbeState();
  const local = {};
  if (stored) local.acDeepSeekAuth = stored;
  if (settings) local.acBridgeSettings = settings;
  const sent = [];
  const sessionRules = [];
  const ruleUpdates = [];
  const tabs = tabAuth ? [{ id: 7, url: `${origin}/` }] : [];
  const bgTabs = new Map();
  const createdTabs = [];
  const removedTabs = [];
  const updatedListeners = new Set();
  const removedListeners = new Set();
  let nextBgTabId = 100;
  globalThis.chrome = {
    storage: {
      local: {
        async get(key) {
          if (key == null) return { ...local };
          return { [key]: local[key] };
        },
        async set(value) {
          Object.assign(local, value);
        },
        async remove(key) {
          delete local[key];
        },
      },
    },
    runtime: { id: 'test-extension-id' },
    cookies: {
      async getAll() {
        return cookies;
      },
    },
    declarativeNetRequest: {
      async updateSessionRules({ removeRuleIds, addRules }) {
        ruleUpdates.push({ removeRuleIds: [...removeRuleIds], addRules: [...addRules] });
        for (const id of removeRuleIds) {
          const index = sessionRules.findIndex((rule) => rule.id === id);
          if (index >= 0) sessionRules.splice(index, 1);
        }
        sessionRules.push(...addRules);
      },
    },
    tabs: {
      async query() {
        return tabs;
      },
      async create(opts) {
        const id = nextBgTabId++;
        const state = {
          id,
          url: opts?.url || `${origin}/`,
          active: Boolean(opts?.active),
          status: bgTabStatus ?? (bgTabDelayMs > 0 || bgTabUrl ? 'loading' : 'complete'),
          ready: bgTabDelayMs <= 0 && !bgTabUrl,
        };
        createdTabs.push({ ...state });
        bgTabs.set(id, state);
        if (bgTabDelayMs > 0 || bgTabUrl) {
          setTimeout(() => {
            if (!bgTabs.has(id)) return;
            state.ready = !bgTabUrl;
            state.status = 'complete';
            if (bgTabUrl) state.url = bgTabUrl;
            for (const fn of updatedListeners) {
              fn(id, { status: 'complete', ...(bgTabUrl ? { url: bgTabUrl } : {}) }, { ...state });
            }
          }, bgTabDelayMs > 0 ? bgTabDelayMs : 10);
        }
        return { ...state };
      },
      async remove(tabId) {
        removedTabs.push(tabId);
        bgTabs.delete(tabId);
        for (const fn of removedListeners) fn(tabId, { isWindowClosing: false });
      },
      onUpdated: {
        addListener(fn) {
          updatedListeners.add(fn);
        },
        removeListener(fn) {
          updatedListeners.delete(fn);
        },
      },
      onRemoved: {
        addListener(fn) {
          removedListeners.add(fn);
        },
        removeListener(fn) {
          removedListeners.delete(fn);
        },
      },
      async sendMessage(tabId, msg) {
        sent.push({ tabId, msg });
        if (msg?.channel === 'ac-deepseek-auth-get') {
          const bg = bgTabs.get(tabId);
          if (bg) {
            if (!bg.ready) return {};
            return (typeof bgTabAuth === 'function' ? bgTabAuth(tabId) : bgTabAuth) || {};
          }
          return tabAuth || {};
        }
        return null;
      },
    },
  };
  return { local, sent, sessionRules, ruleUpdates, createdTabs, removedTabs };
}

test('DeepSeek 登录态：缓存优先，其次打开的官网标签页与 Cookie；来自官网的上报才接受', async (context) => {
  const mock = installChromeMock({ stored: { token: 'cached-token', deviceId: 'device-1' } });
  assert.equal(await writeStoredDeepSeekAuth({ token: 'cached-token', deviceId: 'device-1' }), true);
  assert.deepEqual(await readStoredDeepSeekAuth(), { token: 'cached-token', deviceId: 'device-1' });

  assert.equal((await handleDeepSeekAuthMessage({ token: 'evil' }, { url: 'https://evil.example/' })).ok, false);
  assert.equal((await handleDeepSeekAuthMessage({ token: 'new-token', deviceId: 'dev-2' }, { url: `${origin}/` })).ok, true);
  assert.equal(mock.local.acDeepSeekAuth.token, 'new-token');

  // 打开着的官网标签页可提供登录态并写回缓存
  const mockTab = installChromeMock({ tabAuth: { token: 'tab-token', deviceId: 'device-tab' } });
  const fromTab = await getDeepSeekAuth({ force: true });
  assert.deepEqual(fromTab, { token: 'tab-token', deviceId: 'device-tab' });
  assert.equal(mockTab.local.acDeepSeekAuth.token, 'tab-token');
  assert.ok(mockTab.sent.some((item) => item.msg?.channel === 'ac-deepseek-auth-get'));

  // 官网 Cookie 兜底
  const mockCookie = installChromeMock({
    cookies: [{ name: 'userToken', value: encodeURIComponent(JSON.stringify({ value: 'cookie-token' })) }],
  });
  const fromCookie = await getDeepSeekAuth({ force: true });
  assert.deepEqual(fromCookie, { token: 'cookie-token', deviceId: '' });
  assert.equal(mockCookie.local.acDeepSeekAuth.token, 'cookie-token');
});

test('DeepSeek 代理：拒绝未授权的路径、请求方法和超大请求体', async (context) => {
  installChromeMock({ stored: { token: 'tok', deviceId: '' } });
  const bad = await performDeepSeekRequest({ path: 'https://evil.example/api/v0/x' });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /白名单/);
  const method = await performDeepSeekRequest({ path: '/api/v0/chat/completion', method: 'DELETE' });
  assert.equal(method.ok, false);
  const tooBig = await performDeepSeekRequest({ path: '/api/v0/chat/completion', method: 'POST', body: 'x'.repeat(2 * 1024 * 1024 + 1) });
  assert.equal(tooBig.ok, false);
  assert.match(tooBig.error, /过大/);
});

test('DeepSeek 代理：默认探测结束后仍未登录时提示登录', async (context) => {
  const run = probeClock(context);
  const mock = installChromeMock();
  const noAuth = await run(performDeepSeekRequest({ path: '/api/v0/chat/completion', method: 'POST', body: '{}' }));
  assert.equal(mock.removedTabs.length, 3);
  assert.equal(noAuth.ok, false);
  assert.equal(noAuth.needLogin, true);
  assert.match(noAuth.error, /chat\.deepseek\.com/);
});

test('DeepSeek 代理请求：附带官网登录态、Cookie 规则与浏览器请求头，过滤页面头，流式推送累计文本', async (context) => {
  const mock = installChromeMock({
    stored: { token: 'unit-test-token', deviceId: 'device-xyz' },
    cookies: [
      { name: 'ds_session_id', value: 'session-1', domain: 'chat.deepseek.com', path: '/' },
      { name: 'aws-waf-token', value: 'waf-1', domain: 'chat.deepseek.com', path: '/' },
    ],
  });
  const seen = [];
  context.mock.method(globalThis, 'fetch', async (url, init) => {
    seen.push({ url, init });
    if (url.endsWith('/api/v0/chat/create_pow_challenge')) {
      return new Response(JSON.stringify({ code: 0, data: { biz_code: 0, biz_data: { challenge: {} } } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url.endsWith('/api/v0/chat/completion')) {
      const stream = new ReadableStream({
        start(controller) {
          const enc = new TextEncoder();
          controller.enqueue(enc.encode('event: ready\ndata: {"request_message_id":1}\n\n'));
          controller.enqueue(enc.encode('data: {"v":"正文"}\n\n'));
          controller.close();
        },
      });
      return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
    }
    return new Response('{"code":0,"data":{"biz_code":0,"biz_data":{}}}', {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });

  const json = await performDeepSeekRequest({
    path: '/api/v0/chat/create_pow_challenge',
    method: 'POST',
    headers: { 'X-DS-PoW-Response': 'pow-value', authorization: 'Bearer forged', cookie: 'evil=1' },
    body: '{"target_path":"/api/v0/chat/completion"}',
  });
  assert.equal(json.ok, true);
  const call = seen[0];
  assert.equal(call.url, `${origin}/api/v0/chat/create_pow_challenge`);
  assert.equal(call.init.method, 'POST');
  assert.equal(call.init.credentials, 'include');
  assert.equal(call.init.headers.authorization, 'Bearer unit-test-token');
  assert.equal(call.init.headers['x-ds-pow-response'], 'pow-value');
  assert.equal(call.init.headers['x-client-version'], DEEPSEEK_CLIENT_VERSION);
  assert.equal(call.init.headers['x-device-id'], 'device-xyz');
  assert.equal(call.init.headers.origin, origin);
  assert.equal(call.init.headers.referer, `${origin}/`);
  // Cookie 不能直接放进 fetch 头，改为会话级 DNR 规则仅对扩展自身发往 chat.deepseek.com 的请求补齐
  assert.equal('cookie' in Object.fromEntries(Object.entries(call.init.headers).map(([k, v]) => [k.toLowerCase(), v])), false);
  assert.equal(mock.sessionRules.length, 1);
  assert.equal(mock.sessionRules[0].action.requestHeaders[0].header, 'cookie');
  assert.match(mock.sessionRules[0].action.requestHeaders[0].value, /ds_session_id=session-1/);
  assert.match(mock.sessionRules[0].action.requestHeaders[0].value, /aws-waf-token=waf-1/);
  assert.deepEqual(mock.sessionRules[0].condition.initiatorDomains, ['test-extension-id']);

  const chunks = [];
  const streamed = await performDeepSeekRequest(
    { path: '/api/v0/chat/completion', method: 'POST', body: '{"prompt":"hi"}' },
    { sendChunk: async (text) => chunks.push(text) },
  );
  assert.equal(streamed.ok, true);
  assert.equal(streamed.data.headers['content-type'].includes('event-stream'), true);
  assert.match(streamed.data.text, /正文/);
  assert.ok(chunks.length >= 1);
  assert.equal(chunks.at(-1), streamed.data.text);
});

test('DeepSeek 代理：401 后同步失败时清理缓存与规则', async (context) => {
  const run = probeClock(context);
  const mock = installChromeMock({
    stored: { token: 'expired-token', deviceId: '' },
  });
  context.mock.method(globalThis, 'fetch', async () => new Response('{"code":401}', { status: 401, headers: { 'content-type': 'application/json' } }));
  const res = await run(performDeepSeekRequest({ path: '/api/v0/chat/create_pow_challenge', method: 'POST', body: '{}' }));
  assert.equal(res.ok, true);
  assert.equal(res.data.status, 401);
  assert.equal(mock.local.acDeepSeekAuth, undefined);
  assert.equal(mock.sessionRules.length, 0);
});

test('Cookie 兜底仅匹配白名单登录 Cookie，不误把 aws-waf-token 或 csrf_token 当作 userToken', async (context) => {
  installChromeMock({
    cookies: [
      { name: 'aws-waf-token', value: 'waf-token-should-ignore' },
      { name: 'csrf_token', value: 'csrf-should-ignore' },
      { name: 'ds_session_id', value: 'session-only' },
    ],
  });
  assert.equal(await getDeepSeekAuth({ force: true, allowBackgroundTab: false }), null);

  installChromeMock({
    cookies: [
      { name: 'aws-waf-token', value: 'waf-token-should-ignore' },
      { name: 'ds_user_token', value: 'real-cookie-token' },
    ],
  });
  assert.deepEqual(await getDeepSeekAuth({ force: true, allowBackgroundTab: false }), { token: 'real-cookie-token', deviceId: '' });
});

test('readDeepSeekCookieHeader 按整条 Cookie 边界截断且不切断键值', async (context) => {
  const value = 'x'.repeat(200);
  const cookies = Array.from({ length: 50 }, (_, i) => ({
    name: `c_${String(i).padStart(2, '0')}`,
    value,
    domain: 'chat.deepseek.com',
    path: '/',
  }));
  installChromeMock({ cookies });
  const header = await readDeepSeekCookieHeader(`${origin}/api/v0/chat/completion`);
  assert.ok(header.length <= 8192);
  assert.ok(header.length > 7000);
  const items = header.split('; ');
  assert.ok(items.every((item) => /^c_\d{2}=x{200}$/.test(item)));
});

test('缓存登录态遇 401 时，若官网标签页已更新 token 则自动刷新并重试一次成功', async (context) => {
  const mock = installChromeMock({
    stored: { token: 'stale-token', deviceId: 'dev-1' },
    tabAuth: { token: 'fresh-token', deviceId: 'dev-1' },
  });
  const authHeaders = [];
  context.mock.method(globalThis, 'fetch', async (_url, init) => {
    authHeaders.push(init.headers.authorization);
    if (init.headers.authorization === 'Bearer stale-token') {
      return new Response('{"code":401}', { status: 401, headers: { 'content-type': 'application/json' } });
    }
    return new Response('{"code":0,"data":{"biz_code":0,"biz_data":{"ok":true}}}', {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });

  const res = await performDeepSeekRequest({ path: '/api/v0/users/current', method: 'GET' });
  assert.equal(res.ok, true);
  assert.equal(res.data.status, 200);
  assert.deepEqual(authHeaders, ['Bearer stale-token', 'Bearer fresh-token']);
  assert.equal(mock.local.acDeepSeekAuth.token, 'fresh-token');
});

test('DeepSeek 登出消息清理缓存与规则，getDeepSeekAuthSummary 绝不泄露原始 token', async (context) => {
  const mock = installChromeMock({
    stored: { token: 'secret-token-value', deviceId: 'secret-device-id', savedAt: 1700000000000 },
  });
  const summary = await getDeepSeekAuthSummary();
  assert.deepEqual(summary, { loggedIn: true, hasDeviceId: true, savedAt: 1700000000000 });
  assert.doesNotMatch(JSON.stringify(summary), /secret-token-value|secret-device-id/);

  context.mock.method(globalThis, 'fetch', async () => Response.json({ code: 0 }));
  const result = await performDeepSeekRequest({ path: '/api/v0/users/current', method: 'GET' });
  assert.equal(result.ok, true);
  assert.equal((await handleDeepSeekAuthMessage({ cleared: true }, { url: 'https://evil.example/' })).ok, false);
  assert.equal(mock.local.acDeepSeekAuth.token, 'secret-token-value');

  const cleared = await handleDeepSeekAuthMessage({ cleared: true }, { url: `${origin}/` });
  assert.equal(cleared.ok, true);
  assert.equal(cleared.cleared, true);
  assert.equal(mock.local.acDeepSeekAuth, undefined);
  assert.equal(mock.sessionRules.length, 0);
  assert.deepEqual(await getDeepSeekAuthSummary(), { loggedIn: false, hasDeviceId: false, savedAt: null });

  await clearDeepSeekAuthState();
});

test('DeepSeek 后台探测：无官网标签时使用非活动标签并及时关闭', async (context) => {
  const run = probeClock(context);
  const mock = installChromeMock({
    bgTabAuth: { token: 'bg-tab-token', deviceId: 'bg-dev-1' },
    bgTabDelayMs: 30,
  });
  const auth = await run(getDeepSeekAuth({ force: true, allowBackgroundTab: true }));
  assert.deepEqual(auth, { token: 'bg-tab-token', deviceId: 'bg-dev-1' });
  assert.equal(mock.createdTabs.length, 1);
  assert.equal(mock.createdTabs[0].active, false);
  assert.equal(mock.createdTabs[0].url, DEEPSEEK_BG_PROBE_URL);
  assert.deepEqual(mock.removedTabs, [mock.createdTabs[0].id]);
  assert.equal(mock.local.acDeepSeekAuth.token, 'bg-tab-token');
});

test('DeepSeek 后台探测：未登录时默认尝试三次并关闭全部临时标签', async (context) => {
  const run = probeClock(context);
  const mock = installChromeMock({ bgTabDelayMs: 10 });
  const first = await run(getDeepSeekAuth({ force: true, allowBackgroundTab: true, timeoutMs: 6000 }));
  assert.equal(first, null);
  assert.equal(mock.createdTabs.length, 3, '默认应尝试静默打开 3 次（/robots.txt + 2 次首页）');
  assert.deepEqual(
    mock.createdTabs.map((t) => t.url),
    [DEEPSEEK_BG_PROBE_URL, `${origin}/`, `${origin}/`],
  );
  assert.deepEqual(
    mock.removedTabs,
    mock.createdTabs.map((t) => t.id),
  );
});

test('DeepSeek 后台探测：冷却满 15 秒恢复自动探测，手动同步可提前重试', async (context) => {
  const run = probeClock(context);
  const mock = installChromeMock({ bgTabDelayMs: 10 });
  const probe = (ignoreCooldown = false) => run(getDeepSeekAuth({ force: true, maxAttempts: 1, ignoreCooldown }));
  assert.equal(await probe(), null);
  assert.equal(mock.createdTabs.length, 1);
  context.mock.timers.tick(14999);
  assert.equal(await probe(), null);
  assert.equal(mock.createdTabs.length, 1);
  context.mock.timers.tick(1);
  assert.equal(await probe(), null);
  assert.equal(mock.createdTabs.length, 2);
  assert.equal(await probe(true), null);
  assert.equal(mock.createdTabs.length, 3);
  assert.deepEqual(mock.removedTabs, mock.createdTabs.map((tab) => tab.id));
});

test('DeepSeek 后台探测：并发请求共用同一标签', async (context) => {
  const run = probeClock(context);
  const mock = installChromeMock({
    bgTabAuth: { token: 'concurrent-token', deviceId: 'dev-c' },
    bgTabDelayMs: 40,
  });
  const [a, b] = await run(Promise.all([
    getDeepSeekAuth({ force: true, allowBackgroundTab: true }),
    getDeepSeekAuth({ force: true, allowBackgroundTab: true }),
  ]));
  assert.deepEqual(a, { token: 'concurrent-token', deviceId: 'dev-c' });
  assert.deepEqual(b, { token: 'concurrent-token', deviceId: 'dev-c' });
  assert.equal(mock.createdTabs.length, 1);
  assert.equal(mock.removedTabs.length, 1);
});

test('DeepSeek 后台探测：中止请求时立即关闭临时标签', async (context) => {
  const run = probeClock(context);
  const abortMock = installChromeMock({
    bgTabAuth: { token: 'never-seen', deviceId: '' },
    bgTabDelayMs: 5000,
  });
  const controller = new AbortController();
  const promise = getDeepSeekAuth({ force: true, allowBackgroundTab: true, signal: controller.signal });
  setTimeout(() => controller.abort(), 20);
  const abortedResult = await run(promise, 20);
  assert.equal(abortedResult, null);
  assert.equal(abortMock.createdTabs.length, 1);
  assert.deepEqual(abortMock.removedTabs, [abortMock.createdTabs[0].id]);
});

test('DeepSeek 同步开关默认全部开启，并受设置项控制', async (context) => {
  const run = probeClock(context);
  // 默认设置下不传 allowBackgroundTab 也会自动开启后台静默标签页读取
  const defaultMock = installChromeMock({
    bgTabAuth: { token: 'default-bg-token', deviceId: 'dev-def' },
    bgTabDelayMs: 15,
  });
  const defAuth = await run(getDeepSeekAuth({ force: true }));
  assert.deepEqual(defAuth, { token: 'default-bg-token', deviceId: 'dev-def' });
  assert.equal(defaultMock.createdTabs.length, 1);
  assert.equal(defaultMock.removedTabs.length, 1);

  // 关闭 deepseekBgTab 后不再打开后台标签页（无论直接调用或代理请求）
  const noBgMock = installChromeMock({
    settings: { cookieCompat: true, deepseekCookieSync: true, deepseekBgTab: false },
    bgTabAuth: { token: 'should-not-read', deviceId: '' },
    bgTabDelayMs: 10,
  });
  assert.equal(await getDeepSeekAuth({ force: true }), null);
  assert.equal(noBgMock.createdTabs.length, 0);
  const reqNoBg = await performDeepSeekRequest({ path: '/api/v0/chat/completion', method: 'POST', body: '{}' });
  assert.equal(reqNoBg.ok, false);
  assert.equal(reqNoBg.needLogin, true);
  assert.equal(noBgMock.createdTabs.length, 0);

  // 关闭 deepseekCookieSync 后跳过 Cookie 兜底，清空会话规则并使用 credentials: omit
  const seen = [];
  const noCookieMock = installChromeMock({
    stored: { token: 'tok-only', deviceId: 'dev-1' },
    settings: { cookieCompat: true, deepseekCookieSync: false, deepseekBgTab: false },
    cookies: [
      { name: 'ds_user_token', value: 'cookie-tok', domain: 'chat.deepseek.com', path: '/' },
      { name: 'ds_session_id', value: 'sess-1', domain: 'chat.deepseek.com', path: '/' },
    ],
  });
  assert.equal(await getDeepSeekAuth({ force: true }), null);
  context.mock.method(globalThis, 'fetch', async (url, init) => {
    seen.push({ url, init });
    return new Response('{"code":0,"data":{"biz_code":0,"biz_data":{}}}', {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });
  const okRes = await performDeepSeekRequest({ path: '/api/v0/chat_session/create', method: 'POST', body: '{}' });
  assert.equal(okRes.ok, true);
  assert.equal(seen[0].init.credentials, 'omit');
  assert.equal(noCookieMock.sessionRules.length, 0);
  assert.ok(noCookieMock.ruleUpdates.some((u) => u.addRules.length === 0));
});

test('DeepSeek 后台探测：遇到 chrome-error 立即关闭异常标签', async (context) => {
  const run = probeClock(context);
  const errMock = installChromeMock({
    bgTabUrl: 'chrome-error://chromewebdata/',
    bgTabDelayMs: 10,
  });
  const started = Date.now();
  const errAuth = await run(getDeepSeekAuth({ force: true, allowBackgroundTab: true }));
  assert.equal(errAuth, null);
  assert.ok(Date.now() - started < 400, '遇到 chrome-error:// 应立即结束并关闭标签页');
  assert.equal(errMock.createdTabs.length, 3);
  assert.deepEqual(
    errMock.removedTabs,
    errMock.createdTabs.map((t) => t.id),
  );
});

test('DeepSeek 后台探测：并发写入成功时唤醒等待者并跳过冷却', async (context) => {
  const run = probeClock(context);
  const raceMock = installChromeMock({
    bgTabAuth: null,
    bgTabDelayMs: 40,
  });
  const probe = getDeepSeekAuth({ force: true, allowBackgroundTab: true, maxAttempts: 1 });
  await nextTurn();
  assert.equal(raceMock.createdTabs.length, 1);
  context.mock.timers.tick(15);
  await writeStoredDeepSeekAuth({ token: 'race-token', deviceId: 'dev-r' });
  const raceResult = await run(probe, 0);
  assert.equal(raceMock.removedTabs.length, 1);
  assert.deepEqual(raceResult, { token: 'race-token', deviceId: 'dev-r' });
  const second = await run(getDeepSeekAuth({ force: true, allowBackgroundTab: true, maxAttempts: 1 }));
  assert.equal(second, null);
  assert.equal(raceMock.createdTabs.length, 2, '并发期间已有成功写入时不应被冷却拦截');
});

test('无 tabs 权限时 about:blank 提前 complete 不误关标签，executeScript 提交目标源后成功读出 token', async (context) => {
  const run = probeClock(context);
  const local = {};
  const created = [];
  const removed = [];
  const updatedListeners = new Set();
  let committed = false;

  globalThis.chrome = {
    storage: {
      local: {
        async get(key) {
          return key == null ? { ...local } : { [key]: local[key] };
        },
        async set(val) {
          Object.assign(local, val);
        },
        async remove(key) {
          delete local[key];
        },
      },
    },
    cookies: { async getAll() { return []; } },
    tabs: {
      async query() { return []; },
      async create(opts) {
        const tabId = 901;
        created.push(opts);
        // 模拟无 "tabs" 权限：tabs.create 返回的对象不含 url
        setTimeout(() => {
          for (const fn of updatedListeners) fn(tabId, { status: 'complete' }, { id: tabId, status: 'complete' });
        }, 5);
        setTimeout(() => {
          for (const fn of updatedListeners) fn(tabId, { status: 'loading' }, { id: tabId, status: 'loading' });
        }, 20);
        // 超过 600ms 宽限期才真正到达 /robots.txt
        setTimeout(() => {
          committed = true;
          for (const fn of updatedListeners) fn(tabId, { status: 'complete' }, { id: tabId, status: 'complete' });
        }, 720);
        return { id: tabId, status: 'loading' };
      },
      async remove(tabId) {
        removed.push(tabId);
      },
      async sendMessage() {
        throw new Error('no receiver on about:blank');
      },
      onUpdated: {
        addListener(fn) { updatedListeners.add(fn); },
        removeListener(fn) { updatedListeners.delete(fn); },
      },
      onRemoved: {
        addListener() {},
        removeListener() {},
      },
    },
    scripting: {
      async executeScript() {
        if (!committed) throw new Error('Cannot access contents of url');
        return [{ result: { origin, token: 'edge-late-token', deviceId: 'edge-dev-1' } }];
      },
    },
  };

  const auth = await run(getDeepSeekAuth({ force: true, allowBackgroundTab: true }));
  assert.deepEqual(auth, { token: 'edge-late-token', deviceId: 'edge-dev-1' });
  assert.equal(created.length, 1);
  assert.equal(created[0].url, DEEPSEEK_BG_PROBE_URL);
  assert.deepEqual(removed, [901]);
});

test('主探测路径未到达目标源时降级一次首页 URL；checkDeepSeekAuthStatus 实测并脱敏回报状态', async (context) => {
  const run = probeClock(context);
  const local = {};
  const created = [];
  const removed = [];
  const updatedListeners = new Set();
  let nextId = 500;

  globalThis.chrome = {
    storage: {
      local: {
        async get(key) { return key == null ? { ...local } : { [key]: local[key] }; },
        async set(val) { Object.assign(local, val); },
        async remove(key) { delete local[key]; },
      },
    },
    runtime: { id: 'test-ext-id' },
    cookies: { async getAll() { return []; } },
    declarativeNetRequest: { async updateSessionRules() {} },
    tabs: {
      async query() { return []; },
      async create(opts) {
        const id = nextId++;
        created.push(opts.url);
        const isRoot = opts.url === `${origin}/`;
        // 主探测被跳转到其他域导致未到达目标源；仅回退到官网首页时才进入 DEEPSEEK_ORIGIN
        const nextUrl = isRoot ? `${origin}/` : 'https://other.example/redirect';
        setTimeout(() => {
          for (const fn of updatedListeners) {
            fn(id, { status: 'complete', url: nextUrl }, { id, status: 'complete', url: nextUrl });
          }
        }, 10);
        return { id, url: '', status: 'loading' };
      },
      async remove(id) { removed.push(id); },
      async sendMessage(tabId) {
        const idx = tabId - 500;
        if (created[idx] === `${origin}/`) {
          return { origin, token: 'fallback-token', deviceId: 'dev-fb' };
        }
        return {};
      },
      onUpdated: {
        addListener(fn) { updatedListeners.add(fn); },
        removeListener(fn) { updatedListeners.delete(fn); },
      },
      onRemoved: {
        addListener() {},
        removeListener() {},
      },
    },
  };

  context.mock.method(globalThis, 'fetch', async () =>
    new Response(
      JSON.stringify({ code: 0, data: { biz_code: 0, biz_data: { id: 'u1', id_profile: { name: 'Sam5440' } } } }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ),
  );

  const okStatus = await run(checkDeepSeekAuthStatus({ sync: true, verify: true }));
  assert.deepEqual(created, [DEEPSEEK_BG_PROBE_URL, `${origin}/`]);
  assert.equal(removed.length, 2);
  assert.equal(okStatus.loggedIn, true);
  assert.equal(okStatus.synced, true);
  assert.equal(okStatus.verified, true);
  assert.equal(okStatus.account, 'Sam5440');
  assert.doesNotMatch(JSON.stringify(okStatus), /fallback-token|dev-fb/);

  // 服务端返回 code: 40002（Missing Token）时应清理旧缓存并标记 needLogin: true
  context.mock.method(globalThis, 'fetch', async () =>
    new Response(
      JSON.stringify({ code: 40002, msg: 'Missing Token', data: null }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ),
  );
  const expiredStatus = await run(checkDeepSeekAuthStatus({ sync: false, verify: true, force: true }));
  assert.equal(expiredStatus.loggedIn, false);
  assert.equal(expiredStatus.needLogin, true);
  assert.equal(expiredStatus.verified, true);
  assert.equal(local.acDeepSeekAuth, undefined);
});

test('DeepSeek 后台探测：第二次命中后停止重试并报告尝试次数', async (context) => {
  const run = probeClock(context);
  const seenTabIds = new Set();
  const mockHitSecond = installChromeMock({
    bgTabAuth: (tabId) => {
      seenTabIds.add(tabId);
      return seenTabIds.size >= 2 ? { token: 'second-try-token', deviceId: 'dev-2' } : {};
    },
    bgTabDelayMs: 10,
  });
  context.mock.method(globalThis, 'fetch', async () =>
    new Response(
      JSON.stringify({ code: 0, data: { biz_code: 0, biz_data: { id: 'u2', id_profile: { name: 'RetryUser' } } } }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ),
  );
  const retryStatus = await run(checkDeepSeekAuthStatus({ sync: true, verify: true, maxAttempts: 3, timeoutMs: 5000 }));
  assert.equal(retryStatus.loggedIn, true);
  assert.equal(retryStatus.timedOut, false);
  assert.equal(retryStatus.attempts, 2);
  assert.equal(mockHitSecond.createdTabs.length, 2, '第 2 次命中后应立即停止后续重试');
  assert.deepEqual(
    mockHitSecond.removedTabs,
    mockHitSecond.createdTabs.map((t) => t.id),
  );
});

test('DeepSeek 后台探测：页面挂起时按总预算超时且清理全部标签', async (context) => {
  const run = probeClock(context);
  const slowMock = installChromeMock({
    bgTabAuth: null,
    bgTabDelayMs: 5000,
  });
  const started = Date.now();
  const timeoutStatus = await run(checkDeepSeekAuthStatus({
    sync: true,
    verify: true,
    ignoreCooldown: true,
    maxAttempts: 3,
    timeoutMs: 260,
  }), 260);
  const elapsed = Date.now() - started;
  assert.equal(timeoutStatus.loggedIn, false);
  assert.equal(timeoutStatus.timedOut, true);
  assert.equal(elapsed, 260);
  assert.ok(slowMock.createdTabs.length > 0);
  assert.deepEqual(
    slowMock.removedTabs,
    slowMock.createdTabs.map((t) => t.id),
    '超时结束后必须关闭所有临时标签页',
  );
});

test('DeepSeek 后台探测：过期记录刷新时直接回退首页', async (context) => {
  const run = probeClock(context);
  const staleMock = installChromeMock({
    stored: { token: 'stale-tok', deviceId: 'dev-stale' },
    bgTabAuth: (tabId) => {
      const tab = staleMock.createdTabs.find((t) => t.id === tabId);
      if (tab?.url === `${origin}/`) return { token: 'fresh-root-token', deviceId: 'dev-fresh' };
      return { token: 'stale-tok', deviceId: 'dev-stale' };
    },
    bgTabDelayMs: 10,
  });
  context.mock.method(globalThis, 'fetch', async (_url, init) => {
    if (init.headers.authorization === 'Bearer stale-tok') {
      return new Response(JSON.stringify({ code: 40002, msg: 'Missing Token' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(
      JSON.stringify({ code: 0, data: { biz_code: 0, biz_data: { id: 'u3', id_profile: { name: 'FreshUser' } } } }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  });
  const refreshedStatus = await run(checkDeepSeekAuthStatus({ sync: true, verify: true, maxAttempts: 3, timeoutMs: 5000 }));
  assert.equal(refreshedStatus.loggedIn, true);
  assert.equal(refreshedStatus.account, 'FreshUser');
  assert.equal(staleMock.createdTabs[0].url, `${origin}/`, '携带 excludeToken 刷新应直开官网首页');
});
