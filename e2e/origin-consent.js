import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';

const extension = path.resolve('dist/edge-store/unpacked');
const site = 'https://ac.yslsy.top';
const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium', headless: true,
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  viewport: { width: 1280, height: 800 },
});

try {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const page = context.pages()[0];
  const popupURL = new URL('/popup.html', worker.url()).href;
  const optionsURL = new URL('/options.html', worker.url()).href;
  const isOpen = () => worker.evaluate(async () => (await chrome.runtime.getContexts({ contextTypes: ['POPUP'] })).length > 0);
  async function waitPopup(open) {
    for (let attempt = 0; attempt < 50; attempt++) {
      if (await isOpen() === open) return;
      await page.waitForTimeout(100);
    }
    assert.fail(open ? '扩展确认弹窗未打开' : '扩展确认弹窗未关闭');
  }
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === site) {
      if (url.pathname.startsWith('/language-services/')) return route.abort();
      const response = await route.fetch({ url: `${base}${url.pathname}${url.search}` });
      return route.fulfill({ response });
    }
    if (url.protocol === 'chrome-extension:') return route.continue();
    return route.abort();
  });
  const panel = page.locator('#origin-embed-panel');
  const sync = panel.getByRole('button', { name: '同步登录态' });
  const manual = panel.getByRole('button', { name: '登录兼容设置' });
  const open = panel.getByRole('button', { name: '打开原题网页' });

  // 1. 商店包默认已开启全站同步：首次进入直接显示「同步登录态」，点「打开原题网页」直接加载不弹确认窗
  await page.goto(`${site}/problems/nowcoder/nc141882pa`);
  await sync.waitFor();
  assert.equal(await isOpen(), false);
  await open.click();
  await panel.locator('iframe').waitFor();
  await page.waitForTimeout(400);
  assert.equal(await isOpen(), false, '默认开启 Cookie 兼容时点打开原题网页不应弹确认窗');

  // 2. 打开扩展弹窗确认默认开启状态（拍摄亮/暗截图），并验证主动关闭登录兼容
  const first = await context.newPage();
  await first.goto(popupURL);
  await first.getByRole('button', { name: '关闭登录兼容' }).waitFor();
  for (const colorScheme of ['light', 'dark']) {
    await first.emulateMedia({ colorScheme });
    await first.locator('body').screenshot({ path: `dist/edge-store/v260-popup-${colorScheme}.png` });
  }
  await first.getByRole('button', { name: '关闭登录兼容' }).click();
  await first.getByRole('button', { name: '同意并开启' }).waitFor();
  await first.close();
  await page.bringToFront();
  await manual.waitFor();

  // 3. 在主动关闭兼容后：验证首次提示、暂不开启与不再自动提醒、手动重开、重新开启并刷新记忆
  await page.reload();
  await manual.waitFor();
  await open.click();
  await waitPopup(true);
  await panel.locator('iframe').waitFor();

  async function openConsentView() {
    const view = await context.newPage();
    await view.goto(popupURL);
    await view.getByRole('button', { name: '同意并开启' }).waitFor();
    return view;
  }
  const second = await openConsentView();
  await second.getByRole('checkbox', { name: '不再自动提醒' }).check();
  await second.getByRole('button', { name: '暂不开启' }).click();
  await page.bringToFront();
  await waitPopup(false);
  assert.equal(await worker.evaluate(async () => (await chrome.storage.local.get('hideLoginPrompt')).hideLoginPrompt), true);
  await worker.evaluate(() => chrome.storage.session.clear());
  await page.reload();
  await manual.waitFor();
  await open.click();
  await page.waitForTimeout(500);
  assert.equal(await isOpen(), false);
  await manual.click();
  await waitPopup(true);
  const third = await openConsentView();
  assert.equal(await third.getByRole('checkbox').isChecked(), true);
  await third.getByRole('button', { name: '同意并开启' }).click();
  await page.bringToFront();
  await sync.waitFor();
  await page.reload();
  await sync.waitFor();

  // 4. 校验扩展选项页默认全开状态与 DeepSeek 开关可独立关闭并持久化
  const opts = await context.newPage();
  await opts.goto(optionsURL);
  await opts.locator('#globalCookie').waitFor();
  assert.equal(await opts.locator('#globalCookie').isChecked(), true);
  assert.equal(await opts.locator('#deepseekCookieSync').isChecked(), true);
  assert.equal(await opts.locator('#deepseekBgTab').isChecked(), true);
  await opts.locator('#deepseekBgTab').uncheck();
  await opts.locator('#dsMsg').filter({ hasText: '已保存' }).waitFor();
  assert.equal(
    await worker.evaluate(async () => (await chrome.storage.local.get('acBridgeSettings')).acBridgeSettings?.deepseekBgTab),
    false,
  );
  await opts.locator('#deepseekBgTab').check();
  await opts.locator('#dsMsg').filter({ hasText: '已保存' }).waitFor();
  assert.equal(
    await worker.evaluate(async () => (await chrome.storage.local.get('acBridgeSettings')).acBridgeSettings?.deepseekBgTab),
    true,
  );
  await opts.close();

  console.log('商店包默认开启全站兼容、弹窗关闭/重开/静音与选项页 DeepSeek 开关持久化通过');
} finally {
  await context.unrouteAll({ behavior: 'wait' });
  await context.close();
}
