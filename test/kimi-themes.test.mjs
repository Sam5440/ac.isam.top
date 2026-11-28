import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allThemes, KIMI_THEMES, mappedIdeTheme } from '../lib/themes.js';
import { EDITOR_THEMES, editorThemeDef } from '../lib/compiler/themes.js';

const KIMI_IDS = ['kimi-glass', 'kimi-cloud', 'kimi-mint', 'kimi-midnight', 'kimi-obsidian'];
const REQUIRED_VARIABLES = [
  'background', 'foreground', 'card', 'card-foreground', 'popover', 'popover-foreground',
  'primary', 'primary-foreground', 'secondary', 'secondary-foreground', 'muted',
  'muted-foreground', 'accent', 'accent-foreground', 'destructive', 'border', 'input', 'ring',
];

test('Kimi UI: 五套主题均有完整界面变量和同名 Monaco 配色', () => {
  assert.deepEqual(KIMI_THEMES.map((t) => t.id), KIMI_IDS);
  assert.equal(KIMI_THEMES.filter((t) => t.base === 'light').length, 3);
  assert.equal(KIMI_THEMES.filter((t) => t.base === 'dark').length, 2);
  for (const theme of KIMI_THEMES) {
    assert.equal(theme.family, 'kimi');
    assert.equal(mappedIdeTheme(theme.id), theme.id);
    assert.equal(editorThemeDef(theme.monaco).id, theme.id);
    assert.match(theme.css, new RegExp(`html\\[data-theme="${theme.id}"\\]`));
    for (const name of REQUIRED_VARIABLES) assert.match(theme.css, new RegExp(`--${name}:`));
  }
});

test('Kimi UI: 玻璃主题包含透明材质与背景模糊', () => {
  const glass = KIMI_THEMES.find((t) => t.id === 'kimi-glass');
  assert.match(glass.description, /Apple/);
  assert.match(glass.css, /rgba\(255, 255, 255, 0\.56\)/);
  assert.match(glass.css, /backdrop-filter: blur\(22px\) saturate\(165%\)/);
  assert.match(glass.css, /-webkit-backdrop-filter/);
});

test('主题分组: 原有七套归入 Deepseek UI，编辑器分组完整', () => {
  const themes = allThemes([]);
  assert.equal(themes.filter((t) => t.family === 'deepseek').length, 7);
  assert.equal(themes.filter((t) => t.family === 'kimi').length, 5);
  assert.deepEqual(EDITOR_THEMES.filter((t) => t.family === 'kimi').map((t) => t.id), KIMI_IDS);
  assert.equal(EDITOR_THEMES.filter((t) => t.family === 'deepseek').length, 8);
});
