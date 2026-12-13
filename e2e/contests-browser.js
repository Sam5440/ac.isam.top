import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { VERSION_SEEN_KEY } from '../lib/version-update.mjs';

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:3000');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname) && /^https?:$/.test(base.protocol), '仅允许本地服务');
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
const errors = [];
const queries = [];
const prefetched = [];
page.on('pageerror', (error) => errors.push(`${page.url()} ${error.message}`));
page.on('request', (request) => {
  const url = new URL(request.url());
  if (url.pathname === '/api/contests') queries.push(url.search);
  if (/^\/contests\/[^/]+\/[^/]+$/.test(url.pathname) && request.headers()['next-router-prefetch']) {
    prefetched.push(url.pathname);
  }
});
await page.route('**/*', (route) => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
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
  assert.deepEqual(queries, [], '默认首屏不重复查询');
  assert.deepEqual(prefetched, [], '比赛列表不应主动批量预取详情');

  const searchInput = page.getByRole('textbox', { name: '搜索比赛名称或编号' });
  const allSites = page.getByRole('button', { name: '全部', exact: true });
  const waitForList = () => page.locator('main [aria-busy="false"]').waitFor();
  const initialHistory = await page.evaluate(() => history.length);
  await Promise.all([
    page.waitForResponse(`${base.origin}/api/contests?q=Round`),
    searchInput.pressSequentially('Round '),
  ]);
  await waitForList();
  assert.equal(await searchInput.inputValue(), 'Round ', '保留原始输入尾空格');
  assert.ok(await firstRows.count() > 0);
  assert.deepEqual(queries, ['?q=Round'], '相同查询键不能取消或重复发起请求');
  await allSites.click();
  assert.equal(await page.evaluate(() => history.length), initialHistory, '重复选择同一筛选项不应插入历史');

  const delayed = Promise.withResolvers();
  await page.route('**/api/contests?q=slow', (route) => delayed.resolve(route));
  await Promise.all([page.waitForRequest(`${base.origin}/api/contests?q=slow`), searchInput.fill('slow')]);
  const slowRoute = await delayed.promise;
  await allSites.click();
  await searchInput.fill('slow ');
  assert.equal(await firstRows.count(), 0, '请求中不显示上一轮结果');
  await searchInput.fill('');
  await page.waitForURL(listPath);
  await waitForList();
  await slowRoute.fulfill({ json: { items: [], page: 1, pages: 1, total: 0 } });
  assert.equal(await firstRows.first().innerText(), firstTitle, '清空后过期响应不能覆盖静态首屏');
  assert.deepEqual(queries, ['?q=Round', '?q=slow'], '清空默认筛选无需重新请求');

  const title = await page.evaluate(async () => (await (await fetch('/api/contests')).json()).items[0].title);
  await Promise.all([
    page.waitForResponse((item) => item.url().includes('/api/contests?') && new URL(item.url()).searchParams.get('q') === title),
    searchInput.fill(title),
  ]);
  assert.equal(await searchInput.inputValue(), title);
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

  queries.length = 0;
  await page.goto(`${listPath}?page=${contestPages + 20}#list`, { waitUntil: 'networkidle' });
  await page.waitForFunction((pages) => document.querySelector('main')?.innerText.includes(`${pages} / ${pages}`), contestPages);
  await page.waitForURL(`${listPath}?page=${contestPages}#list`);
  assert.deepEqual(queries, [`?page=${contestPages + 20}`], '服务端页码回写不应触发第二次查询');
  assert.equal(await page.getByRole('button', { name: '上一页' }).isEnabled(), true);
  await page.getByRole('button', { name: '上一页' }).click();
  await page.waitForURL(`${listPath}?page=${contestPages - 1}#list`);
  await waitForList();
  assert.deepEqual(await readPage(), [contestPages - 1, contestPages]);

  await page.goto(`${listPath}?platform=codeforces&type=div2`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.querySelector('main')?.innerText.match(/1 \/ \d+/));
  await firstRows.first().waitFor({ state: 'attached' });
  const contestHref = await firstRows.first().getAttribute('href');
  assert.equal(new URL(contestHref, base).searchParams.get('from'), '/contests?platform=codeforces&type=div2');
  await firstRows.first().click();
  await page.waitForURL(/\/contests\/codeforces\//);
  await page.getByRole('link', { name: '全部比赛' }).click();
  await page.waitForURL(/\/contests\?platform=codeforces&type=div2$/);
  await page.goto(`${listPath}?platform=luogu&type=lg-beginner`, { waitUntil: 'networkidle' });
  assert.ok(await firstRows.count() > 0, '洛谷基础赛应出现在入门赛里');
  assert.ok((await firstRows.allTextContents()).every((text) => /入门赛|基础赛|Div\.?\s*[34]/i.test(text)));
  await page.goto(`${listPath}?platform=private`, { waitUntil: 'networkidle' });
  if (await firstRows.count()) {
    const privatePath = new URL(await firstRows.first().getAttribute('href'), base).pathname;
    await firstRows.first().click();
    await page.getByRole('link', { name: '全部比赛' }).click();
    await page.waitForURL(`${listPath}?platform=private`);
    await page.goto(`${base.origin}${privatePath}`, { waitUntil: 'networkidle' });
    assert.equal(await page.locator('main').getByRole('link', { name: '私有化', exact: true }).getAttribute('href'), '/contests/private');
  }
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
