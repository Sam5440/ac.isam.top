import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CHAT_RESIZE_CORNERS,
  CHAT_RESIZE_EDGES,
  CHAT_SIDEBAR_WIDTH,
  CHAT_WINDOW_DEFAULT,
  CHAT_WINDOW_MIN,
  CHAT_WINDOW_Z_INDEX,
  adjustFrameForSidebar,
  chatWindowZIndex,
  fitChatFrame,
  moveChatFrame,
  parseChatFrame,
  resizeChatFrame,
} from '../lib/chat-window.mjs';

const DESKTOP = { width: 1440, height: 900 };
const START_FRAME = { x: 400, y: 120, w: 620, h: 660 };

test('chatWindowZIndex 默认与页面同级，开启浮于上层后抬高图层', () => {
  assert.equal(chatWindowZIndex(false), CHAT_WINDOW_Z_INDEX.peer);
  assert.equal(chatWindowZIndex(undefined), CHAT_WINDOW_Z_INDEX.peer);
  assert.equal(chatWindowZIndex(true), CHAT_WINDOW_Z_INDEX.top);
  assert.ok(CHAT_WINDOW_Z_INDEX.top > CHAT_WINDOW_Z_INDEX.peer);
});

test('parseChatFrame 解析合法配置并在异常或非正尺寸时回退默认值', () => {
  assert.deepEqual(parseChatFrame(JSON.stringify({ x: 100, y: 80, w: 500, h: 520 })), {
    x: 100,
    y: 80,
    w: 500,
    h: 520,
  });
  assert.deepEqual(parseChatFrame({ x: 20, y: 30, w: 480, h: 500 }), {
    x: 20,
    y: 30,
    w: 480,
    h: 500,
  });
  assert.deepEqual(parseChatFrame('not-json'), CHAT_WINDOW_DEFAULT);
  assert.deepEqual(parseChatFrame(null), CHAT_WINDOW_DEFAULT);
  assert.deepEqual(parseChatFrame({ x: 10, y: 20, w: 0, h: 500 }), CHAT_WINDOW_DEFAULT);
  assert.deepEqual(parseChatFrame({ x: 10, y: 20, w: 500, h: -1 }), CHAT_WINDOW_DEFAULT);
  assert.deepEqual(parseChatFrame({ x: 10, w: 500, h: 500 }), CHAT_WINDOW_DEFAULT);
});

test('fitChatFrame 居中、窄屏/矮屏 compact、放大铺满与越界钳制', () => {
  const centered = fitChatFrame(CHAT_WINDOW_DEFAULT, DESKTOP, false);
  assert.equal(centered.compact, false);
  assert.equal(centered.w, 620);
  assert.equal(centered.h, 696);
  assert.equal(centered.x, (1440 - 620) / 2);
  assert.equal(centered.y, (900 - 696) / 2);

  const narrow = fitChatFrame(START_FRAME, { width: 390, height: 780 }, false);
  assert.deepEqual(narrow, { w: 376, h: 766, x: 7, y: 7, compact: true });

  const short = fitChatFrame(START_FRAME, { width: 1000, height: 400 }, false);
  assert.deepEqual(short, { w: 986, h: 386, x: 7, y: 7, compact: true });

  const expanded = fitChatFrame(START_FRAME, DESKTOP, true);
  assert.deepEqual(expanded, { w: 1408, h: 868, x: 16, y: 16, compact: false });

  const clamped = fitChatFrame({ x: -100, y: 1000, w: 300, h: 2000 }, DESKTOP, false);
  assert.deepEqual(clamped, { w: 400, h: 868, x: 16, y: 16, compact: false });
});

test('moveChatFrame 正常平移、贴边钳制且在 compact 下保持不变', () => {
  const moved = moveChatFrame(START_FRAME, 60, -40, DESKTOP);
  assert.deepEqual(moved, { x: 460, y: 80, w: 620, h: 660, compact: false });

  const clamped = moveChatFrame(START_FRAME, -900, 900, DESKTOP);
  assert.deepEqual(clamped, { x: 16, y: 900 - 660 - 16, w: 620, h: 660, compact: false });

  const mobile = moveChatFrame(START_FRAME, 50, 50, { width: 390, height: 780 });
  assert.deepEqual(mobile, { w: 376, h: 766, x: 7, y: 7, compact: true });
});

