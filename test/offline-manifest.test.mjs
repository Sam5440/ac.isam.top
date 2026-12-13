import assert from 'node:assert/strict';
import test from 'node:test';

import { contestProblemLinks, indexContestProblems } from '../lib/offline-manifest.mjs';

test('离线清单按比赛题目与数字序号生成稳定题面链接', () => {
  const byProblem = indexContestProblems([
    { id: 'abc1_a10', platform: 'atcoder', contestId: 'abc1', index: 'A10' },
    { id: 'abc1_a2', platform: 'atcoder', contestId: 'abc1', index: 'A2' },
    { id: 'other_a', platform: 'atcoder', contestId: 'other', index: 'A' },
  ]);
  assert.deepEqual(contestProblemLinks({ platform: 'atcoder', problems: ['ABC1_A10', 'abc1_a2', 'missing'] }, byProblem), [
    { platform: 'atcoder', id: 'abc1_a2', page: '/problems/atcoder/abc1_a2' },
    { platform: 'atcoder', id: 'abc1_a10', page: '/problems/atcoder/abc1_a10' },
  ]);
});
