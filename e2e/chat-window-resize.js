import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const SETTINGS_KEY = 'stmt-settings-v1';
const GEOMETRY_KEY = 'stmt-chat-float-v1';

function approx(actual, expected, label, tolerance = 2) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${label}: expected ~${expected} (±${tolerance}), got ${actual}`,
  );
}

async function dragCornerTo(page, panel, cornerId, targetX, targetY) {
  const corner = panel.locator(`[data-resize-corner="${cornerId}"]`);
  const box = await corner.boundingBox();
  assert.ok(box, `Corner handle ${cornerId} should have boundingBox`);
  const sx = box.x + box.width / 2;
  const sy = box.y + box.height / 2;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(targetX, targetY, { steps: 6 });
  await page.mouse.up();
}

async function dragCornerBy(page, panel, cornerId, dx, dy) {
  const corner = panel.locator(`[data-resize-corner="${cornerId}"]`);
  const box = await corner.boundingBox();
  assert.ok(box, `Corner handle ${cornerId} should have boundingBox`);
  const sx = box.x + box.width / 2;
  const sy = box.y + box.height / 2;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx + dx, sy + dy, { steps: 6 });
  await page.mouse.up();
}

const browser = await chromium.launch({ channel: 'chromium', headless: true });

try {
  // ---------- 1. 桌面端亮色主题：四角缩放、对角锚定、遮罩防误关、持久化、顶栏交互 ----------
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  await context.addInitScript(
    ([settingsKey]) => {
      try {
        localStorage.setItem('ac-seen-version-v1', '99.99.99');
        if (!localStorage.getItem(settingsKey)) {
          localStorage.setItem(settingsKey, JSON.stringify({ theme: 'light', chat: { source: 'inline' } }));
        }
      } catch {}
    },
    [SETTINGS_KEY],
  );

  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto(`${base}/problems/atcoder/abc007_1`, { waitUntil: 'domcontentloaded' });
  const fab = page.getByRole('button', { name: 'AI 对话', exact: true });
  await fab.waitFor({ state: 'visible', timeout: 60_000 });
  await fab.click();

  const panel = page.getByRole('dialog', { name: 'AI 对话', exact: true });
  await panel.waitFor({ state: 'visible', timeout: 30_000 });
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('dark')), false);

  // 确认四个角手柄存在且计算光标样式正确
  const corners = panel.locator('[data-resize-corner]');
  assert.equal(await corners.count(), 4);
  const expectedCursors = {
    nw: 'nwse-resize',
    ne: 'nesw-resize',
    sw: 'nesw-resize',
    se: 'nwse-resize',
  };
  for (const [id, expectedCursor] of Object.entries(expectedCursors)) {
    const handle = panel.locator(`[data-resize-corner="${id}"]`);
    await handle.waitFor({ state: 'visible' });
    const cursor = await handle.evaluate((el) => getComputedStyle(el).cursor);
    assert.equal(cursor, expectedCursor, `${id} cursor mismatch`);
  }

  // 依次验证四个角：向外放大 -> 向内缩小超限停在 400x400 -> 恢复适中尺寸
  const cases = [
    { id: 'nw', grow: [-60, -40], shrink: [600, 600], restore: [-200, -200], anchor: 'rb' },
    { id: 'ne', grow: [60, -40], shrink: [-600, 600], restore: [200, -200], anchor: 'lb' },
    { id: 'sw', grow: [-60, 40], shrink: [600, -600], restore: [-200, 200], anchor: 'rt' },
    { id: 'se', grow: [60, 40], shrink: [-600, -600], restore: [150, 150], anchor: 'lt' },
  ];

  const anchorPoint = (box, anchor) => ({
    ax: anchor.includes('r') ? box.x + box.width : box.x,
    ay: anchor.includes('b') ? box.y + box.height : box.y,
  });

  for (const c of cases) {
    const beforeGrow = await panel.boundingBox();
    const a0 = anchorPoint(beforeGrow, c.anchor);

    await dragCornerBy(page, panel, c.id, c.grow[0], c.grow[1]);
    assert.equal(await panel.isVisible(), true);
    const afterGrow = await panel.boundingBox();
    const a1 = anchorPoint(afterGrow, c.anchor);
    assert.ok(afterGrow.width >= beforeGrow.width + 45, `${c.id} should grow width`);
    assert.ok(afterGrow.height >= beforeGrow.height + 25, `${c.id} should grow height`);
    approx(a1.ax, a0.ax, `${c.id} grow anchor X`);
    approx(a1.ay, a0.ay, `${c.id} grow anchor Y`);

    await dragCornerBy(page, panel, c.id, c.shrink[0], c.shrink[1]);
    assert.equal(await panel.isVisible(), true);
    const afterShrink = await panel.boundingBox();
    const a2 = anchorPoint(afterShrink, c.anchor);
    approx(afterShrink.width, 400, `${c.id} min width`);
    approx(afterShrink.height, 400, `${c.id} min height`);
    approx(a2.ax, a0.ax, `${c.id} shrink anchor X`);
    approx(a2.ay, a0.ay, `${c.id} shrink anchor Y`);

    await dragCornerBy(page, panel, c.id, c.restore[0], c.restore[1]);
    assert.equal(await panel.isVisible(), true);
  }

  // 依次从四角拖出视口 16px 留白并在遮罩区域松手：窗口贴边且绝不误关
  const edgeCases = [
    { id: 'nw', target: [8, 8], anchor: 'rb', expectLeft: 16, expectTop: 16, restore: [360, 220] },
    { id: 'ne', target: [1432, 8], anchor: 'lb', expectRight: 1424, expectTop: 16, restore: [-400, 220] },
    { id: 'sw', target: [8, 892], anchor: 'rt', expectLeft: 16, expectBottom: 884, restore: [360, -240] },
    { id: 'se', target: [1432, 892], anchor: 'lt', expectRight: 1424, expectBottom: 884, restore: [-500, -160] },
  ];

  for (const ec of edgeCases) {
    const before = await panel.boundingBox();
    const a0 = anchorPoint(before, ec.anchor);
    await dragCornerTo(page, panel, ec.id, ec.target[0], ec.target[1]);
    assert.equal(await panel.isVisible(), true, `${ec.id} dragging onto backdrop must not close dialog`);
    const after = await panel.boundingBox();
    const a1 = anchorPoint(after, ec.anchor);
    approx(a1.ax, a0.ax, `${ec.id} edge clamp anchor X`);
    approx(a1.ay, a0.ay, `${ec.id} edge clamp anchor Y`);
    if (ec.expectLeft !== undefined) approx(after.x, ec.expectLeft, `${ec.id} left margin`);
    if (ec.expectTop !== undefined) approx(after.y, ec.expectTop, `${ec.id} top margin`);
    if (ec.expectRight !== undefined) approx(after.x + after.width, ec.expectRight, `${ec.id} right margin`);
    if (ec.expectBottom !== undefined) approx(after.y + after.height, ec.expectBottom, `${ec.id} bottom margin`);

    await dragCornerBy(page, panel, ec.id, ec.restore[0], ec.restore[1]);
    assert.equal(await panel.isVisible(), true);
  }

  // 校验持久化写入 localStorage，刷新重开后位置与大小一致恢复
  const finalBox = await panel.boundingBox();
  const stored = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)), GEOMETRY_KEY);
  assert.ok(stored, 'Geometry should be saved to localStorage');
  approx(stored.x, finalBox.x, 'stored x');
  approx(stored.y, finalBox.y, 'stored y');
  approx(stored.w, finalBox.width, 'stored w');
  approx(stored.h, finalBox.height, 'stored h');

  await page.reload({ waitUntil: 'domcontentloaded' });
  await fab.waitFor({ state: 'visible', timeout: 60_000 });
  await fab.click();
  await panel.waitFor({ state: 'visible', timeout: 30_000 });
  const reloadedBox = await panel.boundingBox();
  approx(reloadedBox.x, finalBox.x, 'reloaded x');
  approx(reloadedBox.y, finalBox.y, 'reloaded y');
  approx(reloadedBox.width, finalBox.width, 'reloaded width');
  approx(reloadedBox.height, finalBox.height, 'reloaded height');

  // 顶栏按钮未被左上/右上角手柄遮挡，最大化隐藏四角，还原恢复四角
  await panel.getByRole('button', { name: 'DeepSeek', exact: true }).click();
  assert.equal(await panel.getByRole('button', { name: 'DeepSeek', exact: true }).getAttribute('aria-pressed'), 'true');
  await panel.getByRole('button', { name: '站内 AI', exact: true }).click();
  assert.equal(await panel.getByRole('button', { name: '站内 AI', exact: true }).getAttribute('aria-pressed'), 'true');

  await panel.getByRole('button', { name: '放大窗口', exact: true }).click();
  assert.equal(await corners.count(), 0);
  await panel.getByRole('button', { name: '还原窗口', exact: true }).click();
  assert.equal(await corners.count(), 4);

  // 直接点击遮罩空白处仍应正常关闭浮窗
  await page.mouse.click(6, 6);
  await panel.waitFor({ state: 'hidden', timeout: 5_000 });

  // 重新打开并点右上角「关闭」按钮（验证 ne 手柄不遮挡关闭按钮）
  await fab.click();
  await panel.waitFor({ state: 'visible', timeout: 10_000 });
  await panel.getByRole('button', { name: '关闭', exact: true }).click();
  await panel.waitFor({ state: 'hidden', timeout: 5_000 });

  // ---------- 2. 暗色主题下四角手柄与外观校验 ----------
  await page.evaluate((k) => {
    const raw = JSON.parse(localStorage.getItem(k) || '{}');
    raw.theme = 'dark';
    localStorage.setItem(k, JSON.stringify(raw));
  }, SETTINGS_KEY);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await fab.waitFor({ state: 'visible', timeout: 60_000 });
  await page.waitForFunction(() => document.documentElement.classList.contains('dark'));
  await fab.click();
  await panel.waitFor({ state: 'visible', timeout: 30_000 });
  assert.equal(await corners.count(), 4);
  for (const id of ['nw', 'ne', 'sw', 'se']) {
    const arc = panel.locator(`[data-resize-corner="${id}"] > span`);
    const borderColor = await arc.evaluate((el) => {
      const s = getComputedStyle(el);
      return s.borderTopColor || s.borderBottomColor;
    });
    assert.ok(borderColor && borderColor !== 'rgba(0, 0, 0, 0)', `${id} dark border visible`);
  }

  assert.deepEqual(pageErrors, []);
  await context.close();

  // ---------- 3. 移动端 compact 视口不渲染四角缩放手柄 ----------
  const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, serviceWorkers: 'block' });
  await mobileCtx.addInitScript(() => {
    try {
      localStorage.setItem('ac-seen-version-v1', '99.99.99');
    } catch {}
  });
  const mobilePage = await mobileCtx.newPage();
  const mobileErrors = [];
  mobilePage.on('pageerror', (err) => mobileErrors.push(err.message));
  await mobilePage.goto(`${base}/problems/atcoder/abc007_1`, { waitUntil: 'domcontentloaded' });
  await mobilePage.getByRole('button', { name: 'AI 对话', exact: true }).click();
  const mobilePanel = mobilePage.getByRole('dialog', { name: 'AI 对话', exact: true });
  await mobilePanel.waitFor({ state: 'visible', timeout: 30_000 });
  assert.equal(await mobilePanel.locator('[data-resize-corner]').count(), 0);
  assert.deepEqual(mobileErrors, []);
  await mobileCtx.close();

  console.log('✅ AI 对话浮窗四角拖拽缩放、锚点稳定、遮罩防误关、持久化、亮暗主题与移动端隔离验证通过');
} finally {
  await browser.close();
}
