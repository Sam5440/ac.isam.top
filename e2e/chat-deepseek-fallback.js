import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { LATEST_EXTENSION_VERSION } from '../lib/origin-bridge.mjs';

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
  await page.goto(`${base.origin}/problems/atcoder/arc234_b`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'AI 对话', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'AI 对话', exact: true });
  const button = (name) => panel.getByRole('button', { name, exact: true });
  const status = (text) => panel.getByRole('status').filter({ hasText: text }).waitFor({ timeout: 6000 });
  const bridge = (type, payload) => page.evaluate(({ type, payload }) => {
    window.postMessage({ ns: 'ac-bridge', v: 1, type, payload }, location.origin);
  }, { type, payload });

  // 默认来源为 DeepSeek：未安装扩展时显示安装入口，不打开分屏或 iframe
  await panel.getByRole('button', { name: 'DeepSeek', exact: true }).waitFor();
  assert.equal(await panel.getByRole('button', { name: 'DeepSeek', exact: true }).getAttribute('aria-pressed'), 'true');
  await status('请先安装浏览器扩展');
  assert.deepEqual(navigations, []);
  assert.equal(await panel.locator('iframe').count(), 0);
  await panel.locator('[data-ext-store-link]').waitFor();
  await panel.locator('[data-ext-download-link]').waitFor();
  assert.equal(await panel.getByText('也可以点顶部「站内 AI」使用自己的 API 服务商。').count(), 1);

  // 旧扩展（没有 DEEPSEEK_API 能力）提示更新并给出变更与版本对比
  await bridge('READY', { version: '2.2.0', caps: ['frame', 'fetch', 'DEEPSEEK_TXT', 'DEEPSEEK_SPLIT'] });
  await status('请更新浏览器扩展');
  const gateText = await panel.getByRole('status').locator('..').innerText();
  assert.match(gateText, /已安装 v2\.2\.0/);
  assert.match(gateText, new RegExp(`v${LATEST_EXTENSION_VERSION.replace(/\./g, '\\.')}`));
  await panel.locator('[data-ext-download-link]').waitFor();

  // 新版扩展就绪后进入与站内 AI 一致的对话界面
  await bridge('READY', { version: LATEST_EXTENSION_VERSION, caps: ['frame', 'fetch', 'DEEPSEEK_API'] });
  await panel.getByPlaceholder('向 DeepSeek 提问…').waitFor();
  assert.equal(await panel.locator('[data-ext-store-link]').count(), 0);
  assert.equal(await button('发送').count(), 1);
  const modelButton = panel.getByRole('button', { name: '选择模型' });
  assert.match(await modelButton.innerText(), /DeepSeek 快速模式/);
  assert.equal(await panel.locator('a[href="https://chat.deepseek.com/"]').count(), 1);
  assert.equal(await panel.getByRole('button', { name: '思考强度', exact: true }).count(), 0);
  assert.equal(await panel.getByText('经扩展代理', { exact: true }).count(), 1);
  assert.equal(await panel.locator('iframe').count(), 0);
  assert.equal(await panel.evaluate((element) => element.scrollWidth - element.clientWidth), 0);

  // 切到站内 AI（未配置服务商）与切回 DeepSeek
  await button('站内 AI').click();
  await panel.getByPlaceholder('向 AI 提问…').waitFor();
  assert.equal(await panel.getByLabel('向 AI 提问').isDisabled(), true);
  await panel.getByRole('button', { name: 'DeepSeek 网页', exact: true }).click();
  await panel.getByPlaceholder('向 DeepSeek 提问…').waitFor();
  assert.equal(await panel.getByLabel('向 AI 提问').isDisabled(), false);

  // 切换来源会写回设置（默认来源可在设置页调整）
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('stmt-settings-v1')));
  assert.equal(stored.chat.source, 'deepseek');
  assert.equal(context.pages().length, 1);
  assert.deepEqual(navigations, []);
  console.log('DeepSeek 320px 默认来源、无扩展提示、旧扩展更新、就绪界面与站内切换通过');
} finally {
  await browser.close();
}
