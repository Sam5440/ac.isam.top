import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  allThemes,
  DEFAULT_THEME_CANDIDATES,
  DEFAULT_THEME_ID,
  mappedIdeTheme,
  nextCandidateTheme,
  normalizeThemeCandidates,
  ONE_DARK_THEMES,
  TEMPLATE_THEMES,
} from '../lib/themes.js';
import { EDITOR_THEMES, editorThemeDef } from '../lib/compiler/themes.js';

const ONE_DARK_IDS = [
  'onedark-light',
  'onedark-dark',
  'onedark-light-plain',
  'onedark-dark-plain',
  'onedark-neumorph-light',
  'onedark-neumorph-dark',
  'onedark-glass-light',
  'onedark-glass-dark',
];

const REQUIRED_VARIABLES = [
  'background', 'foreground', 'card', 'card-foreground', 'popover', 'popover-foreground',
  'primary', 'primary-foreground', 'secondary', 'secondary-foreground', 'muted',
  'muted-foreground', 'accent', 'accent-foreground', 'destructive', 'border', 'input', 'ring',
];

test('One Dark 系列: 8 套主题均有完整 shadcn 变量与配套 Monaco 配色', () => {
  assert.deepEqual(ONE_DARK_THEMES.map((t) => t.id), ONE_DARK_IDS);
  assert.equal(ONE_DARK_THEMES.filter((t) => t.base === 'light').length, 4);
  assert.equal(ONE_DARK_THEMES.filter((t) => t.base === 'dark').length, 4);

  for (const theme of ONE_DARK_THEMES) {
    const expectedMonaco = theme.base === 'light' ? 'onedark-light' : 'onedark-dark';
    assert.equal(theme.family, 'onedark');
    assert.ok(TEMPLATE_THEMES.includes(theme));
    assert.equal(mappedIdeTheme(theme.id), expectedMonaco);
    assert.equal(editorThemeDef(theme.monaco).id, expectedMonaco);
    assert.match(theme.css, new RegExp(`html\\[data-theme="${theme.id}"\\]`));
    assert.match(theme.css, new RegExp(`color-scheme: ${theme.base};`));
    for (const name of REQUIRED_VARIABLES) assert.match(theme.css, new RegExp(`--${name}:`));
    assert.match(theme.css, /\.compiler-edge-tab/);
    assert.doesNotMatch(theme.css, /html\[data-theme="[^"]+"\]\s+header\b/);
  }
});

test('One Dark 系列: 普通 / 质感 / 拟态 / 液态玻璃各风格 CSS 特征正确', () => {
  const byId = Object.fromEntries(ONE_DARK_THEMES.map((t) => [t.id, t]));

  for (const id of ['onedark-light-plain', 'onedark-dark-plain']) {
    assert.doesNotMatch(byId[id].css, /backdrop-filter/);
    assert.doesNotMatch(byId[id].css, /radial-gradient/);
  }

  for (const id of ['onedark-neumorph-light', 'onedark-neumorph-dark']) {
    assert.match(byId[id].css, /box-shadow:/);
    assert.match(byId[id].css, /inset /);
    assert.match(byId[id].css, /\.site-shell > header/);
  }

  for (const id of ['onedark-glass-light', 'onedark-glass-dark']) {
    assert.match(byId[id].css, /backdrop-filter: blur\(26px\)/);
    assert.match(byId[id].css, /-webkit-backdrop-filter/);
    assert.match(byId[id].css, /radial-gradient/);
    assert.match(byId[id].css, /\.site-shell > header/);
  }
});

test('One Dark 系列: 主题与编辑器分组完整且无重名', () => {
  const themes = allThemes([]);
  assert.equal(themes.filter((t) => t.family === 'onedark').length, 8);
  assert.deepEqual(
    EDITOR_THEMES.filter((t) => t.family === 'onedark').map((t) => t.id),
    ['onedark-light', 'onedark-dark'],
  );
  assert.equal(new Set(themes.map((t) => t.id)).size, themes.length);
});

test('默认主题与顶栏候选列表: 默认暗色 One Dark，候选列表默认含暗色/亮色 One Dark 与墨水屏', () => {
  assert.equal(DEFAULT_THEME_ID, 'onedark-dark');
  assert.deepEqual(DEFAULT_THEME_CANDIDATES, ['onedark-dark', 'onedark-light', 'eink']);
  assert.deepEqual(normalizeThemeCandidates(undefined, []), ['onedark-dark', 'onedark-light', 'eink']);
  assert.deepEqual(normalizeThemeCandidates([], []), ['onedark-dark', 'onedark-light', 'eink']);
  assert.deepEqual(
    normalizeThemeCandidates(['onedark-dark', 'bad-id', 'eink', 'onedark-dark'], []),
    ['onedark-dark', 'eink'],
  );

  // 仅在候选列表中循环
  assert.equal(nextCandidateTheme('onedark-dark', DEFAULT_THEME_CANDIDATES, []).id, 'onedark-light');
  assert.equal(nextCandidateTheme('onedark-light', DEFAULT_THEME_CANDIDATES, []).id, 'eink');
  assert.equal(nextCandidateTheme('eink', DEFAULT_THEME_CANDIDATES, []).id, 'onedark-dark');
  // 当前主题不在候选列表时，切换到候选列表第一项
  assert.equal(nextCandidateTheme('nord', DEFAULT_THEME_CANDIDATES, []).id, 'onedark-dark');
});
