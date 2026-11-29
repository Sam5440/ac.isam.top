import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  VERSION_SEEN_KEY,
  changelogBetween,
  compareVersions,
  detectVersionUpdate,
  hasPriorSiteData,
  readSeenVersion,
  writeSeenVersion,
} from '../lib/version-update.mjs';

const SAMPLE_LOG = [
  { version: '1.11.11', date: '2026-11-29', title: 'v11', changes: ['c11'] },
  { version: '1.11.10', date: '2026-11-28', title: 'v10', changes: ['c10'] },
  { version: '1.11.9', date: '2026-11-28', title: 'v9', changes: ['c9'] },
  { version: '1.11.8', date: '2026-11-25', title: 'v8', changes: ['c8'] },
  { version: '1.5', date: '2026-11-09', title: 'v5', changes: ['c5'] },
];

function memStore(initial = {}) {
  const m = new Map(Object.entries(initial));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
}

test('compareVersions: 正确比较两段/三段及多位数版本号', () => {
  assert.equal(compareVersions('1.11.10', '1.11.9'), 1);
  assert.equal(compareVersions('1.11.9', '1.11.10'), -1);
  assert.equal(compareVersions('1.5', '1.5.0'), 0);
  assert.equal(compareVersions('1.5.1', '1.5'), 1);
  assert.equal(compareVersions('v1.11.11', '1.11.11'), 0);
  assert.equal(compareVersions('invalid', '1.0.0'), 0);
});

test('changelogBetween: 返回旧版本到最新版本之间的全部更新记录（不含旧版，含新版）', () => {
  const range = changelogBetween(SAMPLE_LOG, '1.11.8', '1.11.11');
  assert.deepEqual(
    range.map((e) => e.version),
    ['1.11.11', '1.11.10', '1.11.9'],
  );
  assert.deepEqual(
    changelogBetween(SAMPLE_LOG, '1.11.11', '1.11.11'),
    [],
  );
});

test('detectVersionUpdate: 跨版本升级返回全部中间变更', () => {
  const res = detectVersionUpdate({
    currentVersion: '1.11.11',
    seenVersion: '1.11.8',
    changelog: SAMPLE_LOG,
  });
  assert.equal(res.kind, 'upgraded');
  assert.equal(res.fromVersion, '1.11.8');
  assert.equal(res.toVersion, '1.11.11');
  assert.deepEqual(
    res.entries.map((e) => e.version),
    ['1.11.11', '1.11.10', '1.11.9'],
  );
});

test('detectVersionUpdate: 线上发现比当前页更新的版本时返回 available 与差异日志', () => {
  const onlineLog = [
    { version: '1.11.12', date: '2026-11-30', title: 'v12', changes: ['c12'] },
    ...SAMPLE_LOG,
  ];
  const res = detectVersionUpdate({
    currentVersion: '1.11.10',
    seenVersion: '1.11.9',
    onlineVersion: '1.11.12',
    changelog: SAMPLE_LOG,
    onlineChangelog: onlineLog,
  });
  assert.equal(res.kind, 'available');
  assert.equal(res.fromVersion, '1.11.9');
  assert.equal(res.toVersion, '1.11.12');
  assert.deepEqual(
    res.entries.map((e) => e.version),
    ['1.11.12', '1.11.11', '1.11.10'],
  );
});

test('detectVersionUpdate: 全新访客不弹窗，有历史痕迹但无版本记录的老用户展示最新版本', () => {
  const fresh = detectVersionUpdate({
    currentVersion: '1.11.11',
    seenVersion: null,
    changelog: SAMPLE_LOG,
    hasPriorData: false,
  });
  assert.equal(fresh.kind, 'none');

  const returning = detectVersionUpdate({
    currentVersion: '1.11.11',
    seenVersion: null,
    changelog: SAMPLE_LOG,
    hasPriorData: true,
  });
  assert.equal(returning.kind, 'upgraded');
  assert.equal(returning.fromVersion, null);
  assert.deepEqual(
    returning.entries.map((e) => e.version),
    ['1.11.11'],
  );
});

test('version-update storage: 读写已看版本与识别历史痕迹', () => {
  const store = memStore();
  assert.equal(readSeenVersion(store), null);
  assert.equal(hasPriorSiteData(store), false);
  writeSeenVersion('1.11.11', store);
  assert.equal(store.getItem(VERSION_SEEN_KEY), '1.11.11');
  assert.equal(readSeenVersion(store), '1.11.11');
  store.setItem('stmt-settings-v1', '{}');
  assert.equal(hasPriorSiteData(store), true);
});
