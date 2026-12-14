import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CP_SETTINGS_KEY, loadCpSettings, saveCpSettings } from '../lib/compiler/cp-settings.js';

function memStore(initial = {}) {
  const m = new Map(Object.entries(initial));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
}

test('cp-settings: 自动检查默认开启，允许关闭，损坏值回退', () => {
  const store = memStore();
  assert.equal(loadCpSettings(store).autoCheck, true);
  saveCpSettings({ autoCheck: false }, store);
  assert.equal(loadCpSettings(store).autoCheck, false);
  store.setItem(CP_SETTINGS_KEY, JSON.stringify({ autoCheck: 'false' }));
  assert.equal(loadCpSettings(store).autoCheck, true);
});

test('cp-settings: 首次使用与旧设置升级均默认快速编译、开启空闲预热、关闭预测性编译', () => {
  const store = memStore();
  for (const saved of [undefined, { cppStd: 'c++17', autoCheck: false }]) {
    if (saved) store.setItem(CP_SETTINGS_KEY, JSON.stringify(saved));
    const settings = loadCpSettings(store);
    assert.equal(settings.cppOptimization, 'O0');
    assert.equal(settings.cppPrewarm, true);
    assert.equal(settings.predictiveCompile, false);
    if (saved) {
      assert.equal(settings.cppStd, 'c++17');
      assert.equal(settings.autoCheck, false);
    }
  }
});

test('cp-settings: 三档优化等级与两个后台开关独立保存，关闭自动检查保留预测偏好', () => {
  const store = memStore();
  saveCpSettings({ cppPrewarm: false, predictiveCompile: true }, store);
  for (const cppOptimization of ['O2', 'O1', 'O0']) {
    saveCpSettings({ cppOptimization }, store);
    saveCpSettings({ autoCheck: false }, store);
    const settings = loadCpSettings(store);
    assert.equal(settings.cppOptimization, cppOptimization);
    assert.equal(settings.cppPrewarm, false);
    assert.equal(settings.predictiveCompile, true);
  }
});

test('cp-settings: 读写均拒绝未知编译参数和非布尔开关', () => {
  const store = memStore();
  for (const cppOptimization of ['O3', '-O1', 'O2 -g', 2, null, ['O1']]) {
    const invalid = { cppOptimization, cppPrewarm: 'false', predictiveCompile: 'true' };
    store.setItem(CP_SETTINGS_KEY, JSON.stringify(invalid));
    for (const settings of [loadCpSettings(store), saveCpSettings(invalid, store)]) {
      assert.equal(settings.cppOptimization, 'O0');
      assert.equal(settings.cppPrewarm, true);
      assert.equal(settings.predictiveCompile, false);
    }
  }
});

test('cp-settings: 题目页 IDE 开合/宽度默认与归一化', () => {
  const store = memStore();
  const base = loadCpSettings(store);
  assert.equal(base.problemIdeOpen, null);
  assert.equal(base.problemIdeWidth, null);

  store.setItem(CP_SETTINGS_KEY, JSON.stringify({ problemIdeOpen: true, problemIdeWidth: 512 }));
  const saved = loadCpSettings(store);
  assert.equal(saved.problemIdeOpen, true);
  assert.equal(saved.problemIdeWidth, 512);

  // 脏数据：非布尔 / 超范围 / 非数字
  store.setItem(CP_SETTINGS_KEY, JSON.stringify({ problemIdeOpen: 'yes', problemIdeWidth: 99999 }));
  const dirty = loadCpSettings(store);
  assert.equal(dirty.problemIdeOpen, null);
  assert.equal(dirty.problemIdeWidth, 4000);
  store.setItem(CP_SETTINGS_KEY, JSON.stringify({ problemIdeWidth: 'abc' }));
  assert.equal(loadCpSettings(store).problemIdeWidth, null);
  store.setItem(CP_SETTINGS_KEY, JSON.stringify({ problemIdeWidth: 100 }));
  assert.equal(loadCpSettings(store).problemIdeWidth, 320);
});

test('cp-settings: 保存题目页 IDE 偏好不会动其他字段', () => {
  const store = memStore();
  saveCpSettings({ defaultLang: 'python' }, store);
  saveCpSettings({ problemIdeOpen: false, problemIdeWidth: 600 }, store);
  const s = loadCpSettings(store);
  assert.equal(s.defaultLang, 'python');
  assert.equal(s.problemIdeOpen, false);
  assert.equal(s.problemIdeWidth, 600);
});

test('cp-settings: 状态栏字符统计/编码/语言版本默认隐藏并校验布尔类型', () => {
  const store = memStore();
  const base = loadCpSettings(store);
  assert.equal(base.statusShowCharStats, false);
  assert.equal(base.statusShowEncoding, false);
  assert.equal(base.statusShowLangVersion, false);

  saveCpSettings({ statusShowCharStats: true, statusShowEncoding: true, statusShowLangVersion: true }, store);
  const enabled = loadCpSettings(store);
  assert.equal(enabled.statusShowCharStats, true);
  assert.equal(enabled.statusShowEncoding, true);
  assert.equal(enabled.statusShowLangVersion, true);

  store.setItem(
    CP_SETTINGS_KEY,
    JSON.stringify({ statusShowCharStats: 'yes', statusShowEncoding: 1, statusShowLangVersion: null }),
  );
  const dirty = loadCpSettings(store);
  assert.equal(dirty.statusShowCharStats, false);
  assert.equal(dirty.statusShowEncoding, false);
  assert.equal(dirty.statusShowLangVersion, false);
});
