import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { VERSION_SEEN_KEY } from '../lib/version-update.mjs';

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:3000');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname) && /^https?:$/.test(base.protocol), '仅允许本地服务');
const listUrl = `${base.origin}/problems`;
const filtered = {
  page: 1, pages: 1, pageSize: 50, total: 1,
  items: [{ id: 'mock-problem', platform: 'codeforces', contestId: 'mock', index: 'A', title: 'Mock problem' }],
};

async function checkBrowser(browser, theme) {
  const page = await browser.newPage({ serviceWorkers: 'block', colorScheme: theme });
  await page.addInitScript(({ theme, versionKey }) => {
    localStorage.setItem(versionKey, '99.99.99');
    localStorage.setItem('stmt-settings-v1', JSON.stringify({ theme }));
  }, { theme, versionKey: VERSION_SEEN_KEY });
  let failedOnce = false;
  const delayed = Promise.withResolvers();
  const queries = [];
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== base.origin) return route.abort();
    if (url.pathname !== '/api/problems') return route.continue();
    queries.push(url.search);
    const keyword = url.searchParams.get('q');
    if (url.searchParams.has('page')) {
      return route.fulfill({ json: { ...filtered, page: 2, pages: 2, total: 51 } });
    }
    if (keyword === 'slow') return delayed.resolve(route);
    if (keyword === 'missing') return route.fulfill({ json: { ...filtered, total: 0, items: [] } });
    if (keyword === 'bad') return route.fulfill({ json: { ...filtered, items: null } });
    if (keyword === 'network') return route.abort('failed');
    if (keyword === 'standalone') {
      const problem = { id: 'P1000', index: 'P1000', contestId: null, platform: 'luogu', title: '示例', titleZh: '示例' };
      return route.fulfill({ json: { ...filtered, items: [problem] } });
    }
    if (!failedOnce) {
      failedOnce = true;
      return route.fulfill({ status: 500, json: { error: 'mock failure' } });
    }
    return route.fulfill({ json: filtered });
  });

  await page.goto(listUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction((dark) => localStorage.getItem('stmt-lang-v2') && document.documentElement.classList.contains('dark') === dark, theme === 'dark');
  await page.evaluate(() => document.fonts.ready);
  const main = page.getByRole('main');
  const status = main.getByRole('status');
  const search = main.getByRole('textbox', { name: '搜索题号或题名' });
  const button = (name) => main.getByRole('button', { name, exact: true });
  const rows = main.locator('a[href^="/problems/"]');
  const rowLinks = () => rows.evaluateAll((links) => links.map((link) => link.pathname));
  const initialRows = await rowLinks();
  const initialStatus = await status.innerText();
  assert.ok(initialRows.length > 0, '题库初始列表应有题目');
  assert.match(initialStatus, /第 1 \/ \d+ 页/);
  const assertRestored = async () => {
    await page.waitForURL(listUrl);
    assert.equal(await status.innerText(), initialStatus);
    assert.deepEqual(await rowLinks(), initialRows);
    assert.equal(await search.inputValue(), '');
    assert.equal(await main.locator('[aria-busy]').getAttribute('aria-busy'), 'false');
  };

  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForFunction(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
    assert.ok((await search.boundingBox()).width >= 180, `${theme} ${width}px 搜索框过窄`);
  }

  await button('Codeforces').click();
  await button('重试').waitFor();
  assert.match(await status.innerText(), /题目加载失败：HTTP 500/);
  assert.equal(await main.locator('[aria-busy]').getAttribute('aria-busy'), 'false');
  await button('重试').press('Enter');
  await main.locator('a[href="/problems/codeforces/mock-problem"]').waitFor();
  assert.equal(await status.innerText(), '第 1 / 1 页');
  assert.equal(page.url(), `${listUrl}?platform=codeforces`);
  await button('全部').click();
  await assertRestored();
  assert.deepEqual(queries, ['?platform=codeforces', '?platform=codeforces'], '默认首屏、重试和恢复不能重复查询');
  await page.goBack();
  await page.waitForURL(`${listUrl}?platform=codeforces`);
  await main.locator('a[href="/problems/codeforces/mock-problem"]').waitFor();
  await page.goForward();
  await main.getByText(initialStatus, { exact: true }).waitFor();
  await assertRestored();

  await page.setViewportSize({ width: 320, height: 900 });
  await search.fill('standalone');
  const standalone = main.locator('a[href="/problems/luogu/P1000"]');
  const rowText = await standalone.innerText();
  assert.doesNotMatch(rowText, /null|undefined/);
  assert.equal(rowText.match(/示例/g)?.length, 1, '独立题标题应只出现一次');
  const problemId = standalone.getByText('P1000', { exact: true }).first();
  assert.ok(await problemId.evaluate((badge) => badge.clientWidth > 0 && badge.scrollWidth <= badge.clientWidth), '320px 下题号不应溢出');
  await button('清除搜索').click();
  await assertRestored();

  for (const [keyword, reason] of [['bad', '返回数据格式异常'], ['network', '请检查网络连接']]) {
    await search.fill(keyword);
    await status.filter({ hasText: `题目加载失败：${reason}` }).waitFor();
    assert.ok(await button('重试').isEnabled());
    assert.equal(await main.locator('[aria-busy]').getAttribute('aria-busy'), 'false');
    assert.equal(await rows.count(), 0);
  }

  await search.fill('missing');
  await main.getByText('没有匹配的题目').waitFor();
  await button('清除搜索').press('Enter');
  assert.ok(await search.evaluate((input) => document.activeElement === input));
  await assertRestored();

  await Promise.all([page.waitForRequest(`${base.origin}/api/problems?q=slow`), search.fill('slow')]);
  const slowRoute = await delayed.promise;
  await search.fill('slow ');
  assert.equal(await search.inputValue(), 'slow ');
  assert.equal(await main.locator('[aria-busy]').getAttribute('aria-busy'), 'true');
  assert.equal(await rows.count(), 0, '慢请求不应显示过期记录');
  await button('清除搜索').click();
  await slowRoute.fulfill({ json: filtered });
  await assertRestored();
  assert.equal(queries.filter((query) => query === '?q=slow').length, 1, '同一查询键不应重复加载');

  queries.length = 0;
  await page.goto(`${listUrl}?page=99999#list`, { waitUntil: 'networkidle' });
  await page.waitForURL(`${listUrl}?page=2#list`);
  assert.equal(await status.innerText(), '第 2 / 2 页');
  assert.deepEqual(queries, ['?page=99999'], '修正页码只替换地址，不重发请求');
  await button('上一页').click();
  await page.waitForURL(`${listUrl}#list`);
  assert.deepEqual(await rowLinks(), initialRows);
  assert.deepEqual(queries, ['?page=99999']);
  assert.deepEqual(errors, []);
  await page.close();
  console.log(`题库 ${theme} 错误重试、筛选恢复、独立题、搜索、延迟响应及四档布局通过`);
}

const browser = await chromium.launch({ headless: true });
try {
  for (const theme of ['light', 'dark']) await checkBrowser(browser, theme);
} finally {
  await browser.close();
}
