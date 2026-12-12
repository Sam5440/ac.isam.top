import assert from 'node:assert/strict';
import test from 'node:test';

import { normalizeProblemQuery, problemQueryString, PROBLEM_PAGE_SIZE, queryProblems } from '../lib/problem-query.mjs';

test('默认查询与空白词共用首屏，组合条件编码后可还原', () => {
  assert.equal(problemQueryString(), '');
  assert.equal(problemQueryString({ q: '  ', page: 0.5, platform: 'unknown', band: 'all' }), '');
  const input = { platform: 'atcoder', band: 'unrated', q: '树 | A+B & 1', page: 2 };
  const encoded = problemQueryString(input);
  assert.deepEqual(normalizeProblemQuery(new URLSearchParams(encoded)), input);
  assert.equal(problemQueryString({ ...input, q: ` ${input.q} ` }), encoded);
});

test('题库分页：不足 1 页、非有限值和超出末页的请求都回到合法页', () => {
  const problems = Array.from({ length: PROBLEM_PAGE_SIZE + 1 }, (_, index) => ({
    id: `abc${index}_a`, platform: 'atcoder', contestId: index, index: 'A',
  }));
  for (const page of ['0.5', '-1', '0', 'NaN', 'Infinity']) {
    const result = queryProblems(problems, new URLSearchParams({ page }));
    assert.equal(result.page, 1);
    assert.equal(result.items.length, PROBLEM_PAGE_SIZE);
  }
  assert.equal(normalizeProblemQuery({ page: 2.9 }).page, 2);
  const last = queryProblems(problems, { page: 100 });
  assert.equal(last.page, 2);
  assert.deepEqual(last.items.map(({ id }) => id), ['abc0_a']);
  const empty = queryProblems(problems, { q: 'no-match', page: 2 });
  assert.deepEqual([empty.page, empty.pages, empty.total, empty.items], [1, 1, 0, []]);
});

test('题库按平台、比赛号数字逆序、题号数字正序排列，同键保持原序且不改变输入', () => {
  const problems = Object.freeze([
    { platform: 'luogu', id: 'P1000', contestId: null, index: '1' },
    { platform: 'codeforces', id: '2A', contestId: 2, index: 'A' },
    { platform: 'codeforces', id: '10B10', contestId: '10', index: 'B10' },
    { platform: 'atcoder', id: 'abc1_a', contestId: 'abc1', index: 'A' },
    { platform: 'codeforces', id: '10B2', contestId: 10, index: 'B2' },
    { platform: 'codeforces', id: '10B2again', contestId: 10, index: 'B2' },
  ]);
  assert.deepEqual(queryProblems(problems).items.map(({ id }) => id),
    ['abc1_a', '10B2', '10B2again', '10B10', '2A', 'P1000']);
  assert.equal(queryProblems(problems, { platform: 'luogu', q: ' p1000 ' }).total, 1);
  assert.equal(normalizeProblemQuery({ platform: 'private' }).platform, 'all');
});
