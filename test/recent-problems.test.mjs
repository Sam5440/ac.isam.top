import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { getRecentlyFetchedProblems } from '../lib/data.js';
import { buildIndex } from '../scripts/build-index.mjs';
import {
  MAX_RECENT_FETCHED_PROBLEMS,
  recentProblemLimit,
  selectRecentlyFetched,
  summarizeProblem,
} from '../lib/recent-problems.mjs';

test('抓取摘要：按抓取时间降序，跳过无时间记录，不带入完整题面', () => {
  const problems = [
    { id: 'old', platform: 'atcoder', contestId: '1', index: 'A', title: '$n$ Old', fetchedAt: '2026-01-01', statementZhMd: '' },
    { id: 'new', platform: 'codeforces', contestId: '2', index: 'B', title: 'New', titleZh: '新题', fetchedAt: '2026-02-01', statementZhMd: '译文' },
    { id: 'missing-date', platform: 'atcoder', fetchedAt: null },
  ];

  assert.deepEqual(selectRecentlyFetched(problems.map(summarizeProblem)), [
    {
      id: 'new', platform: 'codeforces', contestId: '2', index: 'B', title: 'New',
      titleZh: '新题', difficulty: null, translated: true, fetched: true, reuseOf: null, fetchedAt: '2026-02-01',
    },
    {
      id: 'old', platform: 'atcoder', contestId: '1', index: 'A', title: 'n Old',
      titleZh: null, difficulty: null, translated: false, fetched: false, reuseOf: null, fetchedAt: '2026-01-01',
    },
  ]);
  assert.equal(problems[0].title, '$n$ Old');
});

test('抓取摘要：相同时间稳定排序，数量不超过 200', () => {
  const problems = Array.from({ length: MAX_RECENT_FETCHED_PROBLEMS + 10 }, (_, index) => ({
    id: `p${index}`,
    platform: 'atcoder',
    fetchedAt: new Date(Date.UTC(2026, 0, index + 1)).toISOString(),
  }));

  assert.equal(selectRecentlyFetched(problems, 3).length, 3);
  assert.equal(selectRecentlyFetched(problems).length, MAX_RECENT_FETCHED_PROBLEMS);
  assert.deepEqual(selectRecentlyFetched([]), []);
  const tied = [{ id: 'z', fetchedAt: '2026-01-01' }, { id: 'a', fetchedAt: '2026-01-01' }];
  assert.deepEqual(selectRecentlyFetched(tied), tied);
});

test('读取数量：沿用默认 40 条和上下限', () => {
  assert.equal(recentProblemLimit(), 40);
  assert.equal(recentProblemLimit(0), 40);
  assert.equal(recentProblemLimit(-5), 1);
  assert.equal(recentProblemLimit(500), MAX_RECENT_FETCHED_PROBLEMS);
  assert.equal(recentProblemLimit('not a number'), 40);
});

test('发布索引包含最近抓取摘要，避免首页回退扫描全部题面文件', () => {
  const index = JSON.parse(fs.readFileSync(path.resolve('data/index.json'), 'utf8'));
  assert.equal(index.recentFetchedProblems?.length, MAX_RECENT_FETCHED_PROBLEMS);
  assert.ok(index.recentFetchedProblems.every((problem) => problem.fetchedAt && !('statementMd' in problem)));
});

test('索引往返：旧版实时回退，新版含空数组不扫描，时间变化单独触发更新', (context) => {
  const root = path.resolve('data');
  const folder = path.join(root, 'atcoder', 'problems');
  const indexFile = path.join(root, 'index.json');
  const files = new Map([[indexFile, JSON.stringify({ generatedAt: '2025-01-01' })]]);
  const contests = [1, 2].map((id) => ({ id, platform: 'atcoder', startTime: `2026-01-0${id}` }));
  files.set(path.join(root, 'atcoder', 'contests.json'), JSON.stringify(contests));
  const save = (id, fetchedAt) => files.set(path.join(folder, `${id}.json`), JSON.stringify({
    id: `abc${id}_a`, index: 'A', platform: 'atcoder', contestId: id, title: '$a$ &amp;lt;',
    fetchedAt, statementMd: '题面', statementZhMd: '译文', samples: [],
  }));
  save(1, '2026-01-03');
  save(2, '2026-01-02');
  let scans = 0;
  let version = 1;
  context.mock.method(fs, 'readdirSync', (directory) => {
    scans++;
    return directory === folder ? ['1.json', '2.json'] : [];
  });
  context.mock.method(fs, 'statSync', (file) => ({ mtimeMs: version, size: files.get(file)?.length }));
  context.mock.method(fs, 'readFileSync', (file) => files.get(file));
  context.mock.method(fs, 'mkdirSync', () => {});
  context.mock.method(fs, 'writeFileSync', (file, contents) => files.set(file, contents));
  context.mock.method(fs, 'renameSync', (from, to) => {
    assert.ok([indexFile, path.join(root, 'metadata.json')].includes(to));
    files.set(to, files.get(from));
    version++;
  });

  assert.equal(getRecentlyFetchedProblems(1)[0].id, 'abc1_a');
  save(2, '2026-01-04');
  assert.equal(getRecentlyFetchedProblems(1)[0].id, 'abc2_a');
  save(2, '2026-01-02');
  const fallback = getRecentlyFetchedProblems();
  const index = buildIndex();
  assert.deepEqual(index.recentFetchedProblems, fallback);
  assert.equal(index.recentProblems[0].id, 'abc2_a');
  assert.equal(index.stats.translated, 2);
  assert.equal(index.recentContests[0].translatedCount, 1);
  assert.ok(index.problems.every((item) => !('fetchedAt' in item) && !('statementMd' in item)));
  assert.equal(index.recentFetchedProblems[0].title, 'a &lt;');
  const afterBuild = scans;
  assert.deepEqual(getRecentlyFetchedProblems(1), fallback.slice(0, 1));
  assert.equal(scans, afterBuild);

  const fixedDate = '2026-02-01T00:00:00.000Z';
  files.set(indexFile, JSON.stringify({ ...index, generatedAt: fixedDate }));
  assert.equal(buildIndex().generatedAt, fixedDate);
  save(1, '2026-01-05');
  assert.notEqual(buildIndex().generatedAt, fixedDate);
  assert.equal(getRecentlyFetchedProblems(1)[0].fetchedAt, '2026-01-05');
  files.set(indexFile, JSON.stringify({ recentFetchedProblems: [] }));
  version++;
  const beforeEmpty = scans;
  assert.deepEqual(getRecentlyFetchedProblems(), []);
  assert.equal(scans, beforeEmpty);
});
