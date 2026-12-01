import assert from 'node:assert/strict';
import { chromium } from 'playwright';

/**
 * IDE 快捷键回归（lib/ide-keymap.mjs + components/ide/useIdeShortcuts.js）。
 *
 * 覆盖三类事：
 *  1. 接管是否生效：快速打开、文件树、新建文件、关标签、切标签、自动换行、
 *     字号缩放、快捷键一览；
 *  2. 作用域是否正确：输入框里按 ⌘B 不能把侧栏关掉；焦点在 IDE 外（题面）
 *     按 ⌘B 不能触发；焦点回到编辑器后恢复；
 *  3. 设置开关：cp.keymap=false 后页面级接管全部失效。
 *
 * 运行：node e2e/ide-shortcuts.js（可设 BASE_URL，默认 127.0.0.1:3096）
 */

const base = process.env.BASE_URL || 'http://127.0.0.1:3096';
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const CP_KEY = 'ysc-cp-settings-v1';

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await context.addInitScript(() => {
  try {
    localStorage.setItem('ac-seen-version-v1', '99.99.99'); // 关掉版本更新弹窗
  } catch {}
});
const page = await context.newPage();
const issues = [];
page.on('pageerror', (e) => issues.push(e.message));

const editorTabs = () =>
  page.evaluate(() =>
    [...document.querySelectorAll('[aria-label="代码编辑器"] [role="tablist"] [role="tab"]')].map((el) =>
      el.textContent.trim(),
    ),
  );
const activeTab = () =>
  page.evaluate(
    () =>
      document
        .querySelector('[aria-label="代码编辑器"] [role="tablist"] [role="tab"][aria-selected="true"]')
        ?.textContent.trim() || '',
  );
const cp = () => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || '{}'), CP_KEY);