test('resizeChatFrame 配置包含四个角与四条边且光标方向正确', () => {
  assert.deepEqual(
    CHAT_RESIZE_CORNERS.map((c) => [c.id, c.cursor]),
    [
      ['nw', 'cursor-nwse-resize'],
      ['ne', 'cursor-nesw-resize'],
      ['sw', 'cursor-nesw-resize'],
      ['se', 'cursor-nwse-resize'],
    ],
  );
  assert.deepEqual(
    CHAT_RESIZE_EDGES.map((c) => [c.id, c.cursor]),
    [
      ['n', 'cursor-ns-resize'],
      ['e', 'cursor-ew-resize'],
      ['s', 'cursor-ns-resize'],
      ['w', 'cursor-ew-resize'],
    ],
  );
});

test('resizeChatFrame 四条边只改变对应边并忽略无关轴位移', () => {
  const right0 = START_FRAME.x + START_FRAME.w;
  const bottom0 = START_FRAME.y + START_FRAME.h;

  const west = resizeChatFrame(START_FRAME, 'w', -80, 999, DESKTOP);
  assert.deepEqual(west, { x: 320, y: 120, w: 700, h: 660, compact: false });
  assert.equal(west.x + west.w, right0);

  const east = resizeChatFrame(START_FRAME, 'e', 90, -999, DESKTOP);
  assert.deepEqual(east, { x: 400, y: 120, w: 710, h: 660, compact: false });
  assert.equal(east.x, START_FRAME.x);

  const north = resizeChatFrame(START_FRAME, 'n', 999, -50, DESKTOP);
  assert.deepEqual(north, { x: 400, y: 70, w: 620, h: 710, compact: false });
  assert.equal(north.y + north.h, bottom0);

  const south = resizeChatFrame(START_FRAME, 's', -999, 70, DESKTOP);
  assert.deepEqual(south, { x: 400, y: 120, w: 620, h: 730, compact: false });
  assert.equal(south.y, START_FRAME.y);
});

test('resizeChatFrame 四条边缩到最小尺寸与放大到视口边距时停住', () => {
  const right0 = START_FRAME.x + START_FRAME.w;
  const bottom0 = START_FRAME.y + START_FRAME.h;

  assert.deepEqual(resizeChatFrame(START_FRAME, 'w', 900, 0, DESKTOP), {
    x: right0 - CHAT_WINDOW_MIN.w,
    y: START_FRAME.y,
    w: CHAT_WINDOW_MIN.w,
    h: START_FRAME.h,
    compact: false,
  });
  assert.deepEqual(resizeChatFrame(START_FRAME, 'e', -900, 0, DESKTOP), {
    x: START_FRAME.x,
    y: START_FRAME.y,
    w: CHAT_WINDOW_MIN.w,
    h: START_FRAME.h,
    compact: false,
  });
  assert.deepEqual(resizeChatFrame(START_FRAME, 'n', 0, 900, DESKTOP), {
    x: START_FRAME.x,
    y: bottom0 - CHAT_WINDOW_MIN.h,
    w: START_FRAME.w,
    h: CHAT_WINDOW_MIN.h,
    compact: false,
  });
  assert.deepEqual(resizeChatFrame(START_FRAME, 's', 0, -900, DESKTOP), {
    x: START_FRAME.x,
    y: START_FRAME.y,
    w: START_FRAME.w,
    h: CHAT_WINDOW_MIN.h,
    compact: false,
  });

  assert.deepEqual(resizeChatFrame(START_FRAME, 'w', -1000, 0, DESKTOP), {
    x: 16,
    y: START_FRAME.y,
    w: right0 - 16,
    h: START_FRAME.h,
    compact: false,
  });
  assert.deepEqual(resizeChatFrame(START_FRAME, 'e', 1000, 0, DESKTOP), {
    x: START_FRAME.x,
    y: START_FRAME.y,
    w: DESKTOP.width - 16 - START_FRAME.x,
    h: START_FRAME.h,
    compact: false,
  });
  assert.deepEqual(resizeChatFrame(START_FRAME, 'n', 0, -1000, DESKTOP), {
    x: START_FRAME.x,
    y: 16,
    w: START_FRAME.w,
    h: bottom0 - 16,
    compact: false,
  });
  assert.deepEqual(resizeChatFrame(START_FRAME, 's', 0, 1000, DESKTOP), {
    x: START_FRAME.x,
    y: START_FRAME.y,
    w: START_FRAME.w,
    h: DESKTOP.height - 16 - START_FRAME.y,
    compact: false,
  });
});

