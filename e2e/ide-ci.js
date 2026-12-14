import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:3000');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname) && /^https?:$/.test(base.protocol));
const { runs } = JSON.parse(fs.readFileSync('data/ci-log.json', 'utf8'));
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', (route) => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
  await page.goto(`${base.origin}/ide`);
  const panel = page.locator('section[aria-label="终端面板"]');
  const tab = panel.locator('button').filter({ hasText: 'CI 日志' });
  await tab.click();
  const latest = runs[0];
  const actions = panel.getByRole('link', { name: /Actions/ });
  await actions.nth(1).waitFor();
  for (const link of await actions.all()) {
    assert.equal(await link.getAttribute('href'), 'https://github.com/Sam5440/ac.isam.top/actions');
  }
  if (latest) {
    assert.ok((await tab.textContent()).includes(String(runs.length)));
    const fetched = latest.fetched ?? [];
    const rows = panel.locator('tbody tr');
    assert.equal(await rows.count(), Math.min(20, fetched.length));
    if (fetched.length > 20) await panel.getByRole('button', { name: /展开全部/ }).click();
    assert.deepEqual(await rows.locator('td:nth-child(2)').allTextContents(), fetched.map((item) => String(item.problemId)));
    if (latest.nextPlan?.length > 12) await panel.getByText(`…${latest.nextPlan.length} 项`, { exact: true }).waitFor();
    if (runs.length > 1) {
      const history = panel.getByText('历史运行', { exact: true }).locator('..');
      assert.equal(await history.locator('li').count(), Math.min(5, runs.length - 1));
    }
  }
  assert.deepEqual(errors, []);
  console.log('IDE 日志总数、抓取明细、队列总量、历史和 Actions 链接通过');
} finally {
  await browser.close();
}
