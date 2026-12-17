import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEEPSEEK_AUTO_SYNC_ATTEMPTS,
  DEEPSEEK_AUTO_SYNC_TIMEOUT_MS,
  DEEPSEEK_OPENED_DAY_KEY,
  hasOpenedDeepSeekToday,
  localDateKey,
  markDeepSeekOpenedToday,
  shouldPromptDeepSeekLogin,
} from '../lib/deepseek-login-prompt.mjs';
import { collectSettings } from '../lib/settings-io.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    map,
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
  };
}

test('DeepSeek 同步重试与超时常量符合要求（3 次 / 10 秒）', () => {
  assert.equal(DEEPSEEK_AUTO_SYNC_ATTEMPTS, 3);
  assert.equal(DEEPSEEK_AUTO_SYNC_TIMEOUT_MS, 10000);
});

test('localDateKey 使用本机日历日期并正确识别跨天', () => {
  const d1 = new Date(2026, 11, 17, 0, 5, 0);
  const d2 = new Date(2026, 11, 17, 23, 59, 0);
  const d3 = new Date(2026, 11, 18, 0, 1, 0);
  assert.equal(localDateKey(d1), '2026-12-17');
  assert.equal(localDateKey(d2), '2026-12-17');
  assert.equal(localDateKey(d3), '2026-12-18');
  assert.equal(localDateKey('invalid-date'), '');
});

test('hasOpenedDeepSeekToday 与 markDeepSeekOpenedToday 按自然日读写且容错存储异常', () => {
  const store = createMemoryStorage();
  const day1 = new Date(2026, 11, 17, 10, 0, 0);
  const day2 = new Date(2026, 11, 18, 9, 0, 0);

  assert.equal(hasOpenedDeepSeekToday(store, day1), false);
  assert.equal(markDeepSeekOpenedToday(store, day1), true);
  assert.equal(store.getItem(DEEPSEEK_OPENED_DAY_KEY), '2026-12-17');
  assert.equal(hasOpenedDeepSeekToday(store, day1), true);
  assert.equal(hasOpenedDeepSeekToday(store, day2), false);

  // 存储抛错或为空时不崩溃
  const broken = {
    getItem() {
      throw new Error('denied');
    },
    setItem() {
      throw new Error('quota');
    },
  };
  assert.equal(hasOpenedDeepSeekToday(broken, day1), false);
  assert.equal(markDeepSeekOpenedToday(broken, day1), false);
  assert.equal(hasOpenedDeepSeekToday(null, day1), false);

  // ac-deepseek-opened-day-v1 为设备本地记录，不进设置导出
  assert.deepEqual(collectSettings(store), {});
});

test('shouldPromptDeepSeekLogin 全分支判定准确', () => {
  const base = {
    isDeepSeek: true,
    extensionReady: true,
    hasAuthStatus: true,
    status: 'need_login',
    openedToday: false,
    alreadyPrompted: false,
  };

  assert.equal(shouldPromptDeepSeekLogin(base), true);
  assert.equal(shouldPromptDeepSeekLogin({ ...base, status: 'error' }), true);
  assert.equal(shouldPromptDeepSeekLogin({ ...base, status: 'timeout' }), true);

  assert.equal(shouldPromptDeepSeekLogin({ ...base, status: 'synced' }), false);
  assert.equal(shouldPromptDeepSeekLogin({ ...base, status: 'checking' }), false);
  assert.equal(shouldPromptDeepSeekLogin({ ...base, status: 'idle' }), false);
  assert.equal(shouldPromptDeepSeekLogin({ ...base, status: 'legacy' }), false);
  assert.equal(shouldPromptDeepSeekLogin({ ...base, isDeepSeek: false }), false);
  assert.equal(shouldPromptDeepSeekLogin({ ...base, extensionReady: false }), false);
  assert.equal(shouldPromptDeepSeekLogin({ ...base, hasAuthStatus: false }), false);
  assert.equal(shouldPromptDeepSeekLogin({ ...base, openedToday: true }), false);
  assert.equal(shouldPromptDeepSeekLogin({ ...base, alreadyPrompted: true }), false);
});
