import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { buildIndex } from '../scripts/build-index.mjs';
import { getContestNavigation, getContestProblemSummaries } from '../lib/data.js';
import { getIndexMetadata } from '../lib/problem-index.js';

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value));
}

test('比赛详情与离线清单按题补缺，切题条仅读索引，大小写与数字序号一致', (context) => {
  const contest = { platform: 'atcoder', problems: ['A10', 'A2', 'missing'] };
  const records = new Map([
    ['index.json', { problems: [{ id: 'a10', platform: 'atcoder', index: 'A10' }] }],
    ['a2.json', { id: 'a2', platform: 'atcoder', index: 'A2', statementMd: '原文', statementZhMd: '中文' }],
  ]);
  const reads = [];
  context.mock.method(fs, 'statSync', () => ({ mtimeMs: 1, size: 10 }));
  context.mock.method(fs, 'readFileSync', (file) => {
    reads.push(path.basename(file));
    return JSON.stringify(records.get(path.basename(file)));
  });
  assert.deepEqual(getContestNavigation(contest).map(({ id }) => id), ['a10']);
  assert.deepEqual(reads, ['index.json']);
  const items = getContestProblemSummaries(contest);
  assert.deepEqual(reads, ['index.json', 'a2.json', 'missing.json']);
  assert.deepEqual(items.map(({ id }) => id), ['a2', 'a10']);
  assert.equal(items[0].translated, true);
  assert.equal('statementMd' in items[0], false);
});

test('根布局只读元数据，元数据损坏时回退旧索引，文件恢复后自动更新', (context) => {
  const metadata = { generatedAt: '2026-01-01', stats: { problems: 5 }, schemaVersion: 2 };
  let version = 10;
  const reads = [];
  context.mock.method(fs, 'statSync', () => ({ mtimeMs: version, size: 100 }));
  context.mock.method(fs, 'readFileSync', (file) => {
    reads.push(path.basename(file));
    if (path.basename(file) === 'index.json') return JSON.stringify({ stats: { problems: 3 } });
    return version === 11 ? '{' : JSON.stringify(metadata);
  });
  assert.deepEqual(getIndexMetadata(), metadata);
  assert.deepEqual(getIndexMetadata(), metadata);
  assert.deepEqual(reads, ['metadata.json']);
  version++;
  assert.equal(getIndexMetadata().stats.problems, 3);
  version++;
  assert.deepEqual(getIndexMetadata(), metadata);
});

test('索引摘要版本化、按平台统计翻译、稳定哈希与轻量元数据往返', (context) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-index-test-'));
  context.after(() => fs.rmSync(root, { recursive: true, force: true }));
  writeJson(path.join(root, 'atcoder', 'problems', 'abc1_a.json'), {
    id: 'abc1_a', platform: 'atcoder', contestId: 'abc1', index: 'A',
    title: '$a$', fetchedAt: '2026-01-01', statementMd: '题面', statementZhMd: '译文',
  });
  writeJson(path.join(root, 'atcoder', 'contests.json'), [
    { id: 'abc1', platform: 'atcoder', title: 'abc1', startTime: 'not a date', problems: ['abc1_a'] },
    { id: 'abc2', platform: 'atcoder', title: 'abc2', startTime: '2026-01-01', problems: ['shared_a'] },
  ]);
  writeJson(path.join(root, 'codeforces', 'problems', 'shared_a.json'), {
    id: 'shared_a', platform: 'codeforces', contestId: 'shared', index: 'A', title: 'Shared', statementMd: '题面', statementZhMd: '译文',
  });

  const first = buildIndex(root);
  assert.equal(first.schemaVersion, 2);
  assert.match(first.contentHash, /^[a-f0-9]{64}$/);
  assert.equal(first.recentFetchedProblems[0].fetched, true);
  assert.equal(first.recentFetchedProblems[0].reuseOf, null);
  assert.equal(first.recentContests.find(({ id }) => id === 'abc2').translatedCount, 0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'metadata.json'), 'utf8')).contentHash, first.contentHash);
  const generatedAt = first.generatedAt;
  const stableHash = first.contentHash;
  const contestFile = path.join(root, 'atcoder', 'contests.json');
  writeJson(contestFile, JSON.parse(fs.readFileSync(contestFile, 'utf8')).reverse());
  const second = buildIndex(root);
  assert.equal(second.contentHash, stableHash);
  assert.equal(second.generatedAt, generatedAt);
});
