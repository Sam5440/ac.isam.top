import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  collectSettings,
  importAllSettings,
  SETTING_KEYS,
  validateImportPayload,
} from '../lib/settings-io.js';

const main = 'stmt-settings-v1';
const language = 'stmt-lang-v2';
const completion = 'ysc-ai-settings-v1';
const draft = 'ysc-cp-draft-demo';

function mockStorage(context, initial) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const values = new Map(Object.entries(initial));
  const localStorage = {
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); },
  };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { localStorage } });
  context.after(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else delete globalThis.window;
  });
  return values;
}

describe('设置导出', () => {
  test('只读取白名单中的设置，跳过缺失项和设备数据', () => {
    const values = new Map([
      [main, '{"theme":"dark"}'],
      [language, 'false'],
      ['ac-private-unlock-v1', '{}'],
      ['stmt-chat-v1-demo', '[]'],
      [draft, '"draft"'],
      ['other-app', 'true'],
    ]);
    const reads = [];
    const result = collectSettings({
      getItem(key) {
        reads.push(key);
        return values.get(key) ?? null;
      },
    });
    assert.deepEqual(reads, SETTING_KEYS.map(({ key }) => key));
    assert.deepEqual(result, { [main]: { theme: 'dark' }, [language]: false });
    assert.deepEqual(collectSettings(null), {});
  });

  test('原样保留损坏的 JSON 和空串，继续解析后续设置', () => {
    const values = new Map([[main, ' {broken '], [language, ''], [completion, '[1]']]);
    const result = collectSettings({ getItem: (key) => values.get(key) ?? null });
    assert.deepEqual(result, { [main]: ' {broken ', [language]: '', [completion]: [1] });
  });

  test('单项读取失败时保留其余设置', () => {
    const result = collectSettings({
      getItem(key) {
        if (key === language) throw new Error('读取失败');
        if (key === main) return '0';
        if (key === completion) return 'true';
        return null;
      },
    });
    assert.deepEqual(result, { [main]: 0, [completion]: true });
  });
});

describe('设置导入', () => {
  const header = { app: 'ac.isam.top', kind: 'settings' };

  test('校验文件类型和设置清单，只统计已知键', () => {
    assert.equal(validateImportPayload(null).ok, false);
    assert.match(validateImportPayload({ ...header, kind: 'backup', items: {} }).error, /kind/);
    assert.match(validateImportPayload(header).error, /items/);
    assert.match(validateImportPayload({ ...header, items: { retired: true } }).error, /没有本站/);
    assert.deepEqual(validateImportPayload({ ...header, items: { [main]: {}, retired: true } }), {
      ok: true, itemCount: 1,
    });
  });

  test('合并时覆盖同名设置，保留文件中缺少的设置', (context) => {
    const values = mockStorage(context, { [main]: '{"theme":"light"}', [language]: 'en' });
    const items = { [main]: { theme: 'dark' }, [completion]: true };
    assert.equal(importAllSettings({ ...header, items }), 2);
    assert.equal(JSON.parse(values.get(main)).theme, 'dark');
    assert.equal(values.get(language), 'en');
    assert.equal(values.get(completion), 'true');
  });

  test('合并时跳过损坏或类型错误的主设置，继续写入有效项', (context) => {
    const values = mockStorage(context, { [main]: '{"theme":"light"}', [draft]: '本机草稿' });
    for (const invalid of ['{broken', null, [], false]) {
      values.delete(language);
      const items = { [main]: invalid, [language]: 'zh', [draft]: '外部草稿' };
      assert.equal(importAllSettings({ ...header, items }), 1);
      assert.equal(values.get(main), '{"theme":"light"}');
      assert.equal(values.get(language), 'zh');
      assert.equal(values.get(draft), '本机草稿');
    }
  });

  test('替换时清除旧设置，忽略文件中的草稿和聊天记录', (context) => {
    const values = mockStorage(context, { [language]: 'en', [draft]: '本机草稿' });
    const items = { [main]: '{"theme":"dark"}', [draft]: '外部草稿', 'stmt-chat-sessions-v1-demo': [] };
    assert.equal(importAllSettings({ ...header, items }, { mode: 'replace' }), 1);
    assert.equal(JSON.parse(values.get(main)).theme, 'dark');
    assert.equal(values.has(language), false);
    assert.equal(values.get(draft), '本机草稿');
    assert.equal(values.has('stmt-chat-sessions-v1-demo'), false);
  });

  test('替换前拒绝其他应用的文件，保留原设置和本机草稿', (context) => {
    const values = mockStorage(context, { [language]: 'en', [draft]: '本机草稿' });
    const before = new Map(values);
    const payload = { ...header, app: 'other', items: { [language]: 'zh' } };
    assert.throws(() => importAllSettings(payload, { mode: 'replace' }), /其他应用/);
    assert.deepEqual(values, before);
  });
});
