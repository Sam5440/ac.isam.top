import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { listVaultContests } from '../lib/private-data.mjs';
import { encryptVaultPayload, normalizeVaultPayload, vaultFileHref } from '../lib/private-vault.mjs';
import { VERSION_SEEN_KEY } from '../lib/version-update.mjs';

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:3000');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname) && /^https?:$/.test(base.protocol), '仅允许本地服务');
const entry = listVaultContests()[0];
assert.ok(entry, '私有题动态路由需要公开索引中至少有一场比赛');
const password = crypto.randomUUID();
const fixture = normalizeVaultPayload({
  id: entry.id,
  label: entry.label,
  title: 'FixtureVaultContest',
  startTime: '2024-06-30T16:30:00Z',
  problems: ['A', 'B'].map((index) => ({
    index,
    id: `fixture-vault-${index.toLowerCase()}`,
    title: `FixtureVaultTitle${index}`,
    statementMd: `FixtureVaultStatement${index}`,
    samples: [{ input: `FixtureVaultInput${index}`, output: `FixtureVaultOutput${index}` }],
  })),
});
const envelope = await encryptVaultPayload(fixture, password);
const problemPath = (index) => `/contests/private/${entry.id}/problems/${index}`;
const browser = await chromium.launch({ headless: true });

try {
  const page = await browser.newPage({
    baseURL: base.origin, viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', reducedMotion: 'no-preference',
  });
  const errors = [];
  let downloads = 0;
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== base.origin) return route.abort();
    if (url.pathname === vaultFileHref(entry.id)) {
      downloads += 1;
      return route.fulfill({ json: envelope });
    }
    if (url.pathname.startsWith('/private/vault/') || url.pathname.startsWith('/api/problems/private/')) {
      errors.push('私有题切换不应额外读取题面');
      return route.abort();
    }
    return route.continue();
  });
  await page.addInitScript((versionKey) => {
    localStorage.setItem(versionKey, '99.99.99');
    localStorage.setItem('ysc-vec-mdppy-i6', JSON.stringify({
      compact: { layoutSchema: 2, leftOpen: false, rightW: 220, rightTab: 'statement', assign: { statement: 'right' } },
    }));
    window.problemMotions = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const animation = animate.apply(this, args);
      if (this.hasAttribute('data-problem-card')) window.problemMotions.push(animation.id);
      return animation;
    };
  }, VERSION_SEEN_KEY);

  const checkProblem = async (index, content) => {
    await page.waitForURL(problemPath(index));
    await page.locator('[data-problem-card]').getByText(`FixtureVaultStatement${index}`, { exact: true }).waitFor();
    await page.locator('main').getByText(`FixtureVaultInput${index}`, { exact: true }).waitFor();
    assert.equal(await page.locator('[data-meta-field="appearance"] time').innerText(), '2024/07/01 00:30');
    const feedback = page.getByRole('link', { name: '提交 Issue', exact: true });
    const issue = new URL(await feedback.getAttribute('href'));
    assert.ok(issue.searchParams.get('body').includes(problemPath(index)));
    assert.doesNotMatch(issue.search, /FixtureVault|fixture-vault-|#p=|2024-06-30/);
    await page.locator(`#compiler-panel [role="tab"][aria-selected="true"][title$="/${index}.cpp"]`).waitFor();
    // 私有题有样例时每次切题也默认打开右侧样例窗口；再切题面验证题面跟随。
    await page.waitForFunction(() => {
      const aside = document.querySelector('#compiler-panel aside[aria-label="右侧栏"]');
      return !!aside && aside.querySelector(':scope > [role="tablist"] [role="tab"][aria-selected="true"]')?.textContent?.trim().startsWith('样例');
    }, null, { timeout: 10_000 });
    await page.locator('#compiler-panel aside[aria-label="右侧栏"] > [role="tablist"] [role="tab"]', { hasText: '题面' }).click();
    await page.locator('#compiler-panel section[aria-label="题面"]').getByText(`FixtureVaultStatement${index}`, { exact: true }).waitFor();
    await page.waitForFunction((text) => window.__ysMonaco?.editor.getValue().includes(text), content);
  };
  const switchProblem = async (index, draft) => {
    await page.evaluate((text) => window.__ysMonaco.editor.setValue(text), draft);
    await page.locator(`nav[aria-label="本比赛题目"] a[href="${problemPath(index)}"]`).click();
  };
  const unlock = page.getByPlaceholder('输入密码…');
  await page.goto(problemPath('A'));
  await unlock.fill(password);
  assert.equal(await page.locator('[data-problem-meta-card]').count(), 0, '解锁前不显示私有题目信息');
  await page.getByRole('checkbox', { name: /记住/ }).uncheck();
  await page.getByRole('button', { name: '解锁', exact: true }).click();
  await checkProblem('A', 'bits/stdc++');
  const editor = await page.evaluateHandle(() => window.__ysMonaco.editor);
  await switchProblem('B', 'int draftA;');
  await checkProblem('B', 'bits/stdc++');
  assert.ok(await editor.evaluate((initial) => initial === window.__ysMonaco.editor), '切题应保留 Monaco 实例');
  await switchProblem('A', 'int draftB;');
  await checkProblem('A', 'int draftA;');
  assert.deepEqual(await page.evaluate(() => window.problemMotions), ['problem-next', 'problem-previous']);

  const state = await page.context().storageState({ indexedDB: true });
  const origin = state.origins.find((item) => item.origin === base.origin);
  const database = origin.indexedDB.find((item) => item.name === 'ac-ide');
  const files = database.stores.find((store) => store.name === 'files').records.map((record) => record.value);
  for (const { index } of fixture.problems) {
    const file = files.find((item) => item.path === `private-${entry.id}/${index}.cpp`);
    assert.equal(file?.content, `int draft${index};`, '私有题的用户草稿应独立保存');
  }
  assert.ok(!files.some((file) => file.path.startsWith(`private-${entry.id}/`) && /\/(workspace\.json|.*\.md)$/.test(file.path)),
    '私有题不应自动创建绑定清单和题面存档');
  const stored = JSON.stringify([origin, await page.evaluate(() => ({ ...sessionStorage }))]);
  assert.ok(!/FixtureVault|fixture-vault-/.test(stored), '存储中不应出现解密后的比赛名、题名、题面、样例或私有题 ID');
  assert.ok(!stored.includes(password), '未勾选记住密码时不应保存密码');
  await page.reload();
  await unlock.waitFor();
  assert.equal(downloads, 1, '同场切题应复用已解密数据，未记住密码时刷新应上锁');
  assert.deepEqual(errors, []);
  console.log('私有题切换、Monaco 复用、双向动画、独立草稿保存、明文存储和刷新上锁通过');
} finally {
  await browser.close();
}
