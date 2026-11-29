import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allThemes, CLAUDE_THEMES, mappedIdeTheme, TEMPLATE_THEMES } from '../lib/themes.js';
import { EDITOR_THEMES, editorThemeDef } from '../lib/compiler/themes.js';

const CLAUDE_IDS = ['claude-light', 'claude-dark'];
const REQUIRED_VARIABLES = [
  'background', 'foreground', 'card', 'card-foreground', 'popover', 'popover-foreground',
  'primary', 'primary-foreground', 'secondary', 'secondary-foreground', 'muted',
  'muted-foreground', 'accent', 'accent-foreground', 'destructive', 'border', 'input', 'ring',
];

test('Claude UI: 亮暗两套主题均有完整界面变量和同名 Monaco 配色', () => {
  assert.deepEqual(CLAUDE_THEMES.map((t) => t.id), CLAUDE_IDS);
  assert.deepEqual(CLAUDE_THEMES.map((t) => t.base), ['light', 'dark']);
  for (const theme of CLAUDE_THEMES) {
    assert.equal(theme.family, 'claude');
    assert.ok(TEMPLATE_THEMES.includes(theme));
    assert.equal(mappedIdeTheme(theme.id), theme.id);
    assert.equal(editorThemeDef(theme.monaco).id, theme.id);
    assert.match(theme.css, new RegExp(`html\\[data-theme="${theme.id}"\\]`));
    assert.match(theme.css, new RegExp(`color-scheme: ${theme.base};`));
    for (const name of REQUIRED_VARIABLES) assert.match(theme.css, new RegExp(`--${name}:`));
    assert.match(theme.css, /\.compiler-edge-tab/);
    assert.match(theme.css, /serif/);
  }
});

test('Claude UI: 主题与编辑器分组完整', () => {
  const themes = allThemes([]);
  assert.equal(themes.filter((t) => t.family === 'claude').length, 2);
  assert.deepEqual(EDITOR_THEMES.filter((t) => t.family === 'claude').map((t) => t.id), CLAUDE_IDS);
  assert.equal(new Set(themes.map((t) => t.id)).size, themes.length);
});
