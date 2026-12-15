import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { simProblemHref } from '../lib/sim-contest.mjs';

const base = new URL(process.env.BASE_URL || 'http://localhost:3000');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname) && /^https?:$/.test(base.protocol));
const alternative = 'agminopr';
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    baseURL: base.origin,
    viewport: { width: 1600, height: 1000 },
    permissions: ['clipboard-read', 'clipboard-write'],
    serviceWorkers: 'block',
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== base.origin) return route.abort();
    if (request.method() === 'HEAD' && url.pathname.startsWith('/compiler/')) return route.fulfill({ status: 200 });
    return route.continue();
  });
  await page.addInitScript(answer => {
    localStorage.setItem('ac-seen-version-v1', '99.99.99');
    localStorage.setItem('ysc-cp-settings-v1', JSON.stringify({
      defaultLang: 'cpp', defaultMode: 'samples', panelOpen: true, problemIdeOpen: true,
    }));
    localStorage.setItem('ysc-vec-mdppy-i6', JSON.stringify({
      compact: {
        layoutSchema: 2,
        assign: { files: 'left', statement: 'left', outline: 'left', tabs: 'left', samples: 'right', chat: 'right', settings: 'right' },
        leftOpen: false, rightOpen: true, leftW: 300, rightW: 350,
        leftTab: 'files', rightTab: 'samples', termOpen: false, termH: 280, termTab: 'terminal', showRun: true,
      },
    }));
    window.__firstAnswer = answer;
    window.__checkerRequests = [];
    const nativePost = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (payload, ...options) {
      if (typeof payload?.source === 'string' && typeof payload?.expected === 'string' && typeof payload?.actual === 'string') {
        window.__checkerRequests.push(payload);
      }
      return nativePost.call(this, payload, ...options);
    };
    window.Worker = new Proxy(Worker, {
      construct(target, args) {
        if (!String(args[0]).includes('/compiler-js/cpp-worker.js')) return Reflect.construct(target, args);
        const worker = {
          emit(data) { this.onmessage?.({ data }); },
          terminate() { this.onmessage = null; },
          postMessage({ type, id, stdins }) {
            if (type !== 'run-cases') return;
            const outputs = { programming: window.__firstAnswer, mississippi: 'pism', atcoderbeginnercontest: 'oainbdcsetgr' };
            const results = stdins.map(input => ({
              stdout: `${outputs[input.trim()]}\n`, exitCode: 0, elapsedMs: 1, trap: null, overtime: false,
            }));
            queueMicrotask(() => {
              results.forEach((result, index) => worker.emit({ type: 'case', id, index, result }));
              worker.emit({ id, ok: true, runCases: { results } });
            });
          },
        };
        queueMicrotask(() => worker.emit({ type: 'ready' }));
        return worker;
      },
    });
  }, alternative);

  await page.goto('/problems/atcoder/abc488_b', { waitUntil: 'domcontentloaded' });
  const samples = page.locator('#compiler-panel [aria-label="样例"]');
  const toggle = samples.getByRole('button', { name: '检验程序源码', exact: true });
  const copy = samples.getByRole('button', { name: '复制检验程序', exact: true });
  await toggle.waitFor();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  await toggle.click();
  await copy.waitFor();
  const source = await samples.locator('pre > code').filter({ hasText: 'function check' }).textContent();
  assert.match(source, /^function check\s*\(\s*input\s*,\s*expected\s*,\s*actual\s*\)/);
  await copy.click();
  await page.waitForFunction(async text => (await navigator.clipboard.readText()) === text, source);
  await toggle.click();
  await copy.waitFor({ state: 'detached' });

  const first = samples.getByRole('listitem').filter({ hasText: '样例 1' }).first();
  for (const [answer, status] of [[alternative, '通过'], [`${alternative}a`, '未通过']]) {
    await page.evaluate(value => { window.__firstAnswer = value; }, answer);
    await first.getByRole('button', { name: '运行此样例', exact: true }).click();
    await first.getByText('答案错误', { exact: true }).waitFor();
    await first.getByRole('status').filter({ hasText: 'AI 样例检验' }).getByText(status, { exact: true }).waitFor();
    const request = await page.evaluate(() => window.__checkerRequests.at(-1));
    assert.equal(request.source, source);
    assert.equal(request.input.trim(), 'programming');
    assert.equal(request.expected.trim(), 'pirnogma');
    assert.equal(request.actual.trim(), answer);
  }

  const contest = { id: 'sample-checker', name: '样例检验回归', problems: [{ platform: 'atcoder', id: 'abc488_b' }] };
  await page.goto(simProblemHref(contest, 0), { waitUntil: 'domcontentloaded' });
  const dock = page.locator('#compiler-panel');
  await dock.getByRole('button', { name: '检验程序源码', exact: true }).waitFor();
  await dock.getByRole('button', { name: '运行程序', exact: true }).click();
  const verdicts = dock.getByRole('status').filter({ hasText: 'AI 样例检验' });
  await verdicts.nth(2).waitFor();
  assert.deepEqual(await verdicts.getByText('通过', { exact: true }).allTextContents(), ['通过', '通过', '通过']);
  await dock.locator('summary').filter({ hasText: '样例 1' }).getByText('WA', { exact: true }).waitFor();
  assert.equal(await dock.locator('summary').getByText('AC', { exact: true }).count(), 2);
  assert.deepEqual(await page.evaluate(() => window.__checkerRequests.map(request => request.actual.trim())), [alternative, 'pism', 'oainbdcsetgr']);
  assert.deepEqual(errors, []);
  console.log('ABC488 B 题目页与模拟赛的文本判定、QuickJS 样例检验、源码展开与复制通过');
} finally {
  await browser.close();
}
