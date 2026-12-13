import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = new URL(process.env.BASE_URL || 'http://localhost:3000');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname) && /^https?:$/.test(base.protocol));

const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    baseURL: base.origin,
    viewport: { width: 1600, height: 900 },
    serviceWorkers: 'block',
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => {
    if (response.url().includes('/compiler/') && response.status() >= 400) errors.push(response.url());
  });
  await page.route('**/*', (route) => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
  await page.addInitScript(() => {
    localStorage.setItem('ac-seen-version-v1', '99.99.99');
    localStorage.setItem('ysc-cp-settings-v1', JSON.stringify({
      defaultLang: 'cpp', cppStd: 'c++20', timeoutSec: 10, panelOpen: true, problemIdeOpen: true,
    }));
    localStorage.setItem('ysc-vec-mdppy-i6', JSON.stringify({
      compact: {
        layoutSchema: 2,
        assign: { files: 'left', statement: 'left', outline: 'left', tabs: 'left', samples: 'right', chat: 'right', settings: 'right' },
        leftOpen: false, rightOpen: true, leftW: 300, rightW: 300,
        leftTab: 'files', rightTab: 'samples', termOpen: true, termH: 280, termTab: 'terminal', showRun: true,
      },
    }));

    const NativeWorker = window.Worker;
    let nextWorkerId = 0;
    window.__compileWorkers = [];
    window.Worker = function MockableWorker(url, options) {
      if (!String(url).includes('/compiler-js/cpp-worker.js')) return new NativeWorker(url, options);
      const worker = {
        id: ++nextWorkerId,
        url: String(url),
        requests: [],
        timers: [],
        terminated: false,
        onmessage: null,
        emit(data) {
          if (!this.terminated) this.onmessage?.({ data });
        },
        postMessage(payload) {
          this.requests.push(payload);
          this.emit({ id: payload.id, type: 'stage', stage: '编译中' });
          if (payload.type === 'run-cases') {
            return;
          }
          if (payload.type === 'run' && payload.interactive && payload.sab) {
            setTimeout(() => {
              if (this.terminated) return;
              this.emit({ id: payload.id, type: 'stage', stage: '运行中' });
              this.emit({ id: payload.id, type: 'log', text: `TERMINAL_PENDING:${this.id}\n` });
            }, 0);
          }
        },
        terminate() {
          this.terminated = true;
          for (const timer of this.timers) clearInterval(timer);
        },
      };
      window.__compileWorkers.push(worker);
      queueMicrotask(() => worker.emit({ type: 'ready' }));
      return worker;
    };
  });

  await page.goto('/problems/luogu/P18194', { waitUntil: 'domcontentloaded' });
  const panel = page.locator('#compiler-panel');
  await panel.locator('[aria-label="关闭 IDE"]').waitFor();
  await page.waitForFunction(() => window.__ysMonaco?.editor.getValue().includes('bits/stdc++'));
  await page.getByRole('button', { name: '运行此样例', exact: true }).waitFor();
  await page.locator('[aria-label="终端面板"]').waitFor();
  await page.evaluate(() => {
    if (!crossOriginIsolated) throw new Error('回归需要 crossOriginIsolated 以测试交互输入');
    window.__ysMonaco.editor.setValue('#include <iostream>\n#include <string>\nint main() { std::string value; if (std::cin >> value) std::cout << value; }');
  });

  const sampleRun = page.getByRole('button', { name: '运行此样例', exact: true });
  const sampleStop = page.getByRole('button', { name: '停止样例', exact: true });
  const terminal = page.locator('[aria-label="终端面板"]');
  const terminalRun = terminal.getByRole('button', { name: /运行当前文件 \(F5\)/ });
  const terminalStop = terminal.getByRole('button', { name: '终止运行', exact: true });
  const requestCount = (type) => page.evaluate((requestedType) => window.__compileWorkers.reduce(
    (total, worker) => total + worker.requests.filter((request) => request.type === requestedType).length,
    0,
  ), type);
  const captureLatest = async (type) => page.evaluate((requestedType) => {
    for (let workerIndex = window.__compileWorkers.length - 1; workerIndex >= 0; workerIndex--) {
      const worker = window.__compileWorkers[workerIndex];
      for (let requestIndex = worker.requests.length - 1; requestIndex >= 0; requestIndex--) {
        if (worker.requests[requestIndex].type === requestedType) return { workerIndex, requestIndex, id: worker.requests[requestIndex].id };
      }
    }
    return null;
  }, type);
  const waitForRequest = async (type, before) => {
    try {
      await page.waitForFunction(({ requestedType, count }) => window.__compileWorkers.reduce(
        (total, worker) => total + worker.requests.filter((request) => request.type === requestedType).length,
        0,
      ) > count, { requestedType: type, count: before });
    } catch (error) {
      const state = await page.locator('[aria-label="样例"]').innerText().catch(() => '样例面板不可用');
      const button = await sampleRun.getAttribute('disabled').catch(() => null);
      throw new Error(`未创建 ${type} 请求：disabled=${button}; ${state}`, { cause: error });
    }
    return captureLatest(type);
  };
  const terminated = (ref) => page.evaluate(({ workerIndex }) => window.__compileWorkers[workerIndex].terminated, ref);
  const emit = (ref, message) => page.evaluate(({ target, data }) => {
    const worker = window.__compileWorkers[target.workerIndex];
    const payload = worker.requests[target.requestIndex];
    worker.emit({ id: payload.id, ...data });
  }, { target: ref, data: message });
  const finishSamples = (ref) => page.evaluate(({ target }) => {
    const worker = window.__compileWorkers[target.workerIndex];
    const payload = worker.requests[target.requestIndex];
    const result = { stdout: '0\n1\n3\n2\n3\n4\n4\n1\n4\n4', exitCode: 0, elapsedMs: 1, trap: null, overtime: false };
    worker.emit({ id: payload.id, type: 'case', index: 0, result });
    worker.emit({ id: payload.id, ok: true, runCases: { results: [result] } });
  }, { target: ref });
  const failSamples = (ref) => emit(ref, {
    ok: false,
    error: { kind: 'compile', message: 'MOCK_SAMPLE_COMPILE_ERROR', diagnostics: [{ line: 1, col: 1, message: 'sample compile failure' }] },
  });
  const finishTerminal = (ref) => emit(ref, {
    ok: true,
    run: { stdout: '', exitCode: 0, elapsedMs: 1, trap: null, overtime: false },
  });
  const waitForSampleResult = async () => {
    try {
      await page.getByText(/样例 1.*通过/).waitFor({ timeout: 5000 });
    } catch (error) {
      const state = await page.locator('[aria-label="样例"]').innerText();
      throw new Error(`样例结果未更新：${state}`, { cause: error });
    }
  };
  const startSample = async () => {
    const before = await requestCount('run-cases');
    await sampleRun.click();
    return waitForRequest('run-cases', before);
  };
  const startTerminal = async () => {
    const before = await requestCount('run');
    await terminalRun.click();
    const ref = await waitForRequest('run', before);
    assert.equal(await page.evaluate(({ workerIndex, requestIndex }) => {
      const payload = window.__compileWorkers[workerIndex].requests[requestIndex];
      return !!payload.interactive && !!payload.sab;
    }, ref), true, '终端运行应启用可续行 stdin');
    return ref;
  };

  const sampleFirst = await startSample();
  const terminalSecond = await startTerminal();
  assert.notEqual(sampleFirst.workerIndex, terminalSecond.workerIndex, '样例和终端应使用隔离的 Worker');
  assert.equal(await terminated(sampleFirst), false);
  assert.equal(await terminated(terminalSecond), false);
  await page.getByText(new RegExp(`TERMINAL_PENDING:${terminalSecond.workerIndex + 1}`)).waitFor();
  failSamples(sampleFirst);
  const sampleError = page.getByRole('alert', { name: '样例运行错误' });
  await sampleError.getByText(/MOCK_SAMPLE_COMPILE_ERROR/).waitFor();
  assert.equal(await terminated(terminalSecond), false, '样例编译错误不得终止终端任务');
  assert.match(await terminal.innerText(), /TERMINAL_PENDING:/, '样例错误不得清除终端已输出内容');
  finishTerminal(terminalSecond);
  await page.getByText(/程序结束（退出码 0/).waitFor();
  await sampleError.getByText(/MOCK_SAMPLE_COMPILE_ERROR/).waitFor();

  const terminalFirst = await startTerminal();
  const sampleSecond = await startSample();
  assert.notEqual(terminalFirst.workerIndex, sampleSecond.workerIndex, '终端先启动时，样例仍应独立编译');
  assert.equal(await terminated(terminalFirst), false);
  assert.equal(await terminated(sampleSecond), false);
  finishSamples(sampleSecond);
  await waitForSampleResult();
  finishTerminal(terminalFirst);
  await page.getByText(/程序结束（退出码 0/).waitFor();

  const terminalForSampleStop = await startTerminal();
  const sampleStopped = await startSample();
  await sampleStop.waitFor();
  await sampleStop.click();
  assert.equal(await terminated(sampleStopped), true, '停止样例应终止当前样例 Worker');
  assert.equal(await terminated(terminalForSampleStop), false, '停止样例不得终止并行终端 Worker');
  finishTerminal(terminalForSampleStop);
  await page.getByText(/程序结束（退出码 0/).waitFor();

  const sampleOriginal = await startSample();
  const terminalSurvivor = await startTerminal();
  const sampleReplacement = await startSample();
  assert.equal(await terminated(sampleOriginal), true, '重复启动样例应打断该入口的旧样例任务');
  assert.equal(await terminated(terminalSurvivor), false, '重复启动样例不得中断终端任务');
  await sampleStop.waitFor();
  await sampleStop.click();
  assert.equal(await terminated(sampleReplacement), true, '停止样例只终止当前样例任务');
  assert.equal(await terminated(terminalSurvivor), false, '停止样例继续保留并行终端任务');
  finishTerminal(terminalSurvivor);
  await page.getByText(/程序结束（退出码 0/).waitFor();

  const sampleSurvivor = await startSample();
  const terminalOriginal = await startTerminal();
  const terminalCount = await requestCount('run');
  await terminalRun.click();
  const terminalReplacement = await waitForRequest('run', terminalCount);
  assert.equal(await terminated(terminalOriginal), true, '重复启动终端应打断该入口的旧任务');
  assert.equal(await terminated(sampleSurvivor), false, '重复启动终端不得中断样例任务');
  await terminalStop.waitFor();
  await terminalStop.click();
  assert.equal(await terminated(terminalReplacement), true, '终止运行只终止当前终端任务');
  assert.equal(await terminated(sampleSurvivor), false, '终止终端不得中断并行样例任务');
  finishSamples(sampleSurvivor);
  await waitForSampleResult();

  assert.deepEqual(errors, []);
  console.log('P18194 样例与终端并行、入口内重启/停止隔离、编译错误隔离通过');
} finally {
  await browser.close();
}
