import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { CP_SETTINGS_KEY, draftKey } from '../lib/compiler/cp-settings.js';
import { sampleKey } from '../lib/compiler/samples.js';
import { simProblemHref } from '../lib/sim-contest.mjs';
import { VERSION_SEEN_KEY } from '../lib/version-update.mjs';

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:3000');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname) && /^https?:$/.test(base.protocol), '仅允许本地服务');
const problems = [{ platform: 'codeforces', id: '1519B' }, { platform: 'atcoder', id: 'abc034_b' }];
const start = simProblemHref({ id: 'switch-motion', name: '模拟赛切题回归', problems }, 0);
const endpoints = problems.map(({ platform, id }) => `/api/problems/${platform}/${id}`);
const browser = await chromium.launch({ headless: true });

async function checkSwitch(width) {
  const page = await browser.newPage({ baseURL: base.origin, viewport: { width, height: 900 }, serviceWorkers: 'block' });
  const errors = [];
  const requests = [];
  const second = Promise.withResolvers();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', async (route) => {
    const { origin, pathname } = new URL(route.request().url());
    if (origin !== base.origin) return route.abort();
    if (pathname === '/api/simulator/problems' || endpoints.includes(pathname)) requests.push(pathname);
    if (pathname === endpoints[1]) await second.promise;
    return route.continue();
  });
  await page.addInitScript(({ compilerKey, versionKey }) => {
    localStorage.setItem(versionKey, '99.99.99');
    localStorage.setItem(compilerKey, JSON.stringify({ panelOpen: true, mobileLayout: 'split', templates: { cpp: 'int fresh;' } }));
  }, { compilerKey: CP_SETTINGS_KEY, versionKey: VERSION_SEEN_KEY });

  const monaco = page.locator('.compiler-box .monaco-editor');
  const sample = page.getByLabel('样例 1 输入', { exact: true });
  const edit = async (code, input) => {
    await page.evaluate((text) => {
      const { editor } = window.__ysMonaco;
      editor.executeEdits('keyboard', [{ range: editor.getModel().getFullModelRange(), text }]);
    }, code);
    await sample.fill(input);
  };
  const saved = async ({ platform, id }) => {
    const key = `${platform}:${id}`;
    return page.evaluate(([draft, samples]) => [localStorage.getItem(draft), JSON.parse(localStorage.getItem(samples))?.[0]?.input],
      [draftKey(key, 'cpp'), sampleKey(key)]);
  };

  try {
    await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
    await page.goto(start);
    if (width === 390) await page.locator('body.compiler-split-mode .compiler-edge-tab').click();
    await monaco.waitFor({ timeout: 90_000 });
    await page.getByRole('button', { name: /样例管理/ }).click();
    await sample.waitFor();
    await page.keyboard.press('Control+s');
    await page.locator('.compiler-toast-on', { hasText: '代码已保存（本机草稿）' }).waitFor();
    await page.clock.pauseAt(new Date('2026-01-01T01:00:00Z'));
    const monitor = await page.evaluateHandle(() => {
      const panel = document.querySelector('.compiler-box');
      const node = panel.querySelector('.monaco-editor');
      const { editor } = window.__ysMonaco;
      const expected = document.body.classList.contains('compiler-split-mode') ? '.compiler-open.compiler-split-mode' : '.compiler-open';
      let continuous = true;
      let frames = 0;
      const check = () => {
        continuous &&= document.body.matches(expected) && !panel.inert && panel.isConnected && node.isConnected && editor === window.__ysMonaco?.editor;
      };
      const observer = new MutationObserver(check);
      observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
      const frame = () => { check(); frames++; timer = requestAnimationFrame(frame); };
      let timer = requestAnimationFrame(frame);
      return () => {
        observer.disconnect();
        cancelAnimationFrame(timer);
        check();
        return { continuous, frames };
      };
    });

    await edit('int first;', 'first sample');
    await page.getByLabel('切换题目').selectOption('1');
    await page.waitForURL(/\/problems\/2#data=/);
    await page.clock.runFor(96);
    assert.equal(await page.getByLabel('选择题目').inputValue(), '1');
    assert.equal(await page.evaluate(() => window.__ysMonaco.editor.getValue()), 'int fresh;', '题面加载时应切换到新题草稿');
    assert.deepEqual(await saved(problems[0]), ['int first;', 'first sample'], '切题时保存旧题尾窗编辑');
    second.resolve();
    await sample.waitFor();
    await page.clock.runFor(600);
    assert.notEqual(await sample.inputValue(), 'first sample', '新题不能沿用旧题的自定义样例');
    const { continuous, frames } = await monitor.evaluate((stop) => stop());
    assert.ok(continuous && frames > 0, `${width}px 切题期间编译器与 Monaco 应始终保持原实例与展开状态`);
    assert.deepEqual(requests, ['/api/simulator/problems', ...endpoints], '分享题单仅核验一次，题面和样例共享请求');

    await edit('int second;', 'second sample');
    await page.getByRole('link', { name: /返回模拟赛/ }).press('Enter');
    await page.getByLabel('比赛题目', { exact: true }).waitFor();
    assert.deepEqual(await saved(problems[1]), ['int second;', 'second sample'], '退出时保存当前题尾窗编辑');
    await page.clock.runFor(600);
    assert.deepEqual(await saved(problems[0]), ['int first;', 'first sample'], '延迟写入不能覆盖上一题');
    assert.deepEqual(await saved(problems[1]), ['int second;', 'second sample']);
    assert.deepEqual(errors, []);
  } finally {
    second.resolve();
    await page.close();
  }
}

try {
  for (const width of [1440, 390]) await checkSwitch(width);
  console.log('模拟赛桌面与手机分屏切题连续，题面请求去重，草稿和样例在切题及退出时保存');
} finally {
  await browser.close();
}
