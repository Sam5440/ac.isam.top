import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:3000');
const browser = await chromium.launch({ channel: 'chromium', headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 320, height: 690 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  const navigations = [];
  await context.route('**/*', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === base.origin) return route.continue();
    if (url.origin === 'https://chat.deepseek.com') {
      navigations.push(url.href);
      return route.fulfill({ headers: { 'Content-Security-Policy': "frame-ancestors 'none'" }, contentType: 'text/html', body: 'DeepSeek' });
    }
    return route.abort();
  });
  await page.goto(`${base.origin}/problems/atcoder/arc234_b?deepseekEmbed=0`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'AI 对话', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'AI 对话', exact: true });
  const button = (name) => panel.getByRole('button', { name, exact: true });
  const status = (text) => panel.getByRole('status').filter({ hasText: text }).waitFor({ timeout: 5000 });
  const bridge = (type, payload) => page.evaluate(({ type, payload }) => {
    window.postMessage({ ns: 'ac-bridge', v: 1, type, payload }, location.origin);
  }, { type, payload });
  await button('DeepSeek').click();
  await status('请先安装浏览器扩展');
  assert.deepEqual(navigations, []);
  assert.equal(await panel.locator('iframe').count(), 0);
  await panel.locator('[data-ext-store-link]').waitFor();
  await panel.locator('[data-ext-download-link]').waitFor();
  assert.equal(await panel.locator('a[href*="chat.deepseek.com"]').count(), 0);
  await bridge('READY', { caps: ['DEEPSEEK_TXT', 'DEEPSEEK_DRAFT', 'DEEPSEEK_SPLIT_UNAVAILABLE'] });
  await status('当前浏览器不支持扩展分屏');
  const caps = ['DEEPSEEK_TXT', 'DEEPSEEK_SPLIT', 'DEEPSEEK_DRAFT'];
  for (const missing of caps) {
    await bridge('READY', { version: '99.0.0', caps: caps.filter((cap) => cap !== missing) });
    await status('请更新浏览器扩展');
    assert.equal(await panel.locator('[data-ac-deepseek-popup],[data-ac-deepseek-split]').count(), 0);
    await bridge('READY', { caps });
    await status('扩展已连接');
  }
  const launch = button('打开 DeepSeek 分屏');
  const session = await launch.getAttribute('data-ac-deepseek-split');
  await launch.click();
  await bridge('DEEPSEEK_STATUS', { session, mode: 'split', state: 'conflict' });
  await status('当前分屏已被占用');
  await page.clock.install();
  const retry = button('重新关联');
  const next = await retry.getAttribute('data-ac-deepseek-split');
  assert.notEqual(session, next);
  await retry.click();
  await status('正在打开 DeepSeek 分屏');
  await page.clock.fastForward(11000);
  await status('DeepSeek 分屏尚未响应');
  await bridge('DEEPSEEK_STATUS', { session: next, mode: 'split', state: 'login' });
  await status('请在分屏中登录 DeepSeek');
  await bridge('DEEPSEEK_STATUS', { session: next, mode: 'split', state: 'composer' });
  await status('已关联 DeepSeek 分屏');
  await bridge('DEEPSEEK_STATUS', { session: next, mode: 'split', state: 'staged' });
  assert.equal(await panel.getByRole('status').innerText(), '已关联 DeepSeek 分屏');
  assert.equal(await panel.evaluate((element) => element.scrollWidth - element.clientWidth), 0);
  assert.equal(await panel.locator('iframe').count(), 0);
  assert.equal(await button('下载 TXT').count(), 0);
  assert.equal(context.pages().length, 1);
  assert.deepEqual(navigations, []);
  console.log('DeepSeek 320px 无扩展提示、旧扩展、浏览器不兼容、分屏占用、超时恢复及无弹窗通过');
} finally {
  await browser.close();
}
