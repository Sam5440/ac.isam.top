export const CHAT_WINDOW_STORAGE_KEY = 'stmt-chat-float-v1';
export const CHAT_WINDOW_DEFAULT = Object.freeze({ w: 620, h: 696 });
export const CHAT_WINDOW_MIN = Object.freeze({ w: 400, h: 400 });
export const CHAT_WINDOW_COMPACT = Object.freeze({ width: 768, height: 420 });
export const CHAT_WINDOW_MARGIN = Object.freeze({ compact: 7, desktop: 16 });
export const CHAT_SIDEBAR_WIDTH = Object.freeze({ left: 256, right: 440 });
// 默认与页面操作同级（仍高于页面内容/顶栏/悬浮入口，但不抢菜单、Toast 与模态框），
// 设置开启「浮于上层」后抬到页面浮层与提示之上。
export const CHAT_WINDOW_Z_INDEX = Object.freeze({ peer: 65, top: 95 });

export function chatWindowZIndex(floatOnTop) {
  return floatOnTop ? CHAT_WINDOW_Z_INDEX.top : CHAT_WINDOW_Z_INDEX.peer;
}

export const CHAT_RESIZE_CORNERS = Object.freeze([
  Object.freeze({ id: 'nw', label: '拖拽左上角调整大小', cursor: 'cursor-nwse-resize' }),
  Object.freeze({ id: 'ne', label: '拖拽右上角调整大小', cursor: 'cursor-nesw-resize' }),
  Object.freeze({ id: 'sw', label: '拖拽左下角调整大小', cursor: 'cursor-nesw-resize' }),
  Object.freeze({ id: 'se', label: '拖拽右下角调整大小', cursor: 'cursor-nwse-resize' }),
]);

export const CHAT_RESIZE_EDGES = Object.freeze([
  Object.freeze({ id: 'n', label: '拖拽上边调整大小', cursor: 'cursor-ns-resize' }),
  Object.freeze({ id: 'e', label: '拖拽右边调整大小', cursor: 'cursor-ew-resize' }),
  Object.freeze({ id: 's', label: '拖拽下边调整大小', cursor: 'cursor-ns-resize' }),
  Object.freeze({ id: 'w', label: '拖拽左边调整大小', cursor: 'cursor-ew-resize' }),
]);

function clamp(value, min, max) {
  return Math.max(min, Math.min(value, max));
}

/** 解析并校验持久化存储的浮窗位置与尺寸，非法输入回退默认值。 */
export function parseChatFrame(raw) {
  try {
    const frame = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (
      frame &&
      typeof frame === 'object' &&
      [frame.x, frame.y, frame.w, frame.h].every(Number.isFinite) &&
      frame.w > 0 &&
      frame.h > 0
    ) {
      return { x: frame.x, y: frame.y, w: frame.w, h: frame.h };
    }
  } catch {}
  return { ...CHAT_WINDOW_DEFAULT };
}

/** 将浮窗位置与尺寸适配到当前可视视口内。 */
export function fitChatFrame(frame, screen, expanded = false) {
  const sw = Number.isFinite(screen?.width) ? screen.width : 0;
  const sh = Number.isFinite(screen?.height) ? screen.height : 0;
  const compact = sw < CHAT_WINDOW_COMPACT.width || sh < CHAT_WINDOW_COMPACT.height;
  const margin = compact ? CHAT_WINDOW_MARGIN.compact : CHAT_WINDOW_MARGIN.desktop;
  const maxWidth = Math.max(0, sw - 2 * margin);
  const maxHeight = Math.max(0, sh - 2 * margin);
  const fill = Boolean(expanded || compact);
  const rawW = Number.isFinite(frame?.w) ? frame.w : CHAT_WINDOW_DEFAULT.w;
  const rawH = Number.isFinite(frame?.h) ? frame.h : CHAT_WINDOW_DEFAULT.h;
  const w = fill ? maxWidth : Math.min(maxWidth, Math.max(CHAT_WINDOW_MIN.w, rawW));
  const h = fill ? maxHeight : Math.min(maxHeight, Math.max(CHAT_WINDOW_MIN.h, rawH));
  const rawX = Number.isFinite(frame?.x) ? frame.x : (sw - w) / 2;
  const rawY = Number.isFinite(frame?.y) ? frame.y : (sh - h) / 2;
  const x = fill ? margin : clamp(rawX, margin, Math.max(margin, sw - w - margin));
  const y = fill ? margin : clamp(rawY, margin, Math.max(margin, sh - h - margin));
  return { w, h, x, y, compact };
}

