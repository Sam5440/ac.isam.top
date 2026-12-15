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
  const manual = panel.getByRole('button', { name: '登录兼容设置' });
  const open = panel.getByRole('button', { name: '打开原题网页' });
  await page.goto(`${site}/problems/nowcoder/nc141882pa`);
  await manual.waitFor();
  assert.equal(await isOpen(), false);
  await open.click();
  await waitPopup(true);
  await panel.locator('iframe').waitFor();
  async function openPopupView() {
    const view = await context.newPage();
    await view.goto(popupURL);
    await view.getByRole('button', { name: '同意并开启' }).waitFor();
    return view;
  }
  const first = await openPopupView();
  for (const colorScheme of ['light', 'dark']) {
    await first.emulateMedia({ colorScheme });
    await first.locator('body').screenshot({ path: `dist/edge-store/v203-popup-${colorScheme}.png` });
  }
  await first.getByRole('checkbox', { name: '不再自动提醒' }).check();
  await first.getByRole('button', { name: '暂不开启' }).click();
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
  const second = await openPopupView();
  assert.equal(await second.getByRole('checkbox').isChecked(), true);
  await second.getByRole('button', { name: '同意并开启' }).click();
  await page.bringToFront();
  const sync = panel.getByRole('button', { name: '同步登录态' });
  await sync.waitFor();
  await page.reload();
  await sync.waitFor();
  await open.click();
  await page.waitForTimeout(500);
  assert.equal(await isOpen(), false);
  const settings = await context.newPage();
  await settings.goto(popupURL);
  await settings.getByRole('button', { name: '关闭登录兼容' }).click();
  await manual.waitFor();
  console.log('商店包首次提示、跳过、静音、手动重开、确认、刷新记忆和关闭通过');
} finally {
  await context.unrouteAll({ behavior: 'wait' });
  await context.close();
}
