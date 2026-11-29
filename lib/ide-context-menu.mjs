/**
 * IDE 右键菜单定位计算（纯函数，可直接单测）。
 *
 * 目标：让菜单边缘紧贴鼠标指针（距离为 0），并在接近视口右缘/下缘时优先
 * 向左/向上翻转使另一侧边缘紧贴鼠标，再做最小视口钳制避免裁切。
 */

/**
 * 计算右键菜单在定位容器内的坐标 `{ left, top }`。
 *
 * @param {{
 *   x: number,
 *   y: number,
 *   width: number,
 *   height: number,
 *   viewportWidth: number,
 *   viewportHeight: number,
 *   offsetX?: number,
 *   offsetY?: number,
 *   margin?: number,
 * }} params
 * @returns {{ left: number, top: number }}
 */
export function placeContextMenu({
  x,
  y,
  width,
  height,
  viewportWidth,
  viewportHeight,
  offsetX = 0,
  offsetY = 0,
  margin = 4,
}) {
  const vw = Math.max(0, Number(viewportWidth) || 0);
  const vh = Math.max(0, Number(viewportHeight) || 0);
  const w = Math.max(0, Number(width) || 0);
  const h = Math.max(0, Number(height) || 0);
  const pad = Math.max(0, Number(margin) || 0);
  const cx = Number(x) || 0;
  const cy = Number(y) || 0;

  let vx;
  if (cx + w <= vw - pad) {
    vx = Math.max(pad, cx);
  } else if (cx - w >= pad) {
    // 右侧放不下时，让菜单右边缘紧贴鼠标指针
    vx = cx - w;
  } else {
    vx = Math.max(pad, vw - w - pad);
  }

  let vy;
  if (cy + h <= vh - pad) {
    vy = Math.max(pad, cy);
  } else if (cy - h >= pad) {
    // 下方放不下时，让菜单下边缘紧贴鼠标指针
    vy = cy - h;
  } else {
    vy = Math.max(pad, vh - h - pad);
  }

  return {
    left: Math.round(vx - (Number(offsetX) || 0)),
    top: Math.round(vy - (Number(offsetY) || 0)),
  };
}
