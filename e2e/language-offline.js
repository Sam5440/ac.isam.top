import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { CLANGD_ASSETS, CLANGD_WORKER_URL } from '../lib/compiler/clangd-engine.mjs';
import { PYRIGHT_WORKER_URL } from '../lib/compiler/pyright-engine.mjs';

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:3000');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname));
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ baseURL: base.origin, viewport: { width: 1600, height: 900 } });
  await context.route('**/*', (route) => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
  const page = await context.newPage();
  const errors = [];
  const workers = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('worker', (worker) => {
    const path = new URL(worker.url()).pathname;
    if (path.startsWith('/language-services/')) workers.push(path);
  });
  await page.goto('/settings#coding', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated');
  const download = page.getByRole('button', { name: '下载离线资源', exact: true });
  await download.nth(1).waitFor();
  for (let index = 0; index < 2; index++) {
    await download.first().click();
    await page.getByText('已缓存', { exact: true }).nth(index).waitFor({ timeout: 60000 });
  }
  const assets = [...CLANGD_ASSETS, PYRIGHT_WORKER_URL];
  const missing = await page.evaluate(async (paths) => {
    const cache = await caches.open('ac-runtime');
    const stored = new Set((await cache.keys()).map((request) => new URL(request.url).pathname));
    return paths.filter((path) => !stored.has(path));
  }, assets);
  assert.deepEqual(missing, []);

  await page.evaluate(() => localStorage.setItem('ysc-cp-settings-v1', JSON.stringify({ autoCheck: false })));
  await page.goto('/ide', { waitUntil: 'networkidle' });
  const waitForEditor = (language) => page.waitForFunction((lang) =>
    window.__ysMonaco?.editor.getModel()?.getLanguageId() === lang, language);
  await waitForEditor('cpp');
  assert.deepEqual(workers, []);
  await page.evaluate(() => localStorage.removeItem('ysc-cp-settings-v1'));
  await context.setOffline(true);
  const response = await page.reload({ waitUntil: 'domcontentloaded' });
  assert.equal(response.status(), 200);
  assert.ok(response.fromServiceWorker());
  assert.equal(await page.evaluate(() => navigator.onLine), false);

  const check = async (language, source, code, name) => {
    await waitForEditor(language);
    await page.evaluate((text) => window.__ysMonaco.editor.setValue(text), code);
    await page.waitForFunction(({ source, name }) => {
      const { monaco, editor } = window.__ysMonaco;
      return monaco.editor.getModelMarkers({ owner: 'compiler', resource: editor.getModel().uri })
        .some((marker) => marker.source === source && marker.message.includes(name));
    }, { source, name }, { timeout: 60000 });
  };
  await check('cpp', 'clangd', '#include <vector>\nint main() { std::vector<int> data; data.offlineMissing(); }', 'offlineMissing');
  await page.locator('aside[aria-label="左侧栏"] [role="tab"]', { hasText: '文件' }).first().click();
  const files = page.locator('[aria-label="文件管理"]');
  await files.getByTitle('新建文件…').click();
  const filename = files.getByRole('textbox', { name: '文件名' });
  await filename.fill('offline.py');
  await filename.press('Enter');
  await check('python', 'BasedPyright', 'import math\nprint(math.offline_missing(42))', 'offline_missing');
  assert.ok(workers.includes(CLANGD_WORKER_URL));
  assert.ok(workers.includes(PYRIGHT_WORKER_URL));
  assert.deepEqual(errors, []);
  console.log('设置页缓存双语言资源、Service Worker 离线刷新 IDE、clangd 与 BasedPyright 断网冷启动及标准库诊断通过');
} finally {
  await browser.close();
}
