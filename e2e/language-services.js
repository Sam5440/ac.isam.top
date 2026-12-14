import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:3000');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname));
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ baseURL: base.origin, viewport: { width: 1600, height: 900 }, serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', (route) => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
  await page.addInitScript(() => {
    localStorage.setItem('ac-seen-version-v1', '99.99.99');
    window.started = [];
    window.stopped = [];
    window.methods = [];
    window.Worker = class extends Worker {
      constructor(url, options) {
        super(url, options);
        this.label = String(url).includes('/compiler-js/') ? 'compiler' : options?.name;
        window.started.push(this.label);
      }
      postMessage(data, ...args) {
        if (this.label === 'clangd') window.methods.push(data.method);
        super.postMessage(data, ...args);
      }
      terminate() {
        window.stopped.push(this.label);
        super.terminate();
      }
    };
    window.markers = () => {
      const { editor, monaco } = window.__ysMonaco;
      return monaco.editor.getModelMarkers({ owner: 'compiler', resource: editor.getModel().uri });
    };
  });
  const preference = () => page.evaluate(() => JSON.parse(localStorage.getItem('ysc-cp-settings-v1'))?.languageMode ?? 'enhanced');
  const mode = (value) => page.locator(`[data-language-mode="${value}"] .monaco-editor`).first().waitFor();
  const open = async (url, expected) => {
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__ysMonaco?.editor.getModel()?.getLanguageId() === 'cpp');
    await mode(expected);
  };
  const edit = async (code) => page.evaluate((text) => {
    const { editor } = window.__ysMonaco;
    editor.trigger('test', 'hideSuggestWidget', null);
    editor.setValue(text);
    editor.setPosition(editor.getModel().getPositionAt(text.length));
    editor.focus();
  }, code);
  const diagnostic = (name, source = 'clangd') => page.waitForFunction(({ name, source }) =>
    window.markers().some((marker) => marker.source === source && marker.message.includes(name)),
  { name, source }, { timeout: 60000 });
  const switchMode = page.getByRole('button', { name: '切换到轻量模式', exact: true });
  const stall = async () => {
    await page.evaluate(() => {
      const { editor } = window.__ysMonaco;
      editor.focus();
      editor.getDomNode().addEventListener('keydown', () => {
        const deadline = performance.now() + 225;
        while (performance.now() < deadline) {}
      }, { capture: true, once: true });
    });
    await page.keyboard.type('a');
    await page.waitForTimeout(250);
  };
  async function triggerNotice() {
    await edit('int main() { missed = 1; } // ');
    await diagnostic('missed');
    await page.keyboard.type('normal input');
    for (let index = 0; index < 3; index++) {
      assert.equal(await switchMode.count(), 0);
      await stall();
    }
    await switchMode.waitFor({ timeout: 3000 });
    assert.equal(await preference(), 'enhanced');
    await mode('enhanced');
  }

  const suggestion = (name) => page.locator(`.suggest-widget.visible [role="option"][aria-label^="${name},"]`);
  const startup = Promise.withResolvers();
  await page.route('**/language-services/**/worker.mjs', async (route) => {
    await startup.promise;
    await route.continue();
  }, { times: 1 });
  await open('/problems/luogu/P18194', 'enhanced');
  await edit('struct Cell { int coldValue; }; int main(){ Cell cells[1]; cells[0]');
  await page.keyboard.type('.');
  await page.waitForTimeout(2900);
  assert.equal(await switchMode.count(), 0);
  assert.equal(await suggestion('coldValue').count(), 0);
  startup.resolve();
  await suggestion('coldValue').first().waitFor({ timeout: 15000 });
  const prefix = '  /* 中文🐱 */ ';
  await edit(`int main(){\n${prefix}missingOne = 1;\nmissingTwo = 2; }`);
  await diagnostic('missingTwo');
  const first = await page.evaluate(() => window.markers().find((item) => item.message.includes('missingOne')));
  assert.equal(first.startColumn, prefix.length + 1);
  assert.equal(first.endColumn, prefix.length + 1 + 'missingOne'.length);
  await page.locator('[title^="错误: 2,"]').first().click();
  await page.getByRole('button').filter({ hasText: 'missingOne' }).first().click();
  assert.equal(await page.evaluate(() => window.__ysMonaco.editor.getPosition().column), prefix.length + 1);
  await edit('#include <bits/stdc++.h>\nusing namespace std;\nstruct Entry { int customValue; };\nint main(){ vector<Entry> rows; rows[0]');
  await page.waitForFunction(() => window.markers().every((item) => !item.message.includes('missing')));
  await page.keyboard.type('.');
  await suggestion('customValue').first().waitFor({ timeout: 12000 });
  assert.equal(await suggestion('push_back').count(), 0);
  await suggestion('customValue').first().dblclick();
  assert.match(await page.evaluate(() => window.__ysMonaco.editor.getValue()), /rows\[0\]\.customValue$/);
  await edit('int main(){}');
  await page.getByText('语法检查通过', { exact: true }).first().waitFor();
  assert.equal(await page.evaluate(() => window.markers().length), 0);
  assert.ok(await page.evaluate(() => window.methods.includes('textDocument/completion')));
  assert.equal(await page.evaluate(() => window.started.filter((name) => name === 'clangd').length), 1);
  assert.equal(await page.evaluate(() => window.started.includes('compiler')), false);
  await triggerNotice();
  await page.getByRole('button', { name: '继续使用增强模式' }).click();
  for (let index = 0; index < 3; index++) await stall();
  assert.equal(await switchMode.count(), 0);
  assert.equal(await preference(), 'enhanced');

  await open('/ide', 'enhanced');
  await triggerNotice();
  await switchMode.click();
  await mode('light');
  assert.equal(await preference(), 'light');
  assert.ok(await page.evaluate(() => window.stopped.includes('clangd')));
  await open('/ide', 'light');
  await edit('int main(){lightError = 1;}');
  await diagnostic('lightError', 'clang');
  assert.equal(await page.evaluate(() => window.started.includes('clangd')), false);

  await page.goto('/settings#coding', { waitUntil: 'domcontentloaded' });
  const select = page.getByRole('combobox', { name: '语言服务模式' });
  await page.waitForFunction(() => document.querySelector('select[aria-label="语言服务模式"]')?.value === 'light');
  await select.selectOption('enhanced');
  assert.equal(await preference(), 'enhanced');
  await page.addInitScript(() => { WebAssembly.Suspending = undefined; });
  await open('/ide', 'fallback');
  await edit('int main(){compatError = 1;}');
  await diagnostic('compatError', 'clang');
  assert.equal(await preference(), 'enhanced');
  assert.equal(await switchMode.count(), 0);
  assert.deepEqual(errors, []);
  console.log('默认增强、clangd 精确成员、UTF-16 多诊断和跳转、连续卡顿提示、主动切换、持久化及兼容回退通过');
} finally {
  await browser.close();
}
