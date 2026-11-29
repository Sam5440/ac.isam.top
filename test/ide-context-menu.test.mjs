import { test } from 'node:test';
import assert from 'node:assert/strict';

import { placeContextMenu } from '../lib/ide-context-menu.mjs';

test('placeContextMenu: 空间充足时左上角紧贴鼠标指针', () => {
  const pos = placeContextMenu({
    x: 420,
    y: 180,
    width: 200,
    height: 150,
    viewportWidth: 1440,
    viewportHeight: 900,
  });
  assert.deepEqual(pos, { left: 420, top: 180 });
});

test('placeContextMenu: 靠近右缘或下缘时翻转使另一侧紧贴鼠标', () => {
  const pos = placeContextMenu({
    x: 1380,
    y: 840,
    width: 200,
    height: 150,
    viewportWidth: 1440,
    viewportHeight: 900,
  });
  assert.deepEqual(pos, { left: 1180, top: 690 });
  assert.equal(pos.left + 200, 1380);
  assert.equal(pos.top + 150, 840);
});

test('placeContextMenu: 极窄视口下安全钳制且不产生负坐标', () => {
  const pos = placeContextMenu({
    x: 50,
    y: 40,
    width: 220,
    height: 180,
    viewportWidth: 260,
    viewportHeight: 200,
    margin: 4,
  });
  assert.deepEqual(pos, { left: 36, top: 16 });
});

test('placeContextMenu: 全屏容器偏移补偿正确', () => {
  const pos = placeContextMenu({
    x: 500,
    y: 260,
    width: 190,
    height: 120,
    viewportWidth: 1440,
    viewportHeight: 900,
    offsetX: 100,
    offsetY: 60,
  });
  assert.deepEqual(pos, { left: 400, top: 200 });
});
