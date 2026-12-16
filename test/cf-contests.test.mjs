import assert from 'node:assert/strict';
import test from 'node:test';

import { cfContestNeedsFetch, orderFinishedCfContests, selectCfContestsForScan } from '../scripts/lib/cf.mjs';

test('Codeforces 比赛按结束时间排序，不按场次编号推测新旧', () => {
  const contests = [
    { id: 2297, startTimeSeconds: 1797345300, durationSeconds: 7200 },
    { id: 2296, startTimeSeconds: 1797149100, durationSeconds: 18_000 },
    { id: 2295, startTimeSeconds: 1797000300, durationSeconds: 8100 },
    { id: 2293, startTimeSeconds: 1797258900, durationSeconds: 7200 },
    { id: 2294, startTimeSeconds: 1796481300, durationSeconds: 7200 },
    { id: 2282, startTimeSeconds: 1796740500, durationSeconds: 9000 },
  ];

  const ordered = orderFinishedCfContests(contests);
  assert.deepEqual(ordered.map(({ id }) => id), [2297, 2293, 2296, 2295, 2282, 2294]);
  assert.deepEqual(ordered.slice(0, 3).map(({ id }) => id), [2297, 2293, 2296]);
  assert.deepEqual(contests.map(({ id }) => id), [2297, 2296, 2295, 2293, 2294, 2282]);
});

test('CF 扫描固定最近三场，并兜底捕获 14 天内未完整抓取的比赛', () => {
  const nowSeconds = 1_800_000_000;
  const contests = Array.from({ length: 8 }, (_, index) => ({
    id: 2300 - index,
    startTimeSeconds: nowSeconds - (index + 1) * 24 * 60 * 60,
    durationSeconds: 7200,
  }));
  const selected = selectCfContestsForScan(contests, (contest) => contest.id === 2296, 3, nowSeconds);

  assert.deepEqual(selected.map(({ id }) => id), [2300, 2299, 2298, 2296]);
  assert.deepEqual(selectCfContestsForScan(contests, () => false, 3, nowSeconds).map(({ id }) => id), [2300, 2299, 2298]);
  assert.deepEqual(selectCfContestsForScan(contests, () => true, 0, nowSeconds), []);
});

test('比赛记录缺失时优先补抓，即使题目元数据列表为空', () => {
  const contest = { id: 2293 };
  assert.equal(cfContestNeedsFetch(contest, false, [], () => true), true);
  assert.equal(cfContestNeedsFetch(contest, true, [], () => false), true);
  assert.equal(cfContestNeedsFetch(contest, true, [], () => false, ['2293A']), true);
  assert.equal(cfContestNeedsFetch(contest, true, [{ index: 'A' }], () => false), true);
  assert.equal(cfContestNeedsFetch(contest, true, [{ index: 'A' }], () => true), false);
  assert.equal(cfContestNeedsFetch(contest, true, [], (id) => id !== '2293B', ['2293A', '2293B']), true);
  assert.equal(cfContestNeedsFetch(contest, true, [], () => true, ['2293A']), false);
});
