import assert from 'node:assert/strict';
import test from 'node:test';

import { HOME_DATA_CACHE_KEY, isHomeData, isNewerHomeData, mergeHomeData } from '../lib/home-refresh.mjs';

const homeData = (generatedAt, scheduleFetchedAt, scheduleContests = []) => ({
  generatedAt, scheduleFetchedAt, scheduleContests, stats: {}, contests: [], fetchedContests: [], recentProblems: [], fetchedProblems: [],
});

test('首页比赛索引和赛程快照独立更新时都能识别较新数据', () => {
  const first = homeData('2026-12-15T00:00:00Z', '2026-12-16T01:00:00Z', ['old schedule']);
  const newerIndex = homeData('2026-12-16T03:00:00Z', '2026-12-16T01:00:00Z', ['current schedule']);
  const newerSchedule = homeData('2026-12-15T00:00:00Z', '2026-12-16T04:00:00Z', ['new schedule']);

  assert.equal(HOME_DATA_CACHE_KEY, 'ac-home-data-v1');
  assert.equal(isHomeData({ ...first, fetchedProblems: null }), false);
  assert.equal(isNewerHomeData(newerIndex, first), true);
  assert.equal(isNewerHomeData(newerSchedule, first), true);
  const afterSchedule = mergeHomeData(newerSchedule, first);
  assert.deepEqual(afterSchedule.scheduleContests, ['new schedule']);
  assert.deepEqual(afterSchedule.contests, first.contests);
  const merged = mergeHomeData(newerSchedule, newerIndex);
  assert.deepEqual(merged.scheduleContests, ['new schedule']);
  assert.equal(merged.generatedAt, newerIndex.generatedAt);
  assert.equal(isNewerHomeData(first, newerIndex), false);
});

test('较新的比赛索引不会覆盖缓存中较新的独立赛程', () => {
  const cached = homeData('2026-12-16T03:00:00Z', '2026-12-16T04:00:00Z', ['latest schedule']);
  cached.contests = [{ id: 'cached', platform: 'codeforces' }];
  const response = homeData('2026-12-16T05:00:00Z', '2026-12-16T01:00:00Z', ['old schedule']);
  response.contests = [{ id: 'latest', platform: 'codeforces' }];

  const merged = mergeHomeData(response, cached);
  assert.deepEqual(merged.contests, response.contests);
  assert.equal(merged.generatedAt, response.generatedAt);
  assert.deepEqual(merged.scheduleContests, cached.scheduleContests);
  assert.equal(merged.scheduleFetchedAt, cached.scheduleFetchedAt);
  assert.equal(isNewerHomeData(response, cached), true);
});

test('仅 Clist 日程变新时，首页比赛索引的生成时间保持不变', () => {
  const cached = homeData('2026-12-16T03:00:00Z', '2026-12-16T01:00:00Z');
  const response = homeData('2026-12-16T02:00:00Z', '2026-12-16T04:00:00Z', ['new schedule']);

  const merged = mergeHomeData(response, cached);
  assert.equal(merged.generatedAt, cached.generatedAt);
  assert.deepEqual(merged.scheduleContests, response.scheduleContests);
  assert.equal(merged.renderedAt, cached.renderedAt);
});
