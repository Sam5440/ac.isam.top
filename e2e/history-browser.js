import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:3000');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname) && /^https?:$/.test(base.protocol), '仅允许访问本地服务');

const fixtures = [
  {
    platform: 'codeforces',
    problemId: '1900A',
    title: 'Cover in Water',
    titleZh: '水中覆盖',
    firstSeen: Date.parse('2026-10-01T08:00:00Z'),
    lastSeen: Date.parse('2026-12-01T08:00:00Z'),
    totalDwellMs: 75_000,
    lastJudge: { verdict: 'ac', at: Date.parse('2026-12-01T08:05:00Z') },
  },
  {
    platform: 'codeforces',
    problemId: '1900B',
    title: 'Laura and Operations',
    titleZh: '劳拉与操作',
    firstSeen: Date.parse('2026-10-02T08:00:00Z'),
    lastSeen: Date.parse('2026-12-02T08:00:00Z'),
    totalDwellMs: 130_000,
    lastJudge: { verdict: 'fail', at: Date.parse('2026-12-02T08:05:00Z') },
  },
  {
    platform: 'atcoder',
    problemId: 'abc034_a',
    title: '中森数',
    titleZh: '中森数',
    firstSeen: Date.parse('2026-10-03T08:00:00Z'),
    lastSeen: Date.parse('2026-12-03T08:00:00Z'),
    totalDwellMs: 60_000,
    lastJudge: { verdict: null, at: null },
  },
  {
    platform: 'luogu',
    problemId: 'P1000',
    title: '超级玛丽游戏',
    titleZh: '超级玛丽游戏',
    firstSeen: Date.parse('2026-10-04T08:00:00Z'),
    lastSeen: Date.parse('2026-12-04T08:00:00Z'),
    totalDwellMs: 95_000,
    lastJudge: { verdict: null, at: null },
  },
  {
    platform: 'luogu',
    problemId: 'P1001',
    title: '未满一分钟的记录',
    titleZh: '未满一分钟的记录',
    firstSeen: Date.parse('2026-10-05T08:00:00Z'),
    lastSeen: Date.parse('2026-12-05T08:00:00Z'),
    totalDwellMs: 59_999,
    lastJudge: { verdict: 'ac', at: Date.parse('2026-12-05T08:05:00Z') },
  },
];

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  viewport: { width: 1280, height: 900 },
  serviceWorkers: 'block',
});

