import assert from 'node:assert/strict';
import test from 'node:test';
import { collectSettings, SETTING_KEYS } from '../lib/settings-io.js';

const keys = SETTING_KEYS.map(({ key }) => key);
const [first, second, third] = keys;

test('collectSettings: 只读设置白名单，解析已保存的 JSON 并跳过缺失键', () => {
  const values = new Map([
    [first, '{"theme":"dark"}'],
    [second, 'false'],
    ['ac-private-unlock-v1', '{}'],
    ['stmt-chat-v1-demo', '[]'],
    ['ysc-cp-draft-demo', '"draft"'],
    ['other-app', 'true'],
  ]);
  const reads = [];
  const result = collectSettings({
    getItem(key) {
      reads.push(key);
      return values.get(key) ?? null;
    },
  });
  assert.deepEqual(reads, keys);
  assert.deepEqual(result, { [first]: { theme: 'dark' }, [second]: false });
  assert.deepEqual(collectSettings(null), {});
});

test('collectSettings: 坏 JSON 和空串原样保留，不影响后续设置', () => {
  const values = new Map([[first, ' {broken '], [second, ''], [third, '[1]']]);
  const result = collectSettings({ getItem: (key) => values.get(key) ?? null });
  assert.deepEqual(result, { [first]: ' {broken ', [second]: '', [third]: [1] });
});

test('collectSettings: 单键读取失败只跳过该键，前后设置不受影响', () => {
  const result = collectSettings({
    getItem(key) {
      if (key === second) throw new Error('读取失败');
      if (key === first) return '0';
      if (key === third) return 'true';
      return null;
    },
  });
  assert.deepEqual(result, { [first]: 0, [third]: true });
});
