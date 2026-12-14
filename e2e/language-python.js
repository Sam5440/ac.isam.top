import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { CP_SETTINGS_KEY } from '../lib/compiler/cp-settings.js';
import { simProblemHref } from '../lib/sim-contest.mjs';
import { VERSION_SEEN_KEY } from '../lib/version-update.mjs';

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:3000');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname));
const url = simProblemHref({
  id: 'language-python', name: 'Python 语言服务回归',
  problems: [{ platform: 'atcoder', id: 'arc233_a' }],
}, 0);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    baseURL: base.origin, viewport: { width: 1600, height: 1000 }, serviceWorkers: 'block',
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', (route) => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
  await page.addInitScript(({ settings, version }) => {
    localStorage.setItem(version, '99.99.99');
    localStorage.setItem(settings, JSON.stringify({
      panelOpen: true, panelWidth: 880, autoCheck: true, languageMode: 'enhanced',
    }));
    window.markers = () => {
      const { editor, monaco } = window.__ysMonaco;
      return monaco.editor.getModelMarkers({ owner: 'compiler', resource: editor.getModel().uri });
    };
  }, { settings: CP_SETTINGS_KEY, version: VERSION_SEEN_KEY });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  const panel = page.locator('#compiler-panel');
  const switchTo = async (language) => {
    await panel.getByRole('button', { name: language === 'cpp' ? 'C++' : 'Python', exact: true }).click();
    await page.waitForFunction((lang) => window.__ysMonaco?.editor.getModel()?.getLanguageId() === lang, language);
  };
  const edit = async (source) => page.evaluate((code) => {
    const { editor } = window.__ysMonaco;
    editor.trigger('test', 'hideSuggestWidget', null);
    editor.setValue(code);
    editor.setPosition(editor.getModel().getPositionAt(code.length));
    editor.focus();
  }, source);
  const suggestion = (label) => panel.locator(`.suggest-widget.visible [role="option"][aria-label^="${label},"]`);
  const read = () => page.evaluate(() => window.__ysMonaco.editor.getValue());
  await switchTo('python');
  const prefix = 'print("中文🐱", ';
  const broken = `count: int = "wrong"\n${prefix}missing_value)`;
  await edit(broken);
  await page.waitForFunction(() => window.markers().some((item) => item.message.includes('missing_value')), null, { timeout: 30000 });
  const markers = await page.evaluate(() => window.markers());
  assert.ok(markers.some((item) => item.source === 'BasedPyright' && item.startLineNumber === 1 && item.message.includes('int')));
  const missing = markers.find((item) => item.message.includes('missing_value'));
  assert.equal(missing.startColumn, prefix.length + 1);
  assert.equal(missing.endColumn, prefix.length + 1 + 'missing_value'.length);

  const code = 'class QueueNode:\n    visited_count: int = 0\n\nnode = QueueNode()\nnode';
  await edit(code);
  await page.keyboard.type('.');
  await suggestion('visited_count').waitFor({ timeout: 10000 });
  assert.equal(await suggestion('append').count(), 0);
  await page.keyboard.type('visi');
  await suggestion('visited_count').waitFor();
  await page.keyboard.press('Tab');
  assert.equal(await read(), code + '.visited_count');
  await edit('import math\nmath.isq');
  await page.keyboard.press('Control+Space');
  await suggestion('isqrt').waitFor({ timeout: 10000 });
  await page.keyboard.press('Escape');
  await edit('from math import *\n');
  await page.keyboard.type('isq');
  await suggestion('isqrt').waitFor({ timeout: 10000 });
  await page.keyboard.press('Tab');
  assert.match(await read(), /\nisqrt\b/);

  const fn = 'def merge_cost(left: int, right: float) -> float:\n    """Merge two costs."""\n    return left + right\n\n';
  await edit(fn + 'merge_cost');
  await page.keyboard.type('(');
  const parameter = panel.locator('.parameter-hints-widget.visible .parameter.active');
  await parameter.filter({ hasText: 'left' }).waitFor({ timeout: 10000 });
  await page.keyboard.type('1,');
  await parameter.filter({ hasText: 'right' }).waitFor({ timeout: 10000 });
  await page.keyboard.press('Escape');
  await edit(fn + 'merge_cost(1, 2.0)');
  await page.evaluate(() => {
    const { editor } = window.__ysMonaco;
    editor.setPosition({ lineNumber: 5, column: 3 });
    editor.trigger('test', 'editor.action.showHover', null);
  });
  await panel.locator('.monaco-hover').filter({ hasText: 'Merge two costs.' }).first().waitFor({ timeout: 10000 });
  await page.keyboard.press('Escape');
  await panel.getByText('语法检查通过', { exact: true }).first().waitFor({ timeout: 10000 });
  assert.deepEqual(await page.evaluate(() => window.markers()), []);

  await edit(broken);
  await page.waitForFunction(() => window.markers().some((item) => item.message.includes('missing_value')));
  await switchTo('cpp');
  await page.waitForFunction(() => window.__ysMonaco.editor.getValue().includes('bits/stdc++'));
  assert.equal(await page.evaluate(() => window.__ysMonaco.editor.getModel().canUndo()), false);
  assert.deepEqual(await page.evaluate(() => window.markers()), []);
  await switchTo('python');
  await page.waitForFunction((source) => window.__ysMonaco.editor.getValue() === source, broken);
  assert.equal(await page.evaluate(() => window.__ysMonaco.editor.getModel().canUndo()), false);
  await page.waitForFunction(() => window.markers().some((item) => item.source === 'BasedPyright' && item.message.includes('missing_value')));
  assert.deepEqual(errors, []);
  console.log('模拟赛 Python 的语义诊断、UTF-16 列、成员、手动补全、签名、悬浮文档和语言切换通过');
} finally {
  await browser.close();
}