test('resizeChatFrame 四角向外放大时尺寸增加且对角锚点严格不变', () => {
  const right0 = START_FRAME.x + START_FRAME.w;
  const bottom0 = START_FRAME.y + START_FRAME.h;

  const nw = resizeChatFrame(START_FRAME, 'nw', -80, -50, DESKTOP);
  assert.deepEqual(nw, { x: 320, y: 70, w: 700, h: 710, compact: false });
  assert.equal(nw.x + nw.w, right0);
  assert.equal(nw.y + nw.h, bottom0);

  const ne = resizeChatFrame(START_FRAME, 'ne', 90, -50, DESKTOP);
  assert.deepEqual(ne, { x: 400, y: 70, w: 710, h: 710, compact: false });
  assert.equal(ne.x, START_FRAME.x);
  assert.equal(ne.y + ne.h, bottom0);

  const sw = resizeChatFrame(START_FRAME, 'sw', -80, 70, DESKTOP);
  assert.deepEqual(sw, { x: 320, y: 120, w: 700, h: 730, compact: false });
  assert.equal(sw.x + sw.w, right0);
  assert.equal(sw.y, START_FRAME.y);

  const se = resizeChatFrame(START_FRAME, 'se', 90, 70, DESKTOP);
  assert.deepEqual(se, { x: 400, y: 120, w: 710, h: 730, compact: false });
  assert.equal(se.x, START_FRAME.x);
  assert.equal(se.y, START_FRAME.y);
});

test('resizeChatFrame 四角向内缩小时尺寸减小且对角锚点严格不变', () => {
  const right0 = START_FRAME.x + START_FRAME.w;
  const bottom0 = START_FRAME.y + START_FRAME.h;

  const nw = resizeChatFrame(START_FRAME, 'nw', 100, 120, DESKTOP);
  assert.deepEqual(nw, { x: 500, y: 240, w: 520, h: 540, compact: false });
  assert.equal(nw.x + nw.w, right0);
  assert.equal(nw.y + nw.h, bottom0);

  const ne = resizeChatFrame(START_FRAME, 'ne', -100, 120, DESKTOP);
  assert.deepEqual(ne, { x: 400, y: 240, w: 520, h: 540, compact: false });
  assert.equal(ne.x, START_FRAME.x);
  assert.equal(ne.y + ne.h, bottom0);

  const sw = resizeChatFrame(START_FRAME, 'sw', 100, -120, DESKTOP);
  assert.deepEqual(sw, { x: 500, y: 120, w: 520, h: 540, compact: false });
  assert.equal(sw.x + sw.w, right0);
  assert.equal(sw.y, START_FRAME.y);

  const se = resizeChatFrame(START_FRAME, 'se', -100, -120, DESKTOP);
  assert.deepEqual(se, { x: 400, y: 120, w: 520, h: 540, compact: false });
  assert.equal(se.x, START_FRAME.x);
  assert.equal(se.y, START_FRAME.y);
});

test('resizeChatFrame 缩小超限停在最小 400x400 且对角绝不滑动', () => {
  const right0 = START_FRAME.x + START_FRAME.w;
  const bottom0 = START_FRAME.y + START_FRAME.h;

  const nw = resizeChatFrame(START_FRAME, 'nw', 900, 900, DESKTOP);
  assert.deepEqual(nw, {
    x: right0 - CHAT_WINDOW_MIN.w,
    y: bottom0 - CHAT_WINDOW_MIN.h,
    w: CHAT_WINDOW_MIN.w,
    h: CHAT_WINDOW_MIN.h,
    compact: false,
  });

  const ne = resizeChatFrame(START_FRAME, 'ne', -900, 900, DESKTOP);
  assert.deepEqual(ne, {
    x: START_FRAME.x,
    y: bottom0 - CHAT_WINDOW_MIN.h,
    w: CHAT_WINDOW_MIN.w,
    h: CHAT_WINDOW_MIN.h,
    compact: false,
  });

  const sw = resizeChatFrame(START_FRAME, 'sw', 900, -900, DESKTOP);
  assert.deepEqual(sw, {
    x: right0 - CHAT_WINDOW_MIN.w,
    y: START_FRAME.y,
    w: CHAT_WINDOW_MIN.w,
    h: CHAT_WINDOW_MIN.h,
    compact: false,
  });

  const se = resizeChatFrame(START_FRAME, 'se', -900, -900, DESKTOP);
  assert.deepEqual(se, {
    x: START_FRAME.x,
    y: START_FRAME.y,
    w: CHAT_WINDOW_MIN.w,
    h: CHAT_WINDOW_MIN.h,
    compact: false,
  });
});

