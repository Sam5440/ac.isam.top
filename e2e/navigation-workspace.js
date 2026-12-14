import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { VERSION_SEEN_KEY } from '../lib/version-update.mjs';
import { IDE_SAMPLES_KEY } from '../lib/ide-samples.js';

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:3000');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname));
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ baseURL: base.origin, viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', (route) => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
  await page.addInitScript((versionKey) => {
    localStorage.setItem(versionKey, '99.99.99');
    window.bindingsIO = [];
    for (const method of ['get', 'put']) {
      const original = IDBObjectStore.prototype[method];
      IDBObjectStore.prototype[method] = function (value, ...rest) {
        const path = method === 'get' ? value : value.path;
        if (this.name === 'files' && path?.endsWith?.('/workspace.json')) window.bindingsIO.push({ method, path });
        return original.call(this, value, ...rest);
      };
    }
  }, VERSION_SEEN_KEY);
  await page.goto('/contests/atcoder/arc233');
  await page.evaluate((sampleKey) => new Promise((resolve, reject) => {
    const request = indexedDB.open('ac-ide', 2);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('files', { keyPath: 'path' });
      request.result.createObjectStore('view-history', { keyPath: ['platform', 'problemId'] });
    };
    request.onsuccess = () => {
      const database = request.result;
      const transaction = database.transaction('files', 'readwrite');
      const store = transaction.objectStore('files');
      const saved = {};
      for (let index = 0; index < 60; index++) {
        const folder = `sample-${index}`;
        const problem = { platform: 'atcoder', id: `${folder}_a`, title: folder, titleZh: '' };
        const samples = [{ input: '1', output: String(index) }];
        saved[`${folder}/A.cpp`] = { problem, cases: samples };
        const files = { 'A.cpp': { problem, samples } };
        const manifest = { format: 'ac-ide-bindings', version: 1, contest: { id: folder }, updatedAt: '2026-01-01T00:00:00.000Z', files };
        store.put({ path: `${folder}/A.cpp`, name: 'A.cpp', lang: 'cpp', content: 'int main(){}', updatedAt: 1 });
        store.put({ path: `${folder}/workspace.json`, name: 'workspace.json', lang: 'json', content: JSON.stringify(manifest), updatedAt: 1 });
      }
      localStorage.setItem(sampleKey, JSON.stringify(saved));
      transaction.oncomplete = () => { database.close(); window.bindingsIO = []; resolve(); };
      transaction.onabort = () => reject(transaction.error);
    };
    request.onerror = () => reject(request.error);
  }), IDE_SAMPLES_KEY);
  const results = [];
  for (const letter of ['a', 'b', 'a']) {
    await page.locator(`main a[href="/problems/atcoder/arc233_${letter}"]`).first().click();
    await page.locator(`#compiler-panel [role="tab"][title$="/${letter.toUpperCase()}.cpp"][aria-selected="true"]`).waitFor();
    await page.waitForFunction(() => !!window.__ysMonaco?.editor.getModel());
    await page.waitForTimeout(800);
    const calls = await page.evaluate(() => window.bindingsIO.splice(0));
    const unrelated = calls.filter((entry) => entry.path.startsWith('sample-'));
    console.log(letter, '其他目录读取', unrelated.filter((entry) => entry.method === 'get').length,
      '其他目录写入', unrelated.filter((entry) => entry.method === 'put').length, '总写入', calls.filter((entry) => entry.method === 'put').length);
    results.push({ unrelated, calls });
  }
  assert.deepEqual(errors, []);
  assert.equal(results.flatMap((result) => result.unrelated).length, 0);
  assert.equal(results[2].calls.filter((entry) => entry.method === 'put').length, 0);
  assert.ok(results[1].calls.some((entry) => entry.method === 'put'));
} finally {
  await browser.close();
}
