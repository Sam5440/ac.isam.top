import test from 'node:test';
import assert from 'node:assert/strict';
import { createLagDetector, createLanguageService, editorDiagnostics } from '../lib/compiler/language-service.mjs';
import { loadCpSettings, saveCpSettings } from '../lib/compiler/cp-settings.js';

test('所有新旧设备默认增强，只接受显式轻量偏好，保留关闭自动检查的旧设置', () => {
  let raw;
  const store = { getItem: () => raw, setItem: (_, value) => { raw = value; } };
  for (const value of [undefined, '{}', '{"languageMode":"auto"}', '{"languageMode":1}', 'null']) {
    raw = value;
    assert.equal(loadCpSettings(store).languageMode, 'enhanced');
  }
  raw = '{"autoCheck":false}';
  saveCpSettings({ languageMode: 'light' }, store);
  assert.equal(loadCpSettings(store).languageMode, 'light');
  assert.equal(loadCpSettings(store).autoCheck, false);
});

test('输入卡顿必须在 20 秒内独立出现三次，排除连续帧、偶发和休眠', () => {
  const lag = createLagDetector();
  for (const [time, delay] of [[100, 180], [800, 16], [1500, 9000], [20500, 200], [20600, 210], [21000, 190]]) {
    assert.equal(lag(time, delay), false);
  }
  assert.equal(lag(22000, 200), true);
  assert.equal(lag(23000, 250), false);
});

test('LSP 诊断保留 UTF-16 列，转换行号、严重度、空范围和来源', () => {
  const range = { start: { line: 0, character: 7 }, end: { line: 0, character: 7 } };
  const results = editorDiagnostics([1, 2, 3, 4].map((severity) => ({ range, severity, message: 'bug' })), 'clangd');
  assert.deepEqual(results[0], { source: 'clangd', line: 1, endLine: 1, col: 7, endCol: 8, message: 'bug', severity: 'error' });
  assert.deepEqual(results.map((item) => item.severity), ['error', 'warning', 'info', 'info']);
});

function setup(context) {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const states = [];
  const updates = [];
  const sessions = [];
  const published = [];
  const service = createLanguageService({
    create(options) {
      sessions.push(options);
      return {
        update: (change) => updates.push(change),
        request: (_, position) => position,
        dispose() {},
      };
    },
    version: 'c++20', source: 'clangd',
    onState: (state) => states.push(state),
    onDiagnostics: (snapshot) => published.push(snapshot),
  });
  const tick = async (ms) => {
    context.mock.timers.tick(ms);
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { states, updates, sessions, published, service, tick };
}

test('合并连续编辑，复用同语言引擎，切题和暂停后拒收旧诊断', async (context) => {
  const { sessions, updates, service, published, tick } = setup(context);
  service.edit({ path: 'a.cpp', code: 'a' });
  await tick(300);
  service.edit({ path: 'a.cpp', code: 'ab' });
  await tick(390);
  assert.equal(sessions.length, 0);
  await tick(10);
  assert.deepEqual(updates, [{ code: 'ab', revision: 2 }]);
  const next = { path: 'b.cpp', code: 'ab' };
  service.edit(next);
  sessions[0].onDiagnostics(2, []);
  const pos = await service.request('textDocument/hover', 'ab', { lineNumber: 3, column: 5 });
  assert.deepEqual(pos, { line: 2, character: 4 });
  assert.equal(updates[1].revision, 3);
  sessions[0].onDiagnostics(3, []);
  service.edit(next, true);
  sessions[0].onDiagnostics(3, []);
  assert.deepEqual(published, [next]);
  assert.equal(await service.request('textDocument/hover', 'ab', {}), null);
  assert.equal(sessions.length, 1);
  service.dispose();
  assert.ok(sessions[0].signal.aborted);
});

test('闲置释放，编辑时唤醒，诊断超时后进入临时兼容路径', async (context) => {
  const { sessions, states, service, tick } = setup(context);
  service.edit({ code: 'a' });
  await tick(400);
  sessions[0].onDiagnostics(1, []);
  await tick(300000);
  assert.equal(states.at(-1), 'idle');
  assert.ok(sessions[0].signal.aborted);
  service.edit({ code: 'b' });
  await tick(400);
  await tick(30000);
  assert.equal(states.at(-1), 'unavailable');
  assert.ok(sessions[1].signal.aborted);
});

test('取消启动中的请求不会泄漏文档，释放后迟到的引擎也会销毁', async () => {
  const startup = Promise.withResolvers();
  let disposed = false;
  const service = createLanguageService({ create: () => startup.promise, onState() {} });
  service.edit({ code: 'a' });
  const request = service.request('textDocument/completion', 'a', { lineNumber: 1, column: 2 });
  service.dispose();
  assert.equal(await request, null);
  startup.resolve({ dispose() { disposed = true; } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(disposed);
});

test('冷启动不占用补全的执行限时，取消旧请求后只提交新位置', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const startup = Promise.withResolvers();
  const positions = [];
  const service = createLanguageService({ create: () => startup.promise, onState() {} });
  service.edit({ code: 'entry.' });
  const old = service.request('textDocument/completion', 'entry.', { lineNumber: 1, column: 7 });
  service.edit({ code: 'entry.v' });
  assert.equal(await old, null);
  const latest = service.request('textDocument/completion', 'entry.v', { lineNumber: 1, column: 8 });
  context.mock.timers.tick(5000);
  startup.resolve({
    update() {}, dispose() {},
    request(method, position) { positions.push(position); return ['value']; },
  });
  assert.deepEqual(await latest, ['value']);
  assert.deepEqual(positions, [{ line: 0, character: 7 }]);
  service.dispose();
});
