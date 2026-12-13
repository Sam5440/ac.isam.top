import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { VERSION_SEEN_KEY } from '../lib/version-update.mjs';

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:3000');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname) && /^https?:$/.test(base.protocol));
const contestName = '模拟赛管理演示赛';
const alias = 'A'.repeat(150);
const browser = await chromium.launch();

try {
  for (const width of [320, 390, 1440]) {
    const page = await browser.newPage({
      viewport: { width, height: 850 },
      isMobile: width < 640,
      hasTouch: width < 640,
      serviceWorkers: 'block',
    });
    await page.route('**/*', (route) => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
    await page.addInitScript(({ name, versionKey }) => {
      localStorage.setItem(versionKey, '99.99.99');
      localStorage.setItem('ac-simulator-contests-v1', JSON.stringify([{
        id: 'sample1', name, minutes: 0, problems: [{ platform: 'codeforces', id: '1519B' }],
      }]));
    }, { name: contestName, versionKey: VERSION_SEEN_KEY });
    const open = async (path) => {
      const response = await page.goto(new URL(path, base).href);
      assert.equal(response?.status(), 200, path);
      await page.evaluate(() => document.fonts.ready);
    };
    const assertFits = async (step) => {
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(overflow <= 1, `${width}px ${step} 横向溢出 ${overflow}px`);
    };
    const main = page.getByRole('main');
    const button = (name) => main.getByRole('button', { name, exact: true });

    await open('/simulator');
    await button('管理比赛').click();
    await main.getByRole('checkbox', { name: `选择 ${contestName}` }).check();
    await main.getByText('已选 1 场', { exact: true }).waitFor();
    const title = main.getByText(contestName, { exact: true });
    const titleWidth = await title.evaluate((element) => element.clientWidth);
    assert.ok(titleWidth >= 96, `${width}px 管理模式标题仅 ${titleWidth}px`);
    await assertFits('管理比赛');

    await button('新建比赛').click();
    await main.getByLabel('题目列表').fill(`Codeforces | 1519B | 1 | ${alias}`);
    await button('解析并核验题目').click();
    await main.getByRole('status').filter({ hasText: '已解析 1 题' }).waitFor();
    const checked = main.locator('[aria-label="已核验题目"]');
    assert.ok((await checked.innerText()).includes(alias), '应保留完整长别名');
    assert.ok(await checked.evaluate((element) => element.scrollWidth <= element.clientWidth + 1), `${width}px 长别名溢出核验区域`);
    await assertFits('长别名核验');

    await open('/contests/private');
    const labels = main.locator('a[href^="/contests/private/"] span.font-medium');
    for (const label of await labels.all()) {
      const labelWidth = await label.evaluate((element) => element.clientWidth);
      assert.ok(labelWidth >= 150, `${width}px 私有比赛标题仅 ${labelWidth}px`);
    }
    for (const name of ['① 添加提示词', '② 加密代码用法']) {
      const trigger = button(name);
      assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
      await trigger.press('Enter');
      const panel = main.locator('pre');
      await panel.waitFor();
      assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
      assert.equal(await trigger.getAttribute('aria-controls'), await panel.evaluate((element) => element.parentElement.id));
      await assertFits(name);
      await trigger.press('Space');
      await panel.waitFor({ state: 'hidden' });
      assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
    }
    await page.close();
    console.log(`${width}px 模拟赛管理、长别名、私有化场次和键盘展开通过`);
  }
} finally {
  await browser.close();
}
