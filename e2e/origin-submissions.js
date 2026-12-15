import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:3000');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname), '仅允许本地 Next 服务');
const problem = `${base.origin}/problems/codeforces/1000A`;
const first = '981000001';
const second = '981000002';
const history = '[data-origin-submissions] tr[data-submission-id]';

function mockBridge({ first, second }) {
  if (window !== window.top) return;
  const mock = window.mockBridge = { submitted: [], polls: [], finishFirst: false };
  function send(type, payload, id) {
    window.postMessage({ ns: 'ac-bridge', v: 1, type, payload, id }, location.origin);
  }
  window.addEventListener('message', ({ source, data }) => {
    if (source !== window || data?.ns !== 'ac-bridge' || data.v !== 1) return;
    const { type, payload, id } = data;
    const respond = (result) => send('RESPONSE', { ok: true, data: result }, id);
    if (type === 'HELLO') {
      send('READY', { impl: 'extension', version: '1.0.0', caps: ['submit'], platforms: ['codeforces'] });
    } else if (type === 'GET_LANGS') {
      respond({ languages: [{ id: '54', label: 'GNU G++17' }], loggedIn: true });
    } else if (type === 'SUBMIT') {
      const submissionId = [first, second][mock.submitted.length];
      mock.submitted.push(payload.code);
      respond({ submissionId, status: 'Pending', final: false });
    } else if (type === 'POLL_VERDICT') {
      const submissionId = String(payload.submissionId);
      mock.polls.push(submissionId);
      if (submissionId === second) {
        respond({ submissionId, status: 'Accepted', final: true, timeMs: 31, memoryKb: 512 });
      } else if (submissionId === first && mock.finishFirst) {
        respond({ submissionId, status: 'Wrong answer', final: true, timeMs: 46, memoryKb: 1024 });
      } else {
        respond({ submissionId, status: 'Testing', final: false });
      }
    }
  });
}

async function checkRow(page, id, status) {
  const row = page.locator(`${history}[data-submission-id="${id}"]`);
  await row.filter({ hasText: status }).waitFor({ timeout: 12000 });
  assert.match(await row.innerText(), new RegExp(id), `提交编号 ${id} 应可见`);
}

const browser = await chromium.launch({ channel: 'chromium', headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  await context.route('**/*', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === base.origin) return route.continue();
    if (url.hostname === 'codeforces.com' && request.resourceType() === 'document') {
      return route.fulfill({
        headers: { 'cross-origin-embedder-policy': 'credentialless', 'cross-origin-resource-policy': 'cross-origin' },
        contentType: 'text/html', body: '<!doctype html><title>Mock Codeforces</title>',
      });
    }
    return route.abort();
  });

  const page = await context.newPage();
  await page.addInitScript(mockBridge, { first, second });
  await page.goto(problem, { waitUntil: 'domcontentloaded' });
  const panel = page.locator('[data-origin-panel][data-bridge-ready="true"]');
  await panel.locator('select option[value="54"]').waitFor({ state: 'attached' });
  await panel.getByRole('button', { name: '粘贴代码' }).click();
  const codes = ['int main(){return 1;}', 'int main(){return 0;}'];
  for (const [index, id] of [first, second].entries()) {
    await panel.locator('textarea').fill(codes[index]);
    await panel.getByRole('button', { name: '一键提交' }).click();
    await checkRow(page, id, 'Pending');
  }
  assert.deepEqual(await page.evaluate(() => window.mockBridge.submitted), codes);
  await checkRow(page, first, 'Testing');
  await checkRow(page, second, 'Accepted');
  assert.equal(await page.locator(history).count(), 2);

  await page.evaluate(({ first, second }) => {
    const push = (problemId, submissionId, status, final) => window.postMessage({
      ns: 'ac-bridge', v: 1, type: 'VERDICT', payload: { platform: 'codeforces', problemId, submissionId, status, final },
    }, location.origin);
    push('1000A', second, 'Pending', false);
    push('1000B', first, 'Accepted', true);
    push('1000A', '981000099', 'Compilation error', true);
    return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  }, { first, second });
  await checkRow(page, first, 'Testing');
  await checkRow(page, second, 'Accepted');
  assert.equal(await page.locator(history).count(), 2, '乱序推送不得新增记录');

  await page.reload({ waitUntil: 'domcontentloaded' });
  await panel.waitFor();
  await checkRow(page, first, 'Testing');
  await checkRow(page, second, 'Accepted');
  await page.evaluate(() => { window.mockBridge.finishFirst = true; });
  await checkRow(page, first, 'Wrong answer');
  await checkRow(page, second, 'Accepted');
  const restored = await page.evaluate(() => window.mockBridge);
  assert.deepEqual(restored.submitted, [], '刷新不得重新提交');
  assert.deepEqual([...new Set(restored.polls)], [first], '刷新后只应轮询未完成的提交');
  await page.close();

  const mobile = await context.newPage();
  await mobile.setViewportSize({ width: 320, height: 800 });
  const disconnected = mobile.locator('[data-origin-panel][data-bridge-ready="false"]').getByText('扩展未连接');
  await mobile.goto(problem, { waitUntil: 'domcontentloaded' });
  await disconnected.waitFor();
  await checkRow(mobile, first, 'Wrong answer');
  await checkRow(mobile, second, 'Accepted');
  assert.equal(await mobile.locator(history).count(), 2, '无扩展仍应显示历史');
  const layout = await mobile.locator('[data-origin-panel]').evaluate((element) => {
    const table = element.querySelector('[data-origin-submissions] table');
    const scroller = table.parentElement;
    const rect = element.getBoundingClientRect();
    const before = document.documentElement.scrollWidth;
    element.hidden = true;
    const withoutPanel = document.documentElement.scrollWidth;
    element.hidden = false;
    scroller.scrollLeft = 100;
    return { left: rect.left, right: rect.right, before, withoutPanel, overflow: element.scrollWidth - element.clientWidth, scrollLeft: scroller.scrollLeft };
  });
  assert.ok(layout.left >= 0 && layout.right <= 320 && layout.overflow <= 1, JSON.stringify(layout));
  assert.equal(layout.before, layout.withoutPanel, '本站提交表格不应增加页面宽度');
  assert.ok(layout.scrollLeft > 0, '窄屏下表格应能独立横向滚动');
  await mobile.goto(`${base.origin}/problems/codeforces/1000B`, { waitUntil: 'domcontentloaded' });
  await disconnected.waitFor();
  assert.equal(await mobile.locator(history).count(), 0, '同场其他题不得显示本题记录');
  await mobile.goto(`${base.origin}/problems/codeforces/743A`, { waitUntil: 'domcontentloaded' });
  await disconnected.waitFor();
  const width = await mobile.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(width <= 321, `320px 手机页面横向溢出：${width}px`);
  console.log('✔ 模拟扩展连续提交、乱序判题、刷新续查、无扩展历史、手机布局与题目隔离通过');
} finally {
  await browser.close();
}
