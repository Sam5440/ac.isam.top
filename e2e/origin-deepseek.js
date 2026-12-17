import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const extension = path.resolve(process.env.EXT_DIR || 'extensions/ac-bridge');
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
});
context.setDefaultTimeout(8000);

const origin = 'https://chat.deepseek.com';
const challenge = {
  algorithm: 'DeepSeekHashV1',
  // H("abc123_1700000000_0")（修改版 Keccak-256），难度 1 时答案为 0
  challenge: 'f93426a6aff4a3905caaba5eac6f475ff24d0dd28d39c57501ed6c39a7216ce7',
  salt: 'abc123',
  signature: 'sig-test',
  difficulty: 1,
  expire_at: 1700000000,
  target_path: '/api/v0/chat/completion',
};
const sse = [
  `event: ready\ndata: ${JSON.stringify({ request_message_id: 10, response_message_id: 11, model_type: 'default' })}\n\n`,
  `data: ${JSON.stringify({ v: { response: { message_id: 11, parent_id: 10, role: 'ASSISTANT', status: 'WIP', fragments: [{ id: 1, type: 'THINK', content: '思考片段' }] } } })}\n\n`,
  `data: ${JSON.stringify({ p: 'response/fragments', o: 'APPEND', v: [{ id: 2, type: 'RESPONSE', content: '扩展代理回答' }] })}\n\n`,
  `event: title\ndata: ${JSON.stringify({ content: '代理测试' })}\n\n`,
  `data: ${JSON.stringify({ p: 'response/status', o: 'SET', v: 'FINISHED' })}\n\n`,
  `event: close\ndata: ${JSON.stringify({ click_behavior: 'none', auto_resume: false })}\n\n`,
].join('');
const seen = [];
let slowPending = null;
let deepseekLoggedIn = true;

