import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:3000');
assert.ok(['localhost', '127.0.0.1'].includes(base.hostname), '仅允许本地开发服务');
const extension = path.resolve('extensions/ac-bridge');
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium', headless: true, viewport: { width: 1280, height: 800 },
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
});
const website = 'https://chat.deepseek.com/';
const live = process.env.DEEPSEEK_LIVE === '1';
try {
  const page = context.pages()[0];
  const visits = [];
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.url().startsWith(website)) visits.push(request);
  });
  if (!live) await context.route(website + '**', (route) => route.fulfill({
    headers: { 'Content-Security-Policy': "frame-ancestors 'none'" },
    contentType: 'text/html', body: 'Frame policy test',
  }));
  await page.goto(base.origin + '/problems/atcoder/arc234_b?deepseekEmbed=1', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'AI 对话', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'AI 对话', exact: true });
  const button = (name) => panel.getByRole('button', { name, exact: true });
  assert.equal(visits.length, 0);
  const refused = page.waitForEvent('requestfailed', {
    predicate: (request) => request.url() === website && request.isNavigationRequest(), timeout: 15000,
  }).catch(() => null);
  const response = page.waitForResponse((response) => response.url() === website && response.request().isNavigationRequest());
  await button('DeepSeek').click();
  const frame = panel.locator('iframe[title="DeepSeek 官网内嵌测试"]');
  await frame.waitFor({ timeout: 10000 });
  const result = await response;
  const policy = result.headers()['content-security-policy']?.match(/frame-ancestors[^;]+/i)?.[0];
  console.log(live ? '官网实测' : '模拟响应', result.status(), policy);
  if (!live) assert.equal(policy, "frame-ancestors 'none'");
  assert.equal(await frame.getAttribute('src'), website);
  assert.equal(await panel.locator('[data-ac-deepseek-split]').count(), 0);
  assert.equal(await panel.getByText('自动附加上下文').count(), 0);
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForFunction(() => {
      const dialog = document.querySelector('dialog[aria-label="AI 对话"]');
      const preview = dialog?.querySelector('iframe');
      return dialog && preview && dialog.offsetWidth <= innerWidth && dialog.scrollWidth <= dialog.clientWidth &&
        preview.offsetWidth === dialog.clientWidth && preview.offsetHeight > dialog.clientHeight * 0.75;
    });
  }
  if (policy?.includes("'none'")) {
    const failed = await refused;
    assert.equal(failed?.failure()?.errorText, 'net::ERR_BLOCKED_BY_RESPONSE');
    console.log('浏览器拒绝内嵌', failed.failure().errorText);
  }
  if (live) await panel.screenshot({ path: '/tmp/ac-deepseek-embed-mobile.png' });
  assert.equal(visits.length, 1);
  assert.equal(visits[0].method(), 'GET');
  assert.equal(visits[0].headers().referer, undefined);
  assert.equal(context.pages().length, 1);
  if (!live) {
    const next = page.waitForRequest((request) => request.url() === website && request.isNavigationRequest());
    await button('新建对话').click();
    await next;
    assert.equal(context.pages().length, 1);
    assert.equal(await panel.locator('iframe').count(), 1);
  }
  await button('站内 AI').click();
  await frame.waitFor({ state: 'detached' });
  console.log('本地内嵌入口、桌面和手机尺寸、单页与切换清理通过');
} finally {
  await context.close();
}
