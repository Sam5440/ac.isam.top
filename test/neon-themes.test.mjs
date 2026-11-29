import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allThemes, mappedIdeTheme, NEON_THEMES, TEMPLATE_THEMES } from '../lib/themes.js';
import { EDITOR_THEMES, editorThemeDef } from '../lib/compiler/themes.js';

const NEON_IDS = ['neon-light', 'neon-dark'];
const REQUIRED_VARIABLES = [
  'background', 'foreground', 'card', 'card-foreground', 'popover', 'popover-foreground',
  'primary', 'primary-foreground', 'secondary', 'secondary-foreground', 'muted',
  'muted-foreground', 'accent', 'accent-foreground', 'destructive', 'border', 'input', 'ring',
];

test('Neon 系列: 亮暗两套主题均有完整界面变量和同名 Monaco 配色', () => {
  assert.deepEqual(NEON_THEMES.map((t) => t.id), NEON_IDS);
  assert.deepEqual(NEON_THEMES.map((t) => t.base), ['light', 'dark']);
  for (const theme of NEON_THEMES) {
    assert.equal(theme.family, 'neon');
    assert.ok(TEMPLATE_THEMES.includes(theme));
    assert.equal(mappedIdeTheme(theme.id), theme.id);
    assert.equal(editorThemeDef(theme.monaco).id, theme.id);
    assert.match(theme.css, new RegExp(`html\\[data-theme="${theme.id}"\\]`));
    assert.match(theme.css, new RegExp(`color-scheme: ${theme.base};`));
    for (const name of REQUIRED_VARIABLES) assert.match(theme.css, new RegExp(`--${name}:`));
    assert.match(theme.css, /\.compiler-edge-tab/);
    assert.match(theme.css, /radial-gradient/);
  }
});

test('Neon 系列: 主题与编辑器分组完整', () => {
  const themes = allThemes([]);
  assert.equal(themes.filter((t) => t.family === 'neon').length, 2);
  assert.deepEqual(EDITOR_THEMES.filter((t) => t.family === 'neon').map((t) => t.id), NEON_IDS);
  assert.equal(new Set(themes.map((t) => t.id)).size, themes.length);
});

test('模板主题: 顶栏样式只作用到 .site-shell > header，不误伤页面内 <header>', () => {
  for (const theme of TEMPLATE_THEMES) {
    assert.doesNotMatch(theme.css, /html\[data-theme="[^"]+"\]\s+header\b/);
  }
  for (const id of ['kimi-glass', 'claude-light', 'claude-dark', 'neon-light', 'neon-dark']) {
    const theme = TEMPLATE_THEMES.find((t) => t.id === id);
    assert.match(theme.css, new RegExp(`html\\[data-theme="${id}"\\] \\.site-shell > header\\s*\\{`));
  }
});
