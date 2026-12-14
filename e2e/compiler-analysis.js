import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = new URL(process.env.BASE_URL || 'http://localhost:3000');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname));
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ baseURL: base.origin, viewport: { width: 1600, height: 900 }, serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', (route) => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
  await page.addInitScript(() => {
    localStorage.setItem('ac-seen-version-v1', '99.99.99');
    localStorage.setItem('ysc-cp-settings-v1', JSON.stringify({ languageMode: 'light' }));
    window.requests = [];
    window.workerCount = 0;
    window.Worker = class extends Worker {
      constructor(url, options) {
        super(url, options);
        this.compiler = String(url).includes('/compiler-js/');
        if (!this.compiler) return;
        window.workerCount++;
        this.addEventListener('message', (event) => {
          if (!window.holdCheck || !event.data?.check) return;
          event.stopImmediatePropagation();
          window.releaseCheck = () => {
            window.holdCheck = false;
            this.dispatchEvent(new MessageEvent('message', { data: event.data }));
          };
        });
      }
      postMessage(data, ...args) {
        if (this.compiler) window.requests.push(data.type);
        super.postMessage(data, ...args);
      }
    };
    window.markers = () => {
      const { editor, monaco } = window.__ysMonaco;
      return monaco.editor.getModelMarkers({ owner: 'compiler', resource: editor.getModel().uri });
    };
  });
  const openEditor = async (url) => {
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__ysMonaco?.editor.getModel()?.getLanguageId() === 'cpp');
    await page.locator('.monaco-editor .view-lines').first().waitFor();
  };
  const edit = async (code) => {
    await page.evaluate((source) => {
      const { editor } = window.__ysMonaco;
      editor.trigger('test', 'hideSuggestWidget', null);
      editor.setValue(source);
      editor.setPosition(editor.getModel().getPositionAt(source.length));
      editor.focus();
    }, code);
  };
  const labels = page.locator('.suggest-widget.visible [role="option"]');
  const hasLabel = (name) => labels.and(page.locator(`[aria-label^="${name},"]`));
  const expectSuggestion = async (name) => {
    try {
      await hasLabel(name).first().waitFor({ timeout: 10000 });
    } catch (error) {
      throw new Error(`${name} 缺失：${JSON.stringify(await labels.allTextContents())}，请求 ${await page.evaluate(() => window.requests)}，异常 ${errors}`, { cause: error });
    }
  };
  await openEditor('/problems/luogu/P18194');
  await edit('int solveFast(int x) { int hiddenLocal; return x; }\nint main(){ int n, dp; // dirtyComment\n  ');
  await page.keyboard.type('d');
  await expectSuggestion('dp');
  assert.equal(await hasLabel('dirtyComment').count(), 0);
  await page.keyboard.press('Tab');
  assert.match(await page.evaluate(() => window.__ysMonaco.editor.getValue()), / dp$/);
  await page.keyboard.type(' = solveF');
  await expectSuggestion('solveFast');
  assert.match(await page.evaluate(() => window.__ysMonaco.editor.getValue()), /dp = solveF$/);
  await edit('int main(){ std::queue<int> jobs; jobs');
  await page.keyboard.type('.pu');
  await expectSuggestion('push');
  assert.equal(await hasLabel('push_back').count(), 0);
  assert.equal(await page.evaluate(() => window.workerCount), 0);

  const prefix = '  /* 中文🐱 */ ';
  await edit(`int main(){\n${prefix}missingOne = 1;\n`);
  await page.keyboard.type('missingTwo = 2; }', { delay: 35 });
  await page.waitForFunction(() => window.markers().some((item) => item.message.includes('missingTwo')), null, { timeout: 45000 });
  const markers = await page.evaluate(() => window.markers());
  const first = markers.find((item) => item.message.includes('missingOne'));
  assert.equal(first.startColumn, prefix.length + 1);
  assert.equal(first.endColumn, prefix.length + 1 + 'missingOne'.length);
  assert.deepEqual(await page.evaluate(() => window.requests), ['check']);
  await page.locator('[title^="错误: 2,"]').first().click();
  await page.getByRole('button').filter({ hasText: 'missingOne' }).first().click();
  assert.equal(await page.evaluate(() => window.__ysMonaco.editor.getPosition().column), prefix.length + 1);
  await edit('struct Entry { int customValue; }; int main(){ Entry value; value');
  await page.waitForFunction(() => window.markers().length === 0);
  await page.keyboard.type('.');
  await expectSuggestion('customValue');
  assert.equal(await page.evaluate(() => window.workerCount), 1);
  await edit('int main(){}');
  await page.waitForFunction(() => window.requests.filter((type) => type === 'check').length === 2);
  await page.getByText('语法检查通过', { exact: true }).first().waitFor();
  await page.evaluate(() => { window.holdCheck = true; });
  await edit('int main(){ oldError = 1; }');
  await page.waitForFunction(() => !!window.releaseCheck);
  await edit('int main(){ newError = 2; }');
  await page.waitForTimeout(1750);
  assert.equal(await page.evaluate(() => window.requests.filter((type) => type === 'check').length), 3);
  await page.evaluate(() => window.releaseCheck());
  await page.waitForFunction(() => window.markers().some((item) => item.message.includes('newError')));
  assert.equal(await page.evaluate(() => window.markers().some((item) => item.message.includes('oldError'))), false);
  assert.equal(await page.evaluate(() => window.workerCount), 1);
  await openEditor('/ide');
  await page.evaluate(() => {
    localStorage.setItem('ysc-cp-settings-v1', JSON.stringify({ autoCheck: false }));
    window.dispatchEvent(new Event('ysc-cp-settings-changed'));
  });
  await edit('struct Point { int customField; }; int main(){ Point point; point');
  await page.keyboard.type('.');
  await page.waitForTimeout(2100);
  assert.equal(await page.evaluate(() => window.workerCount), 0);
  await page.keyboard.press('Control+Space');
  await expectSuggestion('customField');
  assert.deepEqual(await page.evaluate(() => window.requests), ['complete']);
  await page.evaluate(() => {
    const { editor, monaco } = window.__ysMonaco;
    monaco.editor.setModelLanguage(editor.getModel(), 'python');
  });
  await edit('def solve_case(numbers):\n    dp = []\n    return ');
  await page.keyboard.type('num');
  await expectSuggestion('numbers');
  await edit('def solve_case(numbers):\n    return numbers\n\n');
  await page.keyboard.type('solve_c');
  await expectSuggestion('solve_case');
  assert.deepEqual(errors, []);
  console.log('短变量、函数、容器、Clang 成员、合并检查、中文列跳转、清标记与关闭自动检查通过');
} finally {
  await browser.close();
}
