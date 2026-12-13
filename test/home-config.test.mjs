import assert from 'node:assert/strict';
import test from 'node:test';
import * as config from '../lib/home-config.mjs';
import * as layout from '../lib/home-layout.mjs';
import { normalizeHomeConfig } from '../lib/home-grid.mjs';

test('旧首页布局入口和全站设置共用同一份轻量配置校验', () => {
  for (const key of ['DEFAULT_HOME_WEATHER', 'HOME_LAYOUT_LIMIT', 'normalizeCfHandle', 'normalizeHomeLayout', 'normalizeHomeWeather']) {
    assert.equal(layout[key], config[key], key);
  }
});

test('首页配置边界：保留合法空布局和最大长度，超长内容回退可视模式', () => {
  const maximum = '界'.repeat(config.HOME_LAYOUT_LIMIT);
  for (const homeLayout of ['', maximum]) {
    const normalized = normalizeHomeConfig({ homeLayout });
    assert.equal(normalized.homeLayoutMode, 'html');
    assert.equal(normalized.homeLayout, homeLayout);
  }
  assert.equal(normalizeHomeConfig({ homeLayout: `${maximum}x` }).homeLayoutMode, 'visual');
});
