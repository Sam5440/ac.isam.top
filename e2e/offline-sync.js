import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:3000');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname));
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ baseURL: base.origin });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await context.route('**/*', (route) => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
  await page.goto('/settings#data', { waitUntil: 'domcontentloaded' });
  const panel = page.getByTestId('offline-cache-section');
  await panel.getByText(/运行中/).waitFor();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await page.evaluate(async () => {
    const cache = await caches.open('compiler-runtime-v1');
    await cache.put('/manual-runtime', new Response('manual'));
  });
  const start = panel.getByRole('button', { name: '同步题库' });
  await panel.getByRole('button', { name: '最近 30 场' }).click();
  await start.click();
  await panel.getByRole('button', { name: '停止' }).click();
  await panel.getByText('已中止同步。').waitFor();
  assert.ok(await start.isEnabled());
  await start.click();
  page.once('dialog', (dialog) => dialog.accept());
  await panel.getByRole('button', { name: '清除离线缓存' }).click();
  await panel.getByText(/已清除，下次在线访问/).waitFor();
  assert.ok(await start.isEnabled());
  assert.equal(await page.evaluate(async () => (await caches.match('/manual-runtime'))?.text()), 'manual');
  assert.equal(await page.evaluate(async () => Boolean(await caches.match('/__offline_meta__'))), false);
  await page.reload({ waitUntil: 'networkidle' });
  await panel.getByText(/运行中/).waitFor();
  await context.setOffline(true);
  const response = await page.reload({ waitUntil: 'domcontentloaded' });
  assert.equal(response.status(), 200);
  assert.ok(response.fromServiceWorker());
  await panel.getByText(/运行中/).waitFor();
  assert.deepEqual(errors, []);
  console.log('停止、同步中清理、手动运行时保留与断网刷新通过');
} finally {
  await browser.close();
}