try {
  // ---------- /ide ----------
  await page.goto(`${base}/ide`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.vsc [aria-label="代码编辑器"] .monaco-editor', { timeout: 90_000 });
  await page.waitForTimeout(1200);

  // 1. ⌘P 快速打开
  await page.keyboard.press(`${MOD}+p`);
  const quick = page.locator('[role="dialog"][aria-label="快速打开"]');
  await quick.waitFor({ state: 'visible', timeout: 10_000 });

  // 2. 输入框里按 ⌘B 不能关侧栏（作用域：input 只放行保存/帮助）
  const filesPanel = page.locator('[aria-label="文件管理"]');
  const before = await filesPanel.isVisible();
  await page.keyboard.press(`${MOD}+b`);
  await page.waitForTimeout(200);
  assert.equal(await filesPanel.isVisible(), before, '输入框里按 ⌘B 不应切换侧栏');
  await page.keyboard.press('Escape');
  await quick.waitFor({ state: 'hidden', timeout: 10_000 });

  // 3. ⇧⌘E 显示文件树（若左栏被关掉会重新打开）
  await page.keyboard.press('Escape');
  await page.keyboard.press(`${MOD}+Shift+e`);
  await page.waitForTimeout(300);
  await filesPanel.waitFor({ state: 'visible', timeout: 10_000 });

  // 4. Alt+N 新建文件（行内输入框）
  await page.keyboard.press('Alt+n');
  const nameInput = page.locator('input[aria-label="文件名"]');
  await nameInput.waitFor({ state: 'visible', timeout: 10_000 });
  await nameInput.fill('shortcut-demo.cpp');
  await nameInput.press('Enter');
  await page.waitForTimeout(600);
  assert.ok((await editorTabs()).some((t) => t.includes('shortcut-demo.cpp')), 'Alt+N 应新建并打开文件');

  // 5. Ctrl+Alt+→ 切到下一个标签
  const tabsBefore = await editorTabs();
  assert.ok(tabsBefore.length >= 2, `需要至少两个标签才能测切换：${JSON.stringify(tabsBefore)}`);
  const activeBefore = await activeTab();
  await page.keyboard.press('Control+Alt+ArrowRight');
  await page.waitForTimeout(300);
  assert.notEqual(await activeTab(), activeBefore, 'Ctrl+Alt+→ 应切到下一个标签');

  // 6. Alt+W 关闭当前标签（macOS 用 ⌃W）
  const closeKey = process.platform === 'darwin' ? 'Control+w' : 'Alt+w';
  const countBefore = (await editorTabs()).length;
  await page.keyboard.press(closeKey);
  await page.waitForTimeout(400);
  assert.equal((await editorTabs()).length, countBefore - 1, '关闭标签后数量应减一');

  // 7. Alt+Z 切换自动换行
  const wrapBefore = (await cp()).wordWrap !== false;
  await page.keyboard.press('Alt+z');
  await page.waitForTimeout(300);
  assert.equal((await cp()).wordWrap, !wrapBefore, 'Alt+Z 应切换自动换行');

  // 8. ⌥⌘= 放大编辑器字号
  const sizeBefore = (await cp()).editorFontSize ?? 13;
  await page.keyboard.press(`${MOD}+Alt+=`);
  await page.waitForTimeout(300);
  assert.equal((await cp()).editorFontSize, sizeBefore + 1, '⌥⌘= 应放大字号');

  // 9. ⇧⌘/ 快捷键一览
  await page.keyboard.press(`${MOD}+Shift+/`);
  const help = page.locator('[role="dialog"][aria-labelledby="ide-shortcuts-title"]');
  await help.waitFor({ state: 'visible', timeout: 10_000 });
  const helpText = await help.innerText();
  assert.ok(helpText.includes('键盘快捷键'), '应显示标题');
  assert.ok(helpText.includes('切换终端'), '应列出终端快捷键');
  assert.ok(helpText.includes('浏览器保留'), '应说明浏览器保留键');
  await page.keyboard.press('Escape');
  await help.waitFor({ state: 'hidden', timeout: 10_000 });

  // ---------- 设置关闭后不再接管 ----------
  await page.evaluate((k) => {
    const cur = JSON.parse(localStorage.getItem(k) || '{}');
    localStorage.setItem(k, JSON.stringify({ ...cur, keymap: false }));
  }, CP_KEY);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.vsc [aria-label="代码编辑器"] .monaco-editor', { timeout: 90_000 });
  await page.waitForTimeout(800);
  await page.keyboard.press(`${MOD}+p`);
  await page.waitForTimeout(600);
  assert.equal(await quick.count(), 0, '关闭接管后 ⌘P 不应打开快速打开');

  // ---------- 题目页：作用域与输入框豁免 ----------
  await page.evaluate((k) => {
    const cur = JSON.parse(localStorage.getItem(k) || '{}');
    localStorage.setItem(k, JSON.stringify({ ...cur, keymap: true }));
  }, CP_KEY);
  await page.goto(`${base}/problems/atcoder/abc001_1`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#compiler-panel .monaco-editor', { timeout: 90_000 });
  await page.waitForTimeout(1500);

  // compact 布局默认收起左栏（useWorkbenchLayout 的题目页默认 leftOpen:false），
  // 所以文件管理初始不在 DOM 里——不能等它可见，要先证明它「不存在」。
  const problemFiles = page.locator('#compiler-panel [aria-label="文件管理"]');
  assert.equal(await problemFiles.count(), 0, '题目页内嵌 IDE 默认收起左侧栏（文件管理不渲染）');

  // 焦点在编辑器内按 ⌘B：打开左栏
  await page.locator('#compiler-panel .monaco-editor').click();
  await page.waitForTimeout(200);
  await page.keyboard.press(`${MOD}+b`);
  await problemFiles.first().waitFor({ state: 'visible', timeout: 10_000 });

  // 焦点移到题面（IDE 外）后按 ⌘B：不应触发（作用域只有 IDE 容器）
  await page.locator('main').click({ position: { x: 5, y: 5 } });
  await page.waitForTimeout(200);
  await page.keyboard.press(`${MOD}+b`);
  await page.waitForTimeout(400);
  assert.equal(await problemFiles.first().isVisible(), true, '焦点在题面时 ⌘B 不应影响 IDE');

  // ---------- 模拟赛编译器分栏（CompilerDock）：同一注册表 + 同一作用域 ----------
  const simId = 'ide-shortcuts-sim';
  await page.evaluate(([key, id]) => {
    const contest = {
      id,
      name: '快捷键回归',
      minutes: 0,
      sort: { by: 'original', dir: 'asc' },
      createdAt: Date.now(),
      elapsedMs: 0,
      runningSince: null,
      activeProblem: null,
      activeProblemSince: null,
      problemTimes: {},
      completed: {},
      problems: [
        { platform: 'atcoder', id: 'abc001_1', points: 1, key: 'atcoder:abc001_1' },
        { platform: 'atcoder', id: 'abc001_2', points: 1, key: 'atcoder:abc001_2' },
      ],
    };
    localStorage.setItem(key, JSON.stringify([contest]));
  }, ['ac-simulator-contests-v1', simId]);
  await page.goto(`${base}/contests/sim/${simId}/problems/1`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#compiler-panel .monaco-editor', { timeout: 90_000 });
  await page.waitForTimeout(1200);

  // 焦点在分栏内：⇧⌘/ 打开一览
  await page.locator('#compiler-panel .monaco-editor').click();
  await page.waitForTimeout(200);
  await page.keyboard.press(`${MOD}+Shift+/`);
  await help.waitFor({ state: 'visible', timeout: 10_000 });
  await page.keyboard.press('Escape');
  await help.waitFor({ state: 'hidden', timeout: 10_000 });

  // 焦点在题面（分栏外）：⇧⌘/ 不应打开
  await page.locator('main').click({ position: { x: 5, y: 5 } });
  await page.waitForTimeout(200);
  await page.keyboard.press(`${MOD}+Shift+/`);
  await page.waitForTimeout(500);
  assert.equal(await help.count(), 0, '焦点在题面时不应触发模拟赛分栏的快捷键');

  assert.deepEqual(issues, [], `页面不应有 JS 异常：${issues.join('; ')}`);
  console.log('✅ IDE 快捷键：通过（接管 / 作用域 / 设置开关）');
} catch (err) {
  console.error('❌ IDE 快捷键：失败');
  console.error(err);
  for (const msg of issues) console.error('页面异常:', msg);
  process.exitCode = 1;
} finally {
  await browser.close();
}