test('resizeChatFrame 放大超出视口 16px 留白时贴边停住且对角不移动', () => {
  const right0 = START_FRAME.x + START_FRAME.w;
  const bottom0 = START_FRAME.y + START_FRAME.h;

  const nw = resizeChatFrame(START_FRAME, 'nw', -1000, -1000, DESKTOP);
  assert.deepEqual(nw, { x: 16, y: 16, w: right0 - 16, h: bottom0 - 16, compact: false });

  const ne = resizeChatFrame(START_FRAME, 'ne', 1000, -1000, DESKTOP);
  assert.deepEqual(ne, { x: START_FRAME.x, y: 16, w: 1440 - 16 - START_FRAME.x, h: bottom0 - 16, compact: false });

  const sw = resizeChatFrame(START_FRAME, 'sw', -1000, 1000, DESKTOP);
  assert.deepEqual(sw, { x: 16, y: START_FRAME.y, w: right0 - 16, h: 900 - 16 - START_FRAME.y, compact: false });

  const se = resizeChatFrame(START_FRAME, 'se', 1000, 1000, DESKTOP);
  assert.deepEqual(se, {
    x: START_FRAME.x,
    y: START_FRAME.y,
    w: 1440 - 16 - START_FRAME.x,
    h: 900 - 16 - START_FRAME.y,
    compact: false,
  });
});

test('resizeChatFrame 在临界视口 768x420、NaN 位移与非法角标时保持安全', () => {
  const edgeScreen = { width: 768, height: 420 };
  const edgeStart = { x: 50, y: 16, w: 500, h: 388 };
  const shrunk = resizeChatFrame(edgeStart, 'nw', 999, 999, edgeScreen);
  assert.equal(shrunk.compact, false);
  assert.equal(shrunk.w, 400);
  assert.equal(shrunk.h, 388);
  assert.equal(shrunk.x + shrunk.w, 550);
  assert.equal(shrunk.y + shrunk.h, 404);

  const nanMove = resizeChatFrame(START_FRAME, 'nw', Number.NaN, undefined, DESKTOP);
  assert.deepEqual(nanMove, { ...START_FRAME, compact: false });

  const badCorner = resizeChatFrame(START_FRAME, 'invalid', 40, 40, DESKTOP);
  assert.deepEqual(badCorner, { ...START_FRAME, compact: false });
});

test('adjustFrameForSidebar 展开左右侧栏扩宽、按净增量对称还原与视口钳制', () => {
  const center = { x: 410, y: 102, w: 620, h: 696 };

  // 展开左侧栏 (+256)：优先向左扩展
  const leftOpen = adjustFrameForSidebar(center, DESKTOP, 'left', true);
  assert.equal(leftOpen.frame.w, 620 + CHAT_SIDEBAR_WIDTH.left);
  assert.equal(leftOpen.frame.x, 410 - CHAT_SIDEBAR_WIDTH.left);
  assert.deepEqual(leftOpen.adjust, { deltaW: CHAT_SIDEBAR_WIDTH.left, shiftX: -CHAT_SIDEBAR_WIDTH.left });

  // 接着展开右侧栏 (+440)：超出右边界时向左平移保持在 16px 留白内
  const rightOpen = adjustFrameForSidebar(leftOpen.frame, DESKTOP, 'right', true);
  assert.equal(rightOpen.frame.w, 620 + CHAT_SIDEBAR_WIDTH.left + CHAT_SIDEBAR_WIDTH.right);
  assert.equal(rightOpen.frame.x + rightOpen.frame.w, DESKTOP.width - 16);
  assert.ok(rightOpen.adjust.deltaW === CHAT_SIDEBAR_WIDTH.right);

  // 先收起左侧栏、再收起右侧栏，精准恢复到初始中心窗口
  const closeLeft = adjustFrameForSidebar(rightOpen.frame, DESKTOP, 'left', false, leftOpen.adjust);
  const closeRight = adjustFrameForSidebar(closeLeft.frame, DESKTOP, 'right', false, rightOpen.adjust);
  assert.deepEqual(closeRight.frame, { ...center, compact: false });
  assert.equal(closeRight.adjust, null);

  // 无 adjust 记录（例如用户期间手动缩放后清空）时关闭侧栏不回弹覆盖用户尺寸
  const manualFrame = { x: 200, y: 80, w: 950, h: 720 };
  const noSnapBack = adjustFrameForSidebar(manualFrame, DESKTOP, 'right', false, null);
  assert.deepEqual(noSnapBack.frame, { ...manualFrame, compact: false });

  // compact 视口下不修改尺寸
  const mobile = adjustFrameForSidebar(center, { width: 390, height: 780 }, 'right', true);
  assert.deepEqual(mobile, { frame: { w: 376, h: 766, x: 7, y: 7, compact: true }, adjust: null });
});
