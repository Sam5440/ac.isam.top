import assert from 'node:assert/strict';
import { chromium } from 'playwright';

import { APP_VERSION } from '../lib/changelog.js';

/**
 * IDE UI 优化 + 数据分级清理 + 版本更新弹窗 端到端回归：
 *  1. 题目页分栏 IDE 与 /ide 中，多选文件右键 & 顶部活动标签页右键菜单均紧贴鼠标（距离 ≤ 4px）；
 *  2. 详情界面合并到「设置」顶部，侧栏不再有独立「详情」标签；
 *  3. 「结构」栏位于左侧，右侧紧邻「活动标签」栏，并与顶部横排标签栏并存；
 *  4. 底部状态栏的字符统计、编码、语言版本默认隐藏，在设置里开启后立即显示；
 *  5. 全局设置页 /settings#data 提供三个清理子界面，清除 IDE 文件确实清空工作区；
 *  6. 检测到跨版本升级或线上更新版本时，弹出版本更新提示并展示旧版到最新版之间的全部变更。
 *
 * 运行：`BASE_URL=http://127.0.0.1:3468 node e2e/ide-ui-optimization.js`
 */

const base = process.env.BASE_URL || 'http://127.0.0.1:3468';
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

const browser = await chromium.launch({ headless: true });
const errors = [];

function menuDistanceToPoint(menuBox, x, y) {
  const dx = Math.min(Math.abs(menuBox.x - x), Math.abs(menuBox.x + menuBox.width - x));
  const dy = Math.min(Math.abs(menuBox.y - y), Math.abs(menuBox.y + menuBox.height - y));
  return { dx: Math.round(dx), dy: Math.round(dy) };
}