try {
  await context.route(`${origin}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.resourceType() === 'document') {
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: deepseekLoggedIn
          ? `<html><body>DeepSeek mock<script>
              localStorage.setItem('deepseek-device-id:chat', 'device-e2e');
              localStorage.setItem('userToken', ${JSON.stringify(JSON.stringify({ value: 'e2e-token' }))});
              document.cookie = 'ds_session_id=e2e-session; path=/';
              document.cookie = 'aws-waf-token=e2e-waf-ignore; path=/';
            </script></body></html>`
          : `<html><body>DeepSeek mock logged out<script>
              localStorage.removeItem('userToken');
              document.cookie = 'ds_session_id=e2e-session; path=/';
              document.cookie = 'aws-waf-token=e2e-waf-ignore; path=/';
            </script></body></html>`,
      });
    }
    const entry = {
      path: url.pathname,
      method: request.method(),
      headers: request.headers(),
      body: request.postData() ? JSON.parse(request.postData()) : null,
    };
    seen.push(entry);
    if (url.pathname === '/api/v0/chat/create_pow_challenge') {
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ code: 0, data: { biz_code: 0, biz_data: { challenge } } }) });
    }
    if (url.pathname === '/api/v0/chat/completion') {
      if (entry.body?.prompt === '停止我') {
        slowPending = entry;
        await new Promise((resolve) => setTimeout(resolve, 800));
        return route.fulfill({ contentType: 'application/json', body: '{"code":0}' }).catch(() => {});
      }
      return route.fulfill({ contentType: 'text/event-stream; charset=utf-8', body: sse });
    }
    if (url.pathname === '/api/v0/users/current') {
      if (deepseekLoggedIn) {
        return route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({
            code: 0,
            data: { biz_code: 0, biz_data: { id: 'e2e-user', id_profile: { name: 'E2EUser' } } },
          }),
        });
      }
      return route.fulfill({ status: 401, contentType: 'application/json', body: '{"code":401}' });
    }
    return route.fulfill({ contentType: 'application/json', body: '{"code":0,"data":{"biz_code":0,"biz_data":{}}}' });
  });

  // 打开已登录的官网标签页，让 content-deepseek.js 把 userToken / deviceId 同步给扩展
  const deepseekPage = await context.newPage();
  await deepseekPage.goto(`${origin}/`, { waitUntil: 'load' });
  await deepseekPage.waitForTimeout(400);

  const page = context.pages().find((item) => item !== deepseekPage) || (await context.newPage());
  await page.goto(`${base}/guide`, { waitUntil: 'domcontentloaded' });
  const ready = await page.evaluate(() => new Promise((resolve) => {
    const fn = (event) => {
      if (event.data?.ns !== 'ac-bridge' || event.data.type !== 'READY') return;
      window.removeEventListener('message', fn);
      resolve(event.data.payload);
    };
    window.addEventListener('message', fn);
    window.postMessage({ ns: 'ac-bridge', v: 1, type: 'HELLO', payload: {} }, location.origin);
    setTimeout(() => resolve(null), 3000);
  }));
  assert.ok(ready, '扩展应回报 READY');
  assert.equal(ready.cookieCompat, true, '新扩展应默认开启 OJ Cookie 兼容');
  assert.equal(ready.deepseekCookieSync, true, '新扩展应默认开启 DeepSeek Cookie 读取');
  assert.equal(ready.deepseekBgTab, true, '新扩展应默认开启 DeepSeek 后台静默读取');
  assert.ok(ready.caps.includes('DEEPSEEK_API'), '新扩展应声明 DEEPSEEK_API 能力');
  assert.ok(ready.caps.includes('AUTH_STATUS'), '新扩展应声明 AUTH_STATUS 能力');
  assert.equal(ready.caps.includes('DEEPSEEK_TXT'), false);
  assert.equal(ready.caps.includes('DEEPSEEK_SPLIT'), false);

  // 后台应注册 chat.deepseek.com 的 Origin/Referer 规则（浏览器 fetch 不允许手动设置 Referer）
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  let deepseekRule = null;
  for (let i = 0; i < 20 && !deepseekRule; i += 1) {
    const rules = await worker.evaluate(async () => chrome.declarativeNetRequest.getDynamicRules());
    deepseekRule = rules.find((rule) => rule.condition?.requestDomains?.includes('chat.deepseek.com')) || null;
    if (!deepseekRule) await page.waitForTimeout(100);
  }
  assert.ok(deepseekRule, '应存在 chat.deepseek.com 的动态请求头规则');
  assert.ok(deepseekRule.action.requestHeaders.some((item) => item.header === 'referer' && item.value === `${origin}/`));
  assert.deepEqual(deepseekRule.condition.initiatorDomains, [ready.extensionId || deepseekRule.condition.initiatorDomains[0]]);

  // 直接在页面里走桥消息，验证扩展原语：PoW、会话、ACK/SSE 流式推送与请求头
  const call = (payload) => page.evaluate(({ payload, origin: apiOrigin }) => new Promise((resolve) => {
    const id = `e2e-${Math.random().toString(36).slice(2)}`;
    const chunks = [];
    let acked = 0;
    const fn = (event) => {
      if (event.data?.ns !== 'ac-bridge') return;
      if (event.data.type === 'DEEPSEEK_ACK' && event.data.payload?.id === id) {
        acked += 1;
        return;
      }
      if (event.data.type === 'DEEPSEEK_CHUNK' && event.data.payload?.id === id) {
        chunks.push(event.data.payload.text);
        return;
      }
      if (event.data.type !== 'RESPONSE' || event.data.id !== id) return;
      window.removeEventListener('message', fn);
      resolve({ response: event.data.payload, chunks, acked });
    };
    window.addEventListener('message', fn);
    window.postMessage(
      { ns: 'ac-bridge', v: 1, type: 'DEEPSEEK_API', id, payload: { ...payload, id, headers: payload.headers || {} } },
      apiOrigin,
    );
    setTimeout(() => resolve({ timeout: true, chunks, acked }), 8000);
  }), { payload, origin: new URL(base).origin });

  const powRes = await call({
    path: '/api/v0/chat/create_pow_challenge',
    method: 'POST',
    body: JSON.stringify({ target_path: '/api/v0/chat/completion' }),
    headers: { 'content-type': 'application/json', authorization: 'Bearer forged', cookie: 'evil=1' },
  });
  assert.equal(powRes.response?.ok, true);
  assert.ok(powRes.acked >= 1, '代理请求应立即返回 DEEPSEEK_ACK');
  assert.equal(powRes.chunks.length, 0);
  const powCall = seen.find((item) => item.path === '/api/v0/chat/create_pow_challenge');
  assert.equal(powCall.headers.authorization, 'Bearer e2e-token');
  assert.equal(powCall.headers['x-client-version'], '2.10.2');
  assert.equal(powCall.headers['x-device-id'], 'device-e2e');
  assert.equal(powCall.headers.origin, origin);
  assert.deepEqual(powCall.body, { target_path: '/api/v0/chat/completion' });

  const sessionRes = await call({ path: '/api/v0/chat_session/create', method: 'POST', body: '{}' });
  assert.equal(sessionRes.response?.ok, true);

  const streamRes = await call({
    path: '/api/v0/chat/completion',
    method: 'POST',
    body: JSON.stringify({ prompt: '你好', chat_session_id: 's1', parent_message_id: null, thinking_enabled: true, search_enabled: false }),
    headers: { 'content-type': 'application/json', 'x-ds-pow-response': 'cG93' },
  });
  assert.equal(streamRes.response?.ok, true);
  assert.ok(streamRes.acked >= 1, '流式代理请求应推送 DEEPSEEK_ACK');
  assert.equal(streamRes.response.data.headers['content-type'].includes('event-stream'), true);
  assert.equal(streamRes.response.data.text, sse);
  assert.ok(streamRes.chunks.length >= 1, '流式回复应通过 DEEPSEEK_CHUNK 推送累计文本');
  assert.equal(streamRes.chunks.at(-1), sse);
  const streamCall = seen.find((item) => item.path === '/api/v0/chat/completion');
  assert.equal(streamCall.headers['x-ds-pow-response'], 'cG93');
  assert.equal(streamCall.headers['x-client-bundle-id'], 'com.deepseek.chat');
  assert.equal(streamCall.body.thinking_enabled, true);

  // 停止生成：上游挂起时发送 DEEPSEEK_ABORT，代理应立即返回中止结果
  const aborted = await page.evaluate(({ origin: apiOrigin }) => new Promise((resolve) => {
    const id = 'abort-e2e';
    const started = Date.now();
    const fn = (event) => {
      if (event.data?.ns !== 'ac-bridge' || event.data.type !== 'RESPONSE' || event.data.id !== id) return;
      window.removeEventListener('message', fn);
      resolve({ payload: event.data.payload, elapsed: Date.now() - started });
    };
    window.addEventListener('message', fn);
    window.postMessage(
      { ns: 'ac-bridge', v: 1, type: 'DEEPSEEK_API', id, payload: { id, path: '/api/v0/chat/completion', method: 'POST', body: JSON.stringify({ prompt: '停止我' }), headers: { 'content-type': 'application/json' } } },
      apiOrigin,
    );
    setTimeout(() => {
      window.postMessage({ ns: 'ac-bridge', v: 1, type: 'DEEPSEEK_ABORT', payload: { id } }, apiOrigin);
    }, 120);
    setTimeout(() => resolve({ timeout: true }), 4000);
  }), { origin: new URL(base).origin });
  assert.equal(aborted.timeout, undefined, '中止后应尽快返回');
  assert.equal(aborted.payload?.ok, false);
  assert.ok(aborted.payload?.aborted || /停止/.test(aborted.payload?.error || ''));
  assert.ok(aborted.elapsed < 3000, '中止应立即生效而不是等待上游结束');
  assert.ok(slowPending, '挂起请求应已到达扩展代理');

  // 白名单与参数校验
  const rejected = await call({ path: 'https://evil.example/api/v0/x', method: 'GET' });
  assert.equal(rejected.response?.ok, false);
  assert.match(rejected.response.error, /白名单/);
  const badMethod = await call({ path: '/api/v0/chat/completion', method: 'DELETE' });
  assert.equal(badMethod.response?.ok, false);

  // 扩展弹窗与选项页：验证 DeepSeek 状态显示、清除缓存与手动从官网标签页同步
  const popupPage = await context.newPage();
  await popupPage.goto(new URL('/popup.html', worker.url()).href);
  await popupPage.locator('#dsState').filter({ hasText: '已同步登录态' }).waitFor();
  await popupPage.locator('#dsClearBtn').click();
  await popupPage.locator('#dsState').filter({ hasText: '未同步登录态' }).waitFor();
  await popupPage.locator('#dsSyncBtn').click();
  await popupPage.locator('#dsState').filter({ hasText: '已同步登录态' }).waitFor();
  await popupPage.close();

  const optionsPage = await context.newPage();
  await optionsPage.goto(new URL('/options.html', worker.url()).href);
  await optionsPage.locator('#dsStatusBadge').filter({ hasText: '已同步' }).waitFor();
  assert.equal(await optionsPage.locator('#deepseekCookieSync').isChecked(), true);
  assert.equal(await optionsPage.locator('#deepseekBgTab').isChecked(), true);
  await optionsPage.locator('#dsClearBtn').click();
  await optionsPage.locator('#dsStatusBadge').filter({ hasText: '未同步' }).waitFor();
  await optionsPage.locator('#dsSyncBtn').click();
  await optionsPage.locator('#dsStatusBadge').filter({ hasText: '已同步' }).waitFor();
  await optionsPage.close();

  // 关闭官网标签页后（等待可能仍在收尾的安装期后台探查关闭）：
  await deepseekPage.close();
  for (let i = 0; i < 30; i += 1) {
    if (context.pages().filter((p) => p.url().startsWith(origin)).length === 0) break;
    await page.waitForTimeout(100);
  }
  assert.equal(context.pages().filter((p) => p.url().startsWith(origin)).length, 0);

  // 1) 无官网标签页时，弹窗清除缓存后点「同步 DeepSeek 登录态」应在后台静默读取并关闭临时标签页
  const silentPopup = await context.newPage();
  await silentPopup.goto(new URL('/popup.html', worker.url()).href);
  await silentPopup.locator('#dsState').filter({ hasText: '已同步登录态' }).waitFor();
  await silentPopup.locator('#dsClearBtn').click();
  await silentPopup.locator('#dsState').filter({ hasText: '未同步登录态' }).waitFor();
  await silentPopup.locator('#dsSyncBtn').click();
  await silentPopup.locator('#dsState').filter({ hasText: '已同步登录态' }).waitFor();
  await silentPopup.close();
  assert.equal(context.pages().filter((p) => p.url().startsWith(origin)).length, 0, '手动后台读取后应立即关闭临时标签页');

  // 2) 清缓存且无官网标签页时，直接发起 DEEPSEEK_API 请求应自动后台读取登录态并成功，且无残留标签页
  await worker.evaluate(() => chrome.storage.local.remove('acDeepSeekAuth'));
  const silentApi = await call({ path: '/api/v0/chat_session/create', method: 'POST', body: '{}' });
  assert.equal(silentApi.response?.ok, true, '无缓存且无官网标签页时应自动后台静默读取登录态并请求成功');
  assert.equal(context.pages().filter((p) => p.url().startsWith(origin)).length, 0, '自动后台读取后不应残留官网标签页');

  // 2b) 在选项页关闭「自动后台静默打开 DeepSeek 读取登录态」后，无缓存且无官网标签页时不打开后台标签并返回 needLogin
  const toggleOffOptions = await context.newPage();
  await toggleOffOptions.goto(new URL('/options.html', worker.url()).href);
  await toggleOffOptions.locator('#deepseekBgTab').uncheck();
  await toggleOffOptions.locator('#dsMsg').filter({ hasText: '已保存' }).waitFor();
  await toggleOffOptions.close();

  await worker.evaluate(() => chrome.storage.local.remove('acDeepSeekAuth'));
  const bgDisabledRes = await call({ path: '/api/v0/chat_session/create', method: 'POST', body: '{}' });
  assert.equal(bgDisabledRes.response?.ok, false);
  assert.equal(bgDisabledRes.response?.needLogin, true);
  assert.equal(context.pages().filter((p) => p.url().startsWith(origin)).length, 0, '关闭后台静默同步后不应打开临时标签页');

  const toggleOnOptions = await context.newPage();
  await toggleOnOptions.goto(new URL('/options.html', worker.url()).href);
  await toggleOnOptions.locator('#deepseekBgTab').check();
  await toggleOnOptions.locator('#dsMsg').filter({ hasText: '已保存' }).waitFor();
  await toggleOnOptions.close();

  const bgReenabledRes = await call({ path: '/api/v0/chat_session/create', method: 'POST', body: '{}' });
  assert.equal(bgReenabledRes.response?.ok, true, '重新开启后台静默同步后应自动读取成功');
  assert.equal(context.pages().filter((p) => p.url().startsWith(origin)).length, 0);

  // 2c) 清缓存且无官网标签页时，直接打开右下角 AI 对话应自动后台静默同步并显示 DeepSeek 登录态已同步
  await worker.evaluate(() => chrome.storage.local.remove('acDeepSeekAuth'));
  const chatPage = await context.newPage();
  await chatPage.goto(`${base}/problems/atcoder/arc234_b`, { waitUntil: 'domcontentloaded' });
  await chatPage.getByRole('button', { name: 'AI 对话', exact: true }).click();
  const chatDialog = chatPage.getByRole('dialog', { name: 'AI 对话', exact: true });
  const authBar = chatDialog.locator('[data-deepseek-auth-bar="true"]');
  await authBar.filter({ hasText: 'DeepSeek 登录态已同步' }).waitFor({ timeout: 15000 });
  assert.match(await authBar.innerText(), /E2EUser/);
  for (let i = 0; i < 20; i += 1) {
    if (context.pages().filter((p) => p.url().startsWith(origin)).length === 0) break;
    await page.waitForTimeout(100);
  }
  assert.equal(context.pages().filter((p) => p.url().startsWith(origin)).length, 0, 'AI 对话自动同步后不应残留 DeepSeek 标签页');
  await chatPage.close();

  // 3) 模拟官网已退出登录：401 后后台探查确认未登录、清理缓存并关闭临时标签页，后续请求提示需要登录且不误认 aws-waf-token
  deepseekLoggedIn = false;
  const logoutTab = await context.newPage();
  await logoutTab.goto(`${origin}/`, { waitUntil: 'load' });
  await logoutTab.close();
  await worker.evaluate(() => chrome.storage.local.set({
    acDeepSeekAuth: { token: 'e2e-token', deviceId: 'device-e2e', savedAt: Date.now() },
  }));
  const unauthorized = await call({ path: '/api/v0/users/current', method: 'GET' });
  assert.equal(unauthorized.response?.ok, true);
  assert.equal(unauthorized.response.data.status, 401);
  assert.equal(context.pages().filter((p) => p.url().startsWith(origin)).length, 0, '未登录探查后应关闭临时标签页');
  const afterLogout = await call({ path: '/api/v0/chat_session/create', method: 'POST', body: '{}' });
  assert.equal(afterLogout.response?.ok, false);
  assert.equal(afterLogout.response?.needLogin, true);
  assert.match(afterLogout.response.error, /chat\.deepseek\.com/);
  assert.equal(context.pages().filter((p) => p.url().startsWith(origin)).length, 0);

  // 3b) 已退出登录时，打开右下角 AI 对话：先静默尝试 3 次（/robots.txt 与 /），失败后在当天未打开过官网时自动弹出登录引导弹窗
  await worker.evaluate(() => {
    self.__e2eOrigTabsCreate = self.__e2eOrigTabsCreate || chrome.tabs.create.bind(chrome.tabs);
    self.__e2eBgUrls = [];
    self.__e2eHangBgTabs = false;
    chrome.tabs.create = async (opts, ...rest) => {
      self.__e2eBgUrls.push(opts?.url || '');
      const nextOpts = self.__e2eHangBgTabs ? { ...opts, url: 'about:blank' } : opts;
      return self.__e2eOrigTabsCreate(nextOpts, ...rest);
    };
  });
  const chatPageLoggedOut = await context.newPage();
  await chatPageLoggedOut.goto(`${base}/problems/atcoder/arc234_b`, { waitUntil: 'domcontentloaded' });
  await chatPageLoggedOut.getByRole('button', { name: 'AI 对话', exact: true }).click();
  const loggedOutDialog = chatPageLoggedOut.getByRole('dialog', { name: 'AI 对话', exact: true });
  const loggedOutBar = loggedOutDialog.locator('[data-deepseek-auth-bar="true"]');
  await loggedOutBar.filter({ hasText: '未同步 DeepSeek 登录态' }).waitFor({ timeout: 15000 });
  const attemptedPaths = await worker.evaluate(() =>
    (self.__e2eBgUrls || []).map((u) => {
      try {
        return new URL(u).pathname;
      } catch {
        return u;
      }
    }),
  );
  assert.deepEqual(attemptedPaths, ['/robots.txt', '/', '/'], '未登录时打开 AI 对话应静默尝试 3 次');
  assert.equal(context.pages().filter((p) => p.url().startsWith(origin)).length, 0, '3 次重试后不应残留官网标签页');

  const loginModal = loggedOutDialog.locator('[data-deepseek-login-modal="true"]');
  await loginModal.waitFor({ state: 'visible', timeout: 5000 });
  assert.equal(await loginModal.getAttribute('data-deepseek-login-reason'), 'failed');
  const confirmLink = loginModal.locator('a[data-deepseek-login-confirm="true"]');
  assert.equal(await confirmLink.getAttribute('href'), `${origin}/`);

  const [openedOfficialPage] = await Promise.all([
    context.waitForEvent('page', { timeout: 5000 }),
    confirmLink.click(),
  ]);
  await openedOfficialPage.waitForLoadState('domcontentloaded').catch(() => {});
  assert.equal(openedOfficialPage.url(), `${origin}/`);
  await openedOfficialPage.close();
  await loginModal.waitFor({ state: 'hidden', timeout: 5000 });

  const openedDay = await chatPageLoggedOut.evaluate(() => localStorage.getItem('ac-deepseek-opened-day-v1'));
  assert.match(openedDay || '', /^\d{4}-\d{2}-\d{2}$/, '点击登录跳转后应记录当天日期');

  const loginLink = loggedOutBar.locator('a[data-deepseek-login-link="true"]');
  await loginLink.waitFor({ state: 'visible', timeout: 5000 });
  assert.equal(await loginLink.getAttribute('href'), `${origin}/`);

  // 当天再次打开 AI 对话时，仍显示未同步状态栏，但不再自动弹出登录引导弹窗
  await loggedOutDialog.getByRole('button', { name: '关闭', exact: true }).click();
  await chatPageLoggedOut.getByRole('button', { name: 'AI 对话', exact: true }).click();
  await loggedOutDialog.locator('[data-deepseek-auth-bar="true"]').filter({ hasText: '未同步 DeepSeek 登录态' }).waitFor({ timeout: 15000 });
  assert.equal(await loggedOutDialog.locator('[data-deepseek-login-modal="true"]').count(), 0, '当天已主动打开过 DeepSeek 后不应重复弹窗');
  await chatPageLoggedOut.close();

  // 3c) 超过 10 秒超时：挂起后台标签页使其无法到达目标源，应在 10 秒左右结束探测、关闭临时标签页并弹出超时引导弹窗
  await worker.evaluate(() => {
    self.__e2eBgUrls = [];
    self.__e2eHangBgTabs = true;
  });
  context.setDefaultTimeout(18000);
  const chatPageTimeout = await context.newPage();
  await chatPageTimeout.goto(`${base}/problems/atcoder/arc234_b`, { waitUntil: 'domcontentloaded' });
  await chatPageTimeout.evaluate(() => localStorage.removeItem('ac-deepseek-opened-day-v1'));
  const timeoutStarted = Date.now();
  await chatPageTimeout.getByRole('button', { name: 'AI 对话', exact: true }).click();
  const timeoutDialog = chatPageTimeout.getByRole('dialog', { name: 'AI 对话', exact: true });
  const timeoutModal = timeoutDialog.locator('[data-deepseek-login-modal="true"][data-deepseek-login-reason="timeout"]');
  await timeoutModal.waitFor({ state: 'visible', timeout: 15000 });
  const timeoutElapsed = Date.now() - timeoutStarted;
  assert.ok(timeoutElapsed >= 9000 && timeoutElapsed < 14500, `应在约 10 秒超时后弹出提示（实际 ${timeoutElapsed}ms）`);
  await timeoutDialog.locator('[data-deepseek-auth-bar="true"]').filter({ hasText: '同步超过 10 秒超时' }).waitFor({ timeout: 5000 });
  for (let i = 0; i < 20; i += 1) {
    if (context.pages().filter((p) => p.url().startsWith(origin) || p.url() === 'about:blank').length === 0) break;
    await page.waitForTimeout(100);
  }
  assert.equal(context.pages().filter((p) => p.url().startsWith(origin) || p.url() === 'about:blank').length, 0, '超时中止后不应残留临时标签页');
  await worker.evaluate(() => {
    if (self.__e2eOrigTabsCreate) chrome.tabs.create = self.__e2eOrigTabsCreate;
  });
  await chatPageTimeout.close();

  // 不应打开任何新窗口或 iframe；扩展代理完全不依赖 DeepSeek 原生分屏
  assert.equal(await page.locator('iframe').count(), 0);

  console.log('DeepSeek 扩展代理：登录态同步、后台静默标签页读取、PoW/请求头、SSE 流式推送、停止生成、白名单与 401 清理通过');
} finally {
  await context.close();
}