/** 计算桌面端平移标题栏后的浮窗位置。 */
export function moveChatFrame(start, dx, dy, screen) {
  const base = fitChatFrame(start, screen, false);
  if (base.compact) return base;
  const deltaX = Number.isFinite(dx) ? dx : 0;
  const deltaY = Number.isFinite(dy) ? dy : 0;
  return fitChatFrame({ w: base.w, h: base.h, x: base.x + deltaX, y: base.y + deltaY }, screen, false);
}

const RESIZE_HANDLES = new Set([
  ...CHAT_RESIZE_CORNERS.map((item) => item.id),
  ...CHAT_RESIZE_EDGES.map((item) => item.id),
]);

/** 按拖拽四条边或四个角保持其余边坐标不动，并限制在最小尺寸与视口边距内。 */
export function resizeChatFrame(start, handle, dx, dy, screen) {
  const base = fitChatFrame(start, screen, false);
  if (base.compact) return base;
  if (!RESIZE_HANDLES.has(handle)) return base;

  const margin = CHAT_WINDOW_MARGIN.desktop;
  const leftBound = margin;
  const rightBound = Math.max(leftBound, (Number.isFinite(screen?.width) ? screen.width : 0) - margin);
  const topBound = margin;
  const bottomBound = Math.max(topBound, (Number.isFinite(screen?.height) ? screen.height : 0) - margin);
  const minW = Math.min(CHAT_WINDOW_MIN.w, rightBound - leftBound);
  const minH = Math.min(CHAT_WINDOW_MIN.h, bottomBound - topBound);

  const left = base.x;
  const right = base.x + base.w;
  const top = base.y;
  const bottom = base.y + base.h;
  const deltaX = Number.isFinite(dx) ? dx : 0;
  const deltaY = Number.isFinite(dy) ? dy : 0;

  const movesLeft = handle === 'nw' || handle === 'sw' || handle === 'w';
  const movesRight = handle === 'ne' || handle === 'se' || handle === 'e';
  const movesTop = handle === 'nw' || handle === 'ne' || handle === 'n';
  const movesBottom = handle === 'sw' || handle === 'se' || handle === 's';

  let x = left;
  let w = base.w;
  if (movesLeft) {
    const nextLeft = clamp(left + deltaX, leftBound, right - minW);
    x = nextLeft;
    w = right - nextLeft;
  } else if (movesRight) {
    const nextRight = clamp(right + deltaX, left + minW, rightBound);
    w = nextRight - left;
  }

  let y = top;
  let h = base.h;
  if (movesTop) {
    const nextTop = clamp(top + deltaY, topBound, bottom - minH);
    y = nextTop;
    h = bottom - nextTop;
  } else if (movesBottom) {
    const nextBottom = clamp(bottom + deltaY, top + minH, bottomBound);
    h = nextBottom - top;
  }

  return { x, y, w, h, compact: false };
}

/** 展开或收起左右侧边栏时按净增宽度平滑调整桌面浮窗几何，紧凑模式不改变尺寸。 */
export function adjustFrameForSidebar(frame, screen, side, opening, prevAdjust = null) {
  const base = fitChatFrame(frame, screen, false);
  if (base.compact) return { frame: base, adjust: null };

  const margin = CHAT_WINDOW_MARGIN.desktop;
  const sw = Number.isFinite(screen?.width) ? screen.width : 0;
  const maxWidth = Math.max(0, sw - 2 * margin);
  const minW = Math.min(CHAT_WINDOW_MIN.w, maxWidth);

  if (opening) {
    const wantedDelta = CHAT_SIDEBAR_WIDTH[side] || 0;
    if (!wantedDelta) return { frame: base, adjust: null };
    const nextW = clamp(base.w + wantedDelta, minW, maxWidth);
    const actualDelta = nextW - base.w;
    const rawX = side === 'left' ? base.x - actualDelta : base.x;
    const nextX = clamp(rawX, margin, Math.max(margin, sw - margin - nextW));
    return {
      frame: { x: nextX, y: base.y, w: nextW, h: base.h, compact: false },
      adjust: { deltaW: actualDelta, shiftX: nextX - base.x },
    };
  }

  if (!prevAdjust || !(prevAdjust.deltaW > 0)) {
    return { frame: base, adjust: null };
  }

  const nextW = clamp(base.w - prevAdjust.deltaW, minW, maxWidth);
  const rawX = base.x - (Number.isFinite(prevAdjust.shiftX) ? prevAdjust.shiftX : 0);
  const nextX = clamp(rawX, margin, Math.max(margin, sw - margin - nextW));
  return {
    frame: { x: nextX, y: base.y, w: nextW, h: base.h, compact: false },
    adjust: null,
  };
}