try {
  await context.route('**/*', (route) => {
    if (new URL(route.request().url()).origin !== base.origin) return route.abort();
    return route.continue();
  });

  const page = await context.newPage();
  const pageErrors = [];
  const backgroundDetails = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/problems/') && request.headers()['next-router-prefetch']) {
      backgroundDetails.push(url.pathname);
    }
  });
  await page.addInitScript(() => {
    window.__historyConfirmAnswer = false;
    window.confirm = (message) => {
      window.__historyConfirmMessage = message;
      return window.__historyConfirmAnswer;
    };
  });
  await page.goto(new URL('/history', base).href, { waitUntil: 'domcontentloaded' });

  const seedHistory = (records) => page.evaluate(async (rows) => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('ac-ide', 2);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains('files')) database.createObjectStore('files', { keyPath: 'path' });
        if (!database.objectStoreNames.contains('view-history')) {
          database.createObjectStore('view-history', { keyPath: ['platform', 'problemId'] });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise((resolve, reject) => {
      const transaction = db.transaction('view-history', 'readwrite');
      const store = transaction.objectStore('view-history');
      store.clear();
      for (const row of rows) store.put(row);
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    db.close();
  }, records);
  const readHistory = () => page.evaluate(async () => {
    const database = await new Promise((resolve, reject) => {
      const request = indexedDB.open('ac-ide', 2);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const request = database.transaction('view-history').objectStore('view-history').getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    } finally {
      database.close();
    }
  });
  await seedHistory(fixtures);
  await page.reload({ waitUntil: 'domcontentloaded' });

  const main = page.getByRole('main');
  const platformSelect = main.getByRole('combobox', { name: '按平台筛选' });
  const judgeSelect = main.getByRole('combobox', { name: '按判题状态筛选' });
  const search = main.getByRole('textbox', { name: '搜索标题或题号' });
  const clear = main.getByRole('button', { name: '清空历史' });
  const rows = main.locator('tbody tr');

  await main.getByText('共 4 条记录', { exact: true }).waitFor();
  assert.equal(await rows.count(), 4, '低于 60 秒的浏览记录不应展示');
  assert.equal(await rows.first().locator('a').getAttribute('href'), '/problems/luogu/P1000', '历史按最近访问时间倒序');
  const cfProblem = rows.filter({ hasText: '水中覆盖' });
  await cfProblem.waitFor();
  assert.equal(await cfProblem.getByText('01:15', { exact: true }).count(), 1, '停留时长按 mm:ss 展示');
  assert.equal(await cfProblem.getByText('✓ 已通过', { exact: true }).count(), 1, 'AC 状态应展示');

  await platformSelect.selectOption('codeforces');
  assert.equal(await rows.count(), 2, '平台筛选应保留两条 Codeforces 记录');
  await search.fill('劳拉');
  assert.equal(await rows.count(), 1, '关键词支持中文标题');
  assert.equal(await rows.first().locator('a').getAttribute('href'), '/problems/codeforces/1900B');

  await search.fill('没有这道题');
  await main.getByText('没有符合筛选条件的历史记录', { exact: true }).waitFor();
  await search.fill('');
  await judgeSelect.selectOption('fail');
  assert.equal(await rows.count(), 1, '判题状态筛选应只展示未通过记录');
  assert.equal(await rows.first().locator('a').getAttribute('href'), '/problems/codeforces/1900B');
  await judgeSelect.selectOption('none');
  assert.equal(await rows.count(), 0, '未测筛选应排除 AC 与未通过记录');
  await platformSelect.selectOption('atcoder');
  assert.equal(await rows.count(), 1, '平台与未测状态应可组合筛选');
  assert.equal(await rows.first().locator('a').getAttribute('href'), '/problems/atcoder/abc034_a');

  await platformSelect.selectOption('all');
  await judgeSelect.selectOption('all');
  assert.deepEqual(backgroundDetails, [], '历史列表不应批量预取题面');
  const targetLink = main.getByRole('link', { name: /水中覆盖/ });
  await page.evaluate(() => {
    const putRecord = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (row, ...args) {
      if (this.name === 'view-history' && row.problemId === '1900A') {
        this.transaction.addEventListener('complete', () => { window.__historyTouched = true; });
      }
      return putRecord.call(this, row, ...args);
    };
  });
  await targetLink.click();
  await page.waitForURL('**/problems/codeforces/1900A');
  await page.waitForFunction(() => window.__historyTouched);
  await page.goBack();
  await page.waitForURL('**/history');
  await page.waitForFunction(() => document.querySelectorAll('main tbody tr').length === 4);
  assert.equal(await rows.count(), 4, '从题目页返回后历史列表可恢复');
  const visited = (await readHistory()).find((record) => record.problemId === '1900A');
  assert.ok(visited.totalDwellMs > fixtures[0].totalDwellMs, '站内跳转时应结算未满一个心跳周期的尾差');
  assert.equal(visited.lastJudge.verdict, 'ac');

  await clear.click();
  assert.match(await page.evaluate(() => window.__historyConfirmMessage), /确定清空全部浏览历史/);
  assert.equal(await rows.count(), 4, '取消确认不应清除历史');

  await page.evaluate(() => {
    window.__historyConfirmAnswer = true;
    const clearStore = IDBObjectStore.prototype.clear;
    IDBObjectStore.prototype.clear = function () {
      const request = clearStore.call(this);
      if (this.name === 'view-history') {
        IDBObjectStore.prototype.clear = clearStore;
        this.transaction.abort();
      }
      return request;
    };
  });
  await clear.click();
  await page.getByText('清空失败，请重试', { exact: true }).waitFor();
  assert.equal(await rows.count(), 4, '事务中止时列表应保持原状');
  assert.equal((await readHistory()).length, fixtures.length, '事务中止时记录应仍在本机');
  await clear.click();
  await page.waitForFunction(() => document.querySelector('main tbody') === null);
  assert.match(await page.evaluate(() => window.__historyConfirmMessage), /该操作不可恢复/);
  await main.getByText('还没有浏览记录', { exact: false }).waitFor();
  await page.getByText('已清空浏览历史', { exact: true }).waitFor();
  assert.equal(await rows.count(), 0, '确认清空后列表应为空');
  assert.equal(await clear.isDisabled(), true, '无记录时清空按钮应禁用');
  assert.deepEqual(await readHistory(), [], '清空操作应从 IndexedDB 移除记录');

  await seedHistory(fixtures.slice(-1));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await main.getByText('还没有累计停留满 1 分钟的题目').waitFor();
  assert.equal(await clear.isEnabled(), true, '仅有短时记录时仍可清空');
  await page.evaluate(() => { window.__historyConfirmAnswer = true; });
  await clear.click();
  await main.getByText('还没有浏览记录', { exact: true }).waitFor();
  assert.deepEqual(await readHistory(), []);

  await seedHistory(fixtures.slice(0, 4));
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await main.getByText('共 4 条记录', { exact: true }).waitFor();
    assert.ok(await platformSelect.isVisible(), `${width}px 平台筛选应可见`);
    assert.ok(await judgeSelect.isVisible(), `${width}px 判题筛选应可见`);
    assert.ok(await search.isVisible(), `${width}px 搜索框应可见`);
    assert.ok(await clear.isVisible(), `${width}px 清空入口应可见`);
    for (const control of [platformSelect, judgeSelect, search, clear]) {
      const box = await control.boundingBox();
      assert.ok(box && box.x >= 0 && box.x + box.width <= width + 1, `${width}px 控件超出屏幕：${JSON.stringify(box)}`);
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `${width}px 历史页出现横向滚动：${overflow}px`);
  }

  assert.deepEqual(pageErrors, [], `页面报错：${pageErrors.join('; ')}`);
  console.log('浏览历史 IndexedDB、筛选、清空失败重试、短时记录、离页计时与窄屏回归通过');
} finally {
  await context.close();
  await browser.close();
}
