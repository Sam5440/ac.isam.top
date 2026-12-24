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

async function dragEdgeTo(page, panel, edgeId, targetX, targetY) {
  const edge = panel.locator(`[data-resize-edge="${edgeId}"]`);
  const box = await edge.boundingBox();
  assert.ok(box, `Edge handle ${edgeId} should have boundingBox`);
  const sx = box.x + box.width / 2;
  const sy = box.y + box.height / 2;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(targetX, targetY, { steps: 6 });
  await page.mouse.up();
}

async function dragEdgeBy(page, panel, edgeId, dx, dy) {
  const edge = panel.locator(`[data-resize-edge="${edgeId}"]`);
  const box = await edge.boundingBox();
  assert.ok(box, `Edge handle ${edgeId} should have boundingBox`);
  const sx = box.x + box.width / 2;
  const sy = box.y + box.height / 2;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx + dx, sy + dy, { steps: 6 });
  await page.mouse.up();
}

const browser = await chromium.launch({ channel: 'chromium', headless: true });

try {
  // ---------- 1. 桌面端亮色主题：四边与四角缩放、锚点稳定、持久化、顶栏交互 ----------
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

  // 默认非模态、与页面同级：不锁页面滚动，不抢占顶栏层级，窗口外仍可滚动页面
  assert.equal(await panel.evaluate((el) => el.matches(':modal')), false, '默认不应以模态 top layer 打开');
  assert.equal(await panel.getAttribute('data-chat-float-on-top'), 'false');
  const layers = await page.evaluate(() => ({
    panel: Number.parseInt(getComputedStyle(document.querySelector('dialog[aria-label="AI 对话"]')).zIndex, 10),
    header: Number.parseInt(getComputedStyle(document.querySelector('header')).zIndex, 10),
    bodyOverflow: getComputedStyle(document.body).overflow,
  }));
  const defaultPanelZ = layers.panel;
  assert.ok(layers.panel > layers.header, `默认层级 ${layers.panel} 应高于页面顶栏 ${layers.header}，避免手柄与标题栏被挡住`);
  assert.ok(layers.panel < 90, `默认层级 ${layers.panel} 应低于 Toast/菜单等上层浮层，不抢占最顶层`);
  assert.notEqual(layers.bodyOverflow, 'hidden', '打开对话后页面不应被锁滚动');
  await page.evaluate(() => window.scrollTo(0, 0));
  const scrollBefore = await page.evaluate(() => window.scrollY);
  await page.mouse.move(120, 320);
  await page.mouse.wheel(0, 360);
  await page.waitForTimeout(250);
  const scrollAfter = await page.evaluate(() => window.scrollY);
  assert.ok(scrollAfter > scrollBefore, `打开 AI 对话时窗口外应可滚动页面（${scrollBefore} → ${scrollAfter}）`);
  await page.evaluate(() => window.scrollTo(0, 0));
  // 点击下层页面空白区域只应命中原页面，不关闭也不阻塞对话窗口
  await page.locator('main').click({ position: { x: 4, y: 4 } });
  assert.equal(await panel.isVisible(), true, '点击窗口外页面元素不应关闭对话窗口');
  // 题目页嵌入 IDE 自动建工作区时会弹出右侧 toast（高于默认平级窗口），先关闭避免遮住右下角缩放手柄
  for (let i = 0; i < 20; i += 1) {
    const toastButton = page.locator('.toast-in button').first();
    if (await toastButton.isVisible().catch(() => false)) {
      await toastButton.click({ timeout: 2_000 }).catch(() => {});
    }
    await page.waitForTimeout(100);
  }

  // 确认四个角与四条边手柄存在且计算光标样式正确
  const corners = panel.locator('[data-resize-corner]');
  const edges = panel.locator('[data-resize-edge]');
  assert.equal(await corners.count(), 4);
  assert.equal(await edges.count(), 4);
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
  const expectedEdgeCursors = { n: 'ns-resize', e: 'ew-resize', s: 'ns-resize', w: 'ew-resize' };
  for (const [id, expectedCursor] of Object.entries(expectedEdgeCursors)) {
    const handle = panel.locator(`[data-resize-edge="${id}"]`);
    await handle.waitFor({ state: 'visible' });
    const cursor = await handle.evaluate((el) => getComputedStyle(el).cursor);
    assert.equal(cursor, expectedCursor, `${id} edge cursor mismatch`);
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

  // 依次验证四条边：向外放大 -> 向内缩小停在 400 -> 恢复，且只改变对应边
  const edgeResizeCases = [
    { id: 'w', grow: [-60, 0], shrink: [600, 0], restore: [-150, 0], anchor: 'r', axis: 'x' },
    { id: 'e', grow: [60, 0], shrink: [-600, 0], restore: [150, 0], anchor: 'l', axis: 'x' },
    { id: 'n', grow: [0, -40], shrink: [0, 600], restore: [0, -150], anchor: 'b', axis: 'y' },
    { id: 's', grow: [0, 40], shrink: [0, -600], restore: [0, 150], anchor: 't', axis: 'y' },
  ];
  for (const c of edgeResizeCases) {
    const beforeGrow = await panel.boundingBox();
    const a0 = anchorPoint(beforeGrow, c.anchor);
    await dragEdgeBy(page, panel, c.id, c.grow[0], c.grow[1]);
    const afterGrow = await panel.boundingBox();
    const a1 = anchorPoint(afterGrow, c.anchor);
    if (c.axis === 'x') {
      assert.ok(afterGrow.width >= beforeGrow.width + 45, `${c.id} edge should grow width`);
      approx(afterGrow.height, beforeGrow.height, `${c.id} edge keeps height`);
      approx(a1.ax, a0.ax, `${c.id} grow anchor X`);
    } else {
      assert.ok(afterGrow.height >= beforeGrow.height + 25, `${c.id} edge should grow height`);
      approx(afterGrow.width, beforeGrow.width, `${c.id} edge keeps width`);
      approx(a1.ay, a0.ay, `${c.id} grow anchor Y`);
    }

    await dragEdgeBy(page, panel, c.id, c.shrink[0], c.shrink[1]);
    const afterShrink = await panel.boundingBox();
    const a2 = anchorPoint(afterShrink, c.anchor);
    if (c.axis === 'x') {
      approx(afterShrink.width, 400, `${c.id} edge min width`);
      approx(afterShrink.height, beforeGrow.height, `${c.id} edge keeps height on shrink`);
      approx(a2.ax, a0.ax, `${c.id} shrink anchor X`);
    } else {
      approx(afterShrink.height, 400, `${c.id} edge min height`);
      approx(afterShrink.width, beforeGrow.width, `${c.id} edge keeps width on shrink`);
      approx(a2.ay, a0.ay, `${c.id} shrink anchor Y`);
    }

    await dragEdgeBy(page, panel, c.id, c.restore[0], c.restore[1]);
    const restored = await panel.boundingBox();
    approx(restored.width, beforeGrow.width, `${c.id} edge restore width`);
    approx(restored.height, beforeGrow.height, `${c.id} edge restore height`);
  }

  // 拖拽上边与左边到视口外时，边仍被钳制在 16px 留白内且对边不动
  const beforeEdgeClamp = await panel.boundingBox();
  await dragEdgeTo(page, panel, 'n', beforeEdgeClamp.x + beforeEdgeClamp.width / 2, 8);
  const clampedTop = await panel.boundingBox();
  approx(clampedTop.y, 16, 'top edge clamp');
  approx(clampedTop.y + clampedTop.height, beforeEdgeClamp.y + beforeEdgeClamp.height, 'top edge anchor bottom');
  await dragEdgeBy(page, panel, 'n', 0, beforeEdgeClamp.y - clampedTop.y);
  await dragEdgeTo(page, panel, 'w', 8, beforeEdgeClamp.y + beforeEdgeClamp.height / 2);
  const clampedLeft = await panel.boundingBox();
  approx(clampedLeft.x, 16, 'left edge clamp');
  approx(clampedLeft.x + clampedLeft.width, beforeEdgeClamp.x + beforeEdgeClamp.width, 'left edge anchor right');
  await dragEdgeBy(page, panel, 'w', beforeEdgeClamp.x - clampedLeft.x, 0);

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
  assert.equal(await edges.count(), 0);
  await panel.getByRole('button', { name: '还原窗口', exact: true }).click();
  assert.equal(await corners.count(), 4);
  assert.equal(await edges.count(), 4);

  // 窗口本身不再有遮罩：点窗口外空白处不关闭，点「关闭」按钮才关闭
  await page.mouse.click(6, 6);
  assert.equal(await panel.isVisible(), true, '点击窗口外空白处不应关闭非模态对话窗口');
  await panel.getByRole('button', { name: '关闭', exact: true }).click();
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
  assert.equal(await panel.locator('[data-resize-edge]').count(), 4);
  for (const id of ['nw', 'ne', 'sw', 'se']) {
    const arc = panel.locator(`[data-resize-corner="${id}"] > span`);
    const borderColor = await arc.evaluate((el) => {
      const s = getComputedStyle(el);
      return s.borderTopColor || s.borderBottomColor;
    });
    assert.ok(borderColor && borderColor !== 'rgba(0, 0, 0, 0)', `${id} dark border visible`);
  }

  // ---------- 2b. 设置开启「浮于上层」后抬高窗口层级，但仍保持非模态可交互 ----------
  await page.evaluate((k) => {
    const raw = JSON.parse(localStorage.getItem(k) || '{}');
    raw.chat = { ...(raw.chat || {}), floatOnTop: true };
    localStorage.setItem(k, JSON.stringify(raw));
  }, SETTINGS_KEY);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await fab.waitFor({ state: 'visible', timeout: 60_000 });
  await fab.click();
  await panel.waitFor({ state: 'visible', timeout: 30_000 });
  assert.equal(await panel.getAttribute('data-chat-float-on-top'), 'true');
  const topLayers = await page.evaluate(() => ({
    panel: Number.parseInt(getComputedStyle(document.querySelector('dialog[aria-label="AI 对话"]')).zIndex, 10),
    header: Number.parseInt(getComputedStyle(document.querySelector('header')).zIndex, 10),
    modal: document.querySelector('dialog[aria-label="AI 对话"]')?.matches(':modal'),
  }));
  assert.ok(topLayers.panel > topLayers.header, `浮于上层时层级 ${topLayers.panel} 应高于顶栏 ${topLayers.header}`);
  assert.ok(topLayers.panel > defaultPanelZ, `开启浮于上层后层级 ${topLayers.panel} 应高于默认 ${defaultPanelZ}`);
  assert.equal(topLayers.modal, false, '浮于上层也不应使用模态 top layer 锁定页面');
  await panel.getByRole('button', { name: '关闭', exact: true }).click();
  await panel.waitFor({ state: 'hidden', timeout: 5_000 });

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
  assert.equal(await mobilePanel.locator('[data-resize-edge]').count(), 0);
  assert.deepEqual(mobileErrors, []);
  await mobileCtx.close();

  console.log('✅ AI 对话浮窗非模态平级/上层切换、页面可滚动交互、四边与四角拖拽缩放、边界钳制、锚点稳定、持久化、亮暗主题与移动端隔离验证通过');
} finally {
  await browser.close();
}
