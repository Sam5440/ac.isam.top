import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { VERSION_SEEN_KEY } from '../lib/version-update.mjs';

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:3000');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname) && /^https?:$/.test(base.protocol), '仅允许本地服务');
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
await page.addInitScript((versionKey) => localStorage.setItem(versionKey, '99.99.99'), VERSION_SEEN_KEY);

try {
  const listPath = `${base.origin}/contests`;
  const response = await page.goto(listPath, { waitUntil: 'networkidle' });
  assert.equal(response.status(), 200);
  const firstRows = page.locator('main a.contest-row');
  await page.getByRole('button', { name: '下一页' }).waitFor();
  assert.equal(await firstRows.count(), 50, '首屏只渲染当前页 50 场');
  const readPage = async () => (await page.getByText(/^\d+ \/ \d+$/).innerText())
    .split('/')
    .map((part) => Number(part.trim()));
  const [, contestPages] = await readPage();
  assert.ok(contestPages > 1, '测试题库应有多个比赛页');
  const firstTitle = await firstRows.first().innerText();

  const title = await page.evaluate(async () => (await (await fetch('/api/contests')).json()).items[0].title);
  await page.getByRole('textbox', { name: '搜索比赛名称或编号' }).fill(title);
  await page.waitForResponse((item) => {
    if (!item.url().includes('/api/contests?')) return false;
    return new URL(item.url()).searchParams.get('q') === title;
  });
  assert.equal(await page.getByRole('textbox', { name: '搜索比赛名称或编号' }).inputValue(), title);
  await page.waitForFunction(() => document.querySelector('main [aria-busy]')?.getAttribute('aria-busy') === 'false');
  assert.ok(await firstRows.count() >= 1, '多词标题可搜索且空格保留');
  await page.goto(listPath, { waitUntil: 'networkidle' });

  await Promise.all([
    page.waitForResponse((item) => item.url().includes('/api/contests?page=2')),
    page.getByRole('button', { name: '下一页' }).click(),
  ]);
  await page.waitForURL(/\/contests\?page=2$/);
  await page.waitForFunction(() => document.querySelectorAll('main a.contest-row').length === 50);
  assert.deepEqual(await readPage(), [2, contestPages]);
  const secondTitle = await firstRows.first().innerText();
  assert.notEqual(secondTitle, firstTitle);
  await page.goBack();
  await page.waitForURL(listPath);
  await page.waitForFunction((pages) => document.querySelector('main')?.innerText.includes(`1 / ${pages}`), contestPages);
  assert.deepEqual(await readPage(), [1, contestPages]);

  await page.goto(`${listPath}?page=${contestPages + 20}`, { waitUntil: 'networkidle' });
  await page.waitForFunction((pages) => document.querySelector('main')?.innerText.includes(`${pages} / ${pages}`), contestPages);
  await page.waitForURL(new RegExp(`\\?page=${contestPages}$`));
  assert.equal(await page.getByRole('button', { name: '上一页' }).isEnabled(), true);

  await page.goto(`${listPath}?platform=codeforces&type=div2`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.querySelector('main')?.innerText.match(/1 \/ \d+/));
  await firstRows.first().waitFor({ state: 'attached' });
  const contestHref = await firstRows.first().getAttribute('href');
  assert.equal(new URL(contestHref, base).searchParams.get('from'), '/contests?platform=codeforces&type=div2');
  await firstRows.first().click();
  await page.waitForURL(/\/contests\/codeforces\//);
  await page.getByRole('link', { name: '全部比赛' }).click();
  await page.waitForURL(/\/contests\?platform=codeforces&type=div2$/);
  await page.goto(`${listPath}?platform=atcoder&type=arc`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.querySelector('main')?.innerText.match(/1 \/ \d+/));
  assert.ok((await firstRows.count()) <= 50);
  await page.getByRole('textbox', { name: '搜索比赛名称或编号' }).fill('no-contest-matches-this-query');
  await page.waitForURL(/q=no-contest-matches-this-query/);
  await page.waitForFunction(() => document.querySelector('main [aria-busy]')?.getAttribute('aria-busy') === 'false');
  await page.getByText('没有匹配的比赛').waitFor();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByText('没有匹配的比赛').waitFor();

  let failedAttempts = 0;
  await page.route('**/api/contests?platform=codeforces', (route) => {
    failedAttempts += 1;
    if (failedAttempts === 1) return route.fulfill({ status: 503, body: 'unavailable' });
    return route.continue();
  });
  await page.goto(`${listPath}?platform=codeforces`, { waitUntil: 'networkidle' });
  await page.getByRole('alert').getByText('比赛加载失败').waitFor();
  assert.equal(await firstRows.count(), 0, '失败时不展示旧查询结果');
  await Promise.all([
    page.waitForResponse((item) => item.url().includes('/api/contests?platform=codeforces')),
    page.getByRole('alert').getByRole('button', { name: '重试' }).click(),
  ]);
  await page.waitForFunction(() => document.querySelector('main [aria-busy]')?.getAttribute('aria-busy') === 'false');
  assert.equal(await firstRows.count(), 50, '重试成功后应恢复当前页数据');
  await page.unroute('**/api/contests?platform=codeforces');

  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(listPath, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
    const search = page.getByRole('textbox', { name: '搜索比赛名称或编号' });
    const box = await search.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= width + 1, `${width}px 搜索框超出视口`);
  }
  assert.deepEqual(errors, [], `浏览器报错：${errors.join('; ')}`);
  console.log('比赛列表分页、筛选 URL、浏览器返回、详情回跳与手机布局通过');
} finally {
  await browser.close();
}
