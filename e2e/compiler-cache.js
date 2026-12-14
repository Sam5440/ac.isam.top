import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { CP_SETTINGS_KEY } from '../lib/compiler/cp-settings.js';
import { VERSION_SEEN_KEY } from '../lib/version-update.mjs';

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:3000');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname));
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ baseURL: base.origin, viewport: { width: 1600, height: 900 }, serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', (route) => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
  await page.addInitScript((key) => {
    localStorage.setItem(key, '99.99.99');
    window.jobs = [];
    window.Worker = class extends Worker {
      constructor(url, options) {
        super(url, options);
        if (!String(url).includes('/compiler-js/cpp-worker.js')) return;
        this.pending = new Map();
        this.addEventListener('message', ({ data }) => {
          const job = this.pending.get(data.id);
          if (!job) return;
          if (data.type === 'stage') job.stages.push(data.stage);
          if (data.type === 'artifact') job.built = true;
          if (data.ok != null) {
            job.result = data.run ?? data.runCases ?? data.prepared ?? data.error;
            this.pending.delete(data.id);
          }
        });
      }
      postMessage(data, ...args) {
        if (this.pending) {
          const job = { type: data.type, level: data.optimization, predict: data.predict, stages: [] };
          this.pending.set(data.id, job);
          window.jobs.push(job);
        }
        super.postMessage(data, ...args);
      }
    };
  }, VERSION_SEEN_KEY);
  await page.goto('/problems/luogu/P18194', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__ysMonaco?.editor.getModel()?.getLanguageId() === 'cpp');
  const edit = (code) => page.evaluate((text) => window.__ysMonaco.editor.setValue(text), code);
  const update = (patch) => page.evaluate(({ key, patch }) => {
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)), ...patch }));
    window.dispatchEvent(new Event('ysc-cp-settings-changed'));
  }, { key: CP_SETTINGS_KEY, patch });
  const job = async (type, index = 0) => {
    const handle = await page.waitForFunction(({ type, index }) => {
      const record = window.jobs.filter((item) => item.type === type)[index];
      return record?.result && record;
    }, { type, index }, { timeout: 45000 });
    return handle.jsonValue();
  };
  const program = `#include <bits/stdc++.h>
#define int long long
int counter;
signed main() {
#ifdef __OPTIMIZE__
  std::cout << "optimized ";
#endif
  std::cout << "value " << ++counter << '\\n';
}
#define cout customOut
#define setvbuf(dummy) dummy`;
  await page.waitForTimeout(5200);
  assert.equal(await page.evaluate(() => window.jobs.length), 0);
  await edit(program);
  const warm = await job('prepare');
  assert.equal(warm.predict, false);
  assert.equal(warm.level, 'O0');
  assert.equal(warm.result.pch, true);
  assert.ok(!warm.built);
  const run = page.locator('#compiler-panel button[title^="运行当前文件"]').first();
  await run.click();
  const first = await job('run');
  assert.equal(first.result.stdout.trim(), 'value 1');
  assert.equal(first.result.timings.cacheHit, false);
  await page.getByRole('button', { name: '运行此样例', exact: true }).first().click();
  const sample = await job('run-cases');
  assert.ok(sample.result.timings.cacheHit);
  assert.equal(sample.result.results[0].stdout.trim(), 'value 1');
  await update({ cppPrewarm: false, predictiveCompile: true, cppOptimization: 'O2' });
  await edit('int main(){ invalidName = 42; }');
  await page.waitForFunction(() => window.__ysMonaco.monaco.editor.getModelMarkers({ owner: 'compiler' })
    .some((marker) => marker.message.includes('invalidName')));
  await page.waitForTimeout(2600);
  assert.equal(await page.evaluate(() => window.jobs.some((item) => item.predict)), false);
  await edit(program);
  const predicted = await job('prepare', 1);
  assert.equal(predicted.predict, true);
  assert.equal(predicted.level, 'O2');
  assert.ok(predicted.built);
  assert.ok(!predicted.stages.some((stage) => stage.startsWith('运行')));
  await run.click();
  const second = await job('run', 1);
  assert.ok(second.result.timings.cacheHit);
  assert.equal(second.result.stdout.trim(), 'optimized value 1');
  await update({ autoCheck: false });
  await edit('int main(){return 0;}');
  await page.waitForTimeout(3000);
  assert.equal(await page.evaluate(() => window.jobs.filter((item) => item.predict).length), 1);
  assert.deepEqual(errors, []);
  console.log('默认只预热、宏兼容、终端和样例复用、优化等级失效、无错误才预测、关闭检查暂停预测通过');
} finally {
  await browser.close();
}
