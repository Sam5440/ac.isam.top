import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeIdeCiRuns } from '../lib/ide-ci-summary.mjs';

test('IDE 日志缺失、空记录和缺少可选明细时都能渲染空态', () => {
  for (const input of [null, undefined, {}, [], [null, 'broken']]) {
    assert.deepEqual(summarizeIdeCiRuns(input), { count: 0, latest: null, history: [] });
  }
  const summary = summarizeIdeCiRuns([{ fetched: null, errors: {} }]);
  assert.equal(summary.count, 1);
  assert.deepEqual(summary.history, []);
  assert.deepEqual(summary.latest.fetched, []);
  assert.deepEqual(summary.latest.errors, []);
  assert.deepEqual(summary.latest.stats, { new: 0, updated: 0, translated: 0, failed: 0 });
});

test('IDE 最新日志保留可展开的全部抓取明细和各摘要总数', () => {
  const items = Array.from({ length: 25 }, (unused, index) => ({
    problemId: `p${index}`, platform: 'atcoder', title: '题目', status: 'translated',
    attempts: index, reason: '暂缺', scope: '抓取', message: '错误', unused: '不下发',
  }));
  const run = {
    startedAt: '2026-12-01', durationMs: 500, trigger: 'schedule', stats: { pendingCount: 0 },
    fetched: items, incomplete: items, nextPlan: items, errors: items, aiCalls: ['不下发'],
  };
  const { latest } = summarizeIdeCiRuns([run]);
  assert.equal(latest.trigger, 'schedule');
  assert.equal(latest.stats.pendingCount, 0);
  assert.equal(latest.fetched.length, 25);
  assert.deepEqual(latest.fetched[24], { problemId: 'p24', platform: 'atcoder', title: '题目', status: 'translated' });
  assert.deepEqual([latest.incomplete.length, latest.incompleteCount], [6, 25]);
  assert.deepEqual([latest.nextPlan.length, latest.nextPlanCount], [12, 25]);
  assert.equal(latest.errors.length, 6);
  assert.deepEqual(latest.incomplete.at(-1), { problemId: 'p5', reason: '暂缺' });
  assert.deepEqual(latest.nextPlan.at(-1), { platform: 'atcoder', problemId: 'p11', attempts: 11 });
  assert.deepEqual(latest.errors[0], { scope: '抓取', message: '错误' });
  assert.doesNotMatch(JSON.stringify(latest), /不下发/);
});

test('IDE 角标计入完整历史，仅下发最近五轮历史统计，不改原日志', () => {
  const runs = Array.from({ length: 30 }, (unused, index) => ({
    startedAt: `run-${index}`, durationMs: 1000 + index,
    stats: { new: index, updated: 2, translated: 3, failed: 4, pendingCount: index },
    nextPlan: [{ problemId: `private-${index}` }], fetched: [{ title: '题目' }],
  }));
  const original = structuredClone(runs);
  const summary = summarizeIdeCiRuns(runs);
  assert.deepEqual(runs, original);
  assert.equal(summary.count, 30);
  assert.deepEqual(summary.history.map((run) => run.startedAt), ['run-1', 'run-2', 'run-3', 'run-4', 'run-5']);
  assert.deepEqual(summary.history[0], {
    startedAt: 'run-1', durationMs: 1001, stats: { new: 1, updated: 2, translated: 3, failed: 4 },
  });
  assert.doesNotMatch(JSON.stringify(summary.history), /nextPlan|fetched|pendingCount/);
});