try {
  // ---------- A. 题目页半屏 IDE（含 .compiler-box transform）：右键紧贴鼠标 + 布局 ----------
  const pCtx = await browser.newContext({ viewport: { width: 1500, height: 950 } });
  const page = await pCtx.newPage();
  page.on('pageerror', (e) => errors.push(`problem: ${e.message}`));

  await page.goto(`${base}/problems/codeforces/1582F1`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[aria-label="代码编辑器"] [role="tablist"]', { timeout: 90_000 });
  await page.waitForTimeout(1500);

  // 1a. 顶部活动标签页右键菜单紧贴鼠标（在 .compiler-box transform 内部！）
  const topTab = page.locator('[aria-label="代码编辑器"] [role="tab"]').first();
  const topTabBox = await topTab.boundingBox();
  assert.ok(topTabBox, '应存在顶部活动标签页');
  const tabClickX = Math.round(topTabBox.x + topTabBox.width / 2);
  const tabClickY = Math.round(topTabBox.y + topTabBox.height / 2);
  await page.mouse.click(tabClickX, tabClickY, { button: 'right' });
  const tabMenu = page.locator('[role="menu"]').first();
  await tabMenu.waitFor({ state: 'visible', timeout: 5000 });
  const tabMenuBox = await tabMenu.boundingBox();
  assert.ok(tabMenuBox, '标签右键菜单应可见');
  const tabDist = menuDistanceToPoint(tabMenuBox, tabClickX, tabClickY);
  assert.ok(
    tabDist.dx <= 4 && tabDist.dy <= 4,
    `题目页顶部标签右键菜单未紧贴鼠标: click=(${tabClickX},${tabClickY}) menu=${JSON.stringify(tabMenuBox)} dist=${JSON.stringify(tabDist)}`,
  );
  await page.keyboard.press('Escape');

  // 1b. 打开左侧栏，检查「结构」在左侧且右侧紧邻「活动标签」
  if (!(await page.locator('aside[aria-label="左侧栏"]').count())) {
    await page.getByTitle(/切换左侧栏/).first().click();
    await page.waitForTimeout(400);
  }
  const leftAside = page.locator('aside[aria-label="左侧栏"]');
  const leftTabLabels = await leftAside
    .locator('> [role="tablist"] [role="tab"]')
    .evaluateAll((els) => els.map((el) => el.textContent.replace(/\d+$/, '').trim()));
  const outlineIdx = leftTabLabels.indexOf('结构');
  const activeTabsIdx = leftTabLabels.indexOf('活动标签');
  assert.ok(outlineIdx >= 0, `左侧栏应包含「结构」，实际：${JSON.stringify(leftTabLabels)}`);
  assert.equal(
    activeTabsIdx,
    outlineIdx + 1,
    `「活动标签」应紧邻「结构」右侧，实际顺序：${JSON.stringify(leftTabLabels)}`,
  );

  // 点击「活动标签」栏，确认竖排活动标签与顶部横排标签栏并存
  await leftAside.locator('> [role="tablist"] [role="tab"]', { hasText: '活动标签' }).click();
  await page.waitForTimeout(300);
  assert.equal(
    await page.locator('section[aria-label="活动标签页"] [role="tablist"]').getAttribute('aria-orientation'),
    'vertical',
  );
  assert.equal(
    await page.locator('[aria-label="代码编辑器"] [role="tablist"]').getAttribute('aria-orientation'),
    'horizontal',
  );

  // 1c. 切回「文件」，多选文件并右键：右键菜单必须紧贴鼠标！
  await leftAside.locator('> [role="tablist"] [role="tab"]', { hasText: '文件' }).click();
  await page.waitForTimeout(400);
  const firstDir = leftAside.locator('[role="treeitem"][aria-expanded] > div').first();
  if (await firstDir.count()) {
    const expanded = await leftAside.locator('[role="treeitem"][aria-expanded]').first().getAttribute('aria-expanded');
    if (expanded !== 'true') await firstDir.click();
    await page.waitForTimeout(300);
  }
  const treeRows = leftAside.locator('[role="treeitem"] > div');
  const rowCount = await treeRows.count();
  assert.ok(rowCount >= 2, `文件树应至少有 2 行，实际 ${rowCount}`);
  await treeRows.nth(0).click();
  await treeRows.nth(1).click({ modifiers: [MOD] });
  await page.waitForTimeout(300);
  const rowBox = await treeRows.nth(1).boundingBox();
  assert.ok(rowBox, '多选目标行应可见');
  const fileClickX = Math.round(rowBox.x + rowBox.width / 2);
  const fileClickY = Math.round(rowBox.y + rowBox.height / 2);
  await page.mouse.click(fileClickX, fileClickY, { button: 'right' });
  const fileMenu = page.locator('[role="menu"]').first();
  await fileMenu.waitFor({ state: 'visible', timeout: 5000 });
  const fileMenuBox = await fileMenu.boundingBox();
  assert.ok(fileMenuBox, '多选文件右键菜单应可见');
  const fileDist = menuDistanceToPoint(fileMenuBox, fileClickX, fileClickY);
  assert.ok(
    fileDist.dx <= 4 && fileDist.dy <= 4,
    `多选文件右键菜单未紧贴鼠标: click=(${fileClickX},${fileClickY}) menu=${JSON.stringify(fileMenuBox)} dist=${JSON.stringify(fileDist)}`,
  );
  await page.keyboard.press('Escape');

  // 2. 详情合并到「设置」顶部，右侧栏不再有独立「详情」标签
  const rightAside = page.locator('aside[aria-label="右侧栏"]');
  const rightTabLabels = await rightAside
    .locator('> [role="tablist"] [role="tab"]')
    .evaluateAll((els) => els.map((el) => el.textContent.replace(/\d+$/, '').trim()));
  assert.ok(!rightTabLabels.includes('详情'), `右侧栏不应再有独立「详情」标签：${JSON.stringify(rightTabLabels)}`);
  await rightAside.locator('> [role="tablist"] [role="tab"]', { hasText: '设置' }).click();
  await page.waitForTimeout(300);
  const firstSettingsGroupTitle = await rightAside.locator('section[aria-label="IDE 设置"] h3').first().innerText();
  assert.equal(firstSettingsGroupTitle.trim(), '详情', `设置顶部第一个分组应为「详情」，实际：${firstSettingsGroupTitle}`);
  const detailText = await rightAside.locator('[aria-label="详情"]').innerText();
  assert.ok(/创建时间/.test(detailText) && /最后编辑/.test(detailText) && /大小/.test(detailText) && /行数/.test(detailText));

  // 3. 底部状态栏默认隐藏字符统计、编码与语言版本，开启设置开关后立即显示
  const footer = page.locator('#compiler-panel footer').first();
  const initialFooterText = await footer.innerText();
  assert.ok(!/UTF-8/.test(initialFooterText), `默认状态栏应隐藏编码，实际：${initialFooterText}`);
  assert.ok(!/字符/.test(initialFooterText), `默认状态栏应隐藏字符统计，实际：${initialFooterText}`);
  assert.ok(!/C\+\+|Python|Markdown/.test(initialFooterText), `默认状态栏应隐藏语言版本，实际：${initialFooterText}`);

  await rightAside.getByRole('switch', { name: '显示字符统计' }).click();
  await rightAside.getByRole('switch', { name: '显示文件编码' }).click();
  await rightAside.getByRole('switch', { name: '显示语言与版本' }).click();
  await page.waitForTimeout(300);
  const enabledFooterText = await footer.innerText();
  assert.ok(/字符/.test(enabledFooterText), `开启后应显示字符统计：${enabledFooterText}`);
  assert.ok(/UTF-8/.test(enabledFooterText), `开启后应显示编码：${enabledFooterText}`);
  assert.ok(/C\+\+|Python|Markdown/.test(enabledFooterText), `开启后应显示语言版本：${enabledFooterText}`);

  await pCtx.close();

  // ---------- B. 全局设置页 /settings#data 三个数据清理子界面 ----------
  const sCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const sPage = await sCtx.newPage();
  sPage.on('pageerror', (e) => errors.push(`settings: ${e.message}`));

  // 先在 /ide 生成一个文件，再到设置页执行「清除 IDE 文件」验证真正清空
  await sPage.goto(`${base}/ide`, { waitUntil: 'domcontentloaded' });
  await sPage.waitForSelector('[aria-label="文件管理"]', { timeout: 90_000 });
  await sPage.waitForTimeout(800);

  await sPage.goto(`${base}/settings#data`, { waitUntil: 'domcontentloaded' });
  await sPage.waitForSelector('[aria-label="数据清理子界面"]', { timeout: 30_000 });
  const cleanupTabs = sPage.locator('[aria-label="数据清理子界面"] [role="tab"]');
  assert.equal(await cleanupTabs.count(), 3, '应有 3 个数据清理子界面');

  await cleanupTabs.nth(0).click();
  assert.ok(await sPage.getByRole('button', { name: /一键清除全部缓存 UI/ }).isVisible());

  await cleanupTabs.nth(2).click();
  assert.ok(await sPage.getByRole('button', { name: /一键清除全部数据/ }).isVisible());

  await cleanupTabs.nth(1).click();
  assert.ok(await sPage.getByRole('button', { name: /清除全部 IDE 内文件/ }).isVisible());
  sPage.once('dialog', (d) => d.accept());
  await sPage.getByRole('button', { name: /清除全部 IDE 内文件/ }).click();
  await sPage.waitForTimeout(600);
  const remainingFiles = await sPage.evaluate(async () => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('ac-ide', 2);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return new Promise((res, rej) => {
      const req = db.transaction('files', 'readonly').objectStore('files').getAll();
      req.onsuccess = () => res(req.result.length);
      req.onerror = () => rej(req.error);
    });
  });
  assert.equal(remainingFiles, 0, `清除 IDE 文件后 IndexedDB files 应为空，实际 ${remainingFiles}`);
  await sCtx.close();

  // ---------- C. 版本更新提示弹窗（跨版本升级 + 线上新版本） ----------
  const vCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const vPage = await vCtx.newPage();
  vPage.on('pageerror', (e) => errors.push(`version: ${e.message}`));

  await vPage.addInitScript(() => {
    if (!sessionStorage.getItem('__seeded_old_ver')) {
      sessionStorage.setItem('__seeded_old_ver', '1');
      localStorage.setItem('ac-seen-version-v1', '1.11.8');
    }
  });
  await vPage.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  const dialog = vPage.locator('[role="dialog"][aria-labelledby="ac-version-modal-title"]');
  await dialog.waitFor({ state: 'visible', timeout: 15_000 });
  const modalText = await dialog.innerText();
  assert.ok(
    modalText.includes('v1.11.8') && modalText.includes(`v${APP_VERSION}`),
    `弹窗应显示旧版到新版（v1.11.8 → v${APP_VERSION}）：${modalText}`,
  );
  assert.ok(
    modalText.includes('v1.11.11') && modalText.includes('v1.11.10') && modalText.includes('v1.11.9'),
    `弹窗应列出中间全部版本变更：${modalText}`,
  );
  await dialog.getByRole('button', { name: '我知道了' }).click();
  await dialog.waitFor({ state: 'hidden', timeout: 5000 });
  const storedVer = await vPage.evaluate(() => localStorage.getItem('ac-seen-version-v1'));
  assert.equal(storedVer, APP_VERSION, '确认后应写入最新已看版本号');

  // 刷新后同一版本不应重复弹窗
  await vPage.reload({ waitUntil: 'domcontentloaded' });
  await vPage.waitForTimeout(800);
  assert.equal(await dialog.count(), 0, '同一版本刷新后不应重复弹窗');

  // 模拟线上发现更新版本（当前版本的下一个补丁号）
  const [verMajor, verMinor, verPatch] = APP_VERSION.split('.').map((n) => Number.parseInt(n, 10));
  const ONLINE_VERSION = `${verMajor}.${verMinor}.${verPatch + 1}`;
  await vPage.route('**/ac-version.json', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        build: 'mock-next',
        version: ONLINE_VERSION,
        changelog: [
          { version: ONLINE_VERSION, date: '2026-12-01', title: '模拟新版本', changes: ['验证线上热更新检测提示'] },
        ],
      }),
    });
  });
  await vPage.reload({ waitUntil: 'domcontentloaded' });
  await dialog.waitFor({ state: 'visible', timeout: 15_000 });
  const onlineModalText = await dialog.innerText();
  assert.ok(
    onlineModalText.includes(`v${ONLINE_VERSION}`) && onlineModalText.includes('验证线上热更新检测提示'),
    `线上新版本弹窗内容不正确：${onlineModalText}`,
  );
  assert.ok(await dialog.getByRole('button', { name: /清除缓存并更新到最新版/ }).isVisible());
  await vCtx.close();

  assert.deepEqual(errors, [], `页面运行报错：${errors.join('; ')}`);
  console.log('ide-ui-optimization: ALL CHECKS PASSED');
} finally {
  await browser.close();
}
