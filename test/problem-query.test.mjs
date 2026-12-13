import assert from 'node:assert/strict';
import test from 'node:test';

import { matchesProblemBand, normalizeProblemQuery, problemQueryString, PROBLEM_PAGE_SIZE, queryProblems } from '../lib/problem-query.mjs';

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

test('预解析难度区间保留四舍五入、负分、未评级与自定义区间语义', () => {
  assert.equal(matchesProblemBand(-5, '0-1199'), true);
  assert.equal(matchesProblemBand(1199.49, '0-1199'), true);
  assert.equal(matchesProblemBand(1199.5, '1200-1599'), true);
  assert.equal(matchesProblemBand(null, '1200-1599'), false);
  assert.equal(matchesProblemBand(undefined, 'unrated'), true);
  assert.equal(matchesProblemBand(0, 'unrated'), false);
  assert.equal(matchesProblemBand(null, 'all'), true);
  assert.equal(matchesProblemBand('1234', '1230-1240'), true);
  assert.equal(matchesProblemBand(10000, '2400-9999'), false);
});

test('题库缓存按规范化条件复用空结果，最近使用的八组筛选跨页保留', () => {
  let scans = 0;
  const problems = [{
    id: '1A', platform: 'codeforces', contestId: 1, index: 'A',
    get title() { scans += 1; return 'Example'; },
  }];
  const search = (keyword, page = 1) => queryProblems(problems, { q: keyword, page });
  for (let index = 0; index < 8; index += 1) search(`missing-${index}`);
  assert.equal(scans, 8);
  assert.equal(search(' MISSING-0 ', 2).total, 0);
  assert.equal(scans, 8);
  search('missing-8');
  search('missing-0');
  assert.equal(scans, 9);
  search('missing-1');
  assert.equal(scans, 10);
});

test('题库快照切换重建筛选，改写返回数据不会影响原题、缓存或其他页面', () => {
  const problems = Object.freeze(Array.from({ length: PROBLEM_PAGE_SIZE + 1 }, (_, index) => Object.freeze({
    id: `${index}A`, platform: 'codeforces', contestId: index, index: 'A',
    title: 'Tree', titleZh: `树 ${index}`, difficulty: 1599.5, statementZhMd: '译文',
  })));
  const filter = { platform: 'codeforces', band: '1600-2099', q: 'tree' };
  const first = queryProblems(problems, filter);
  first.items[0].title = 'changed';
  first.items.pop();
  const repeated = queryProblems(problems, filter);
  assert.equal(repeated.items.length, PROBLEM_PAGE_SIZE);
  assert.equal(repeated.items[0].title, 'Tree');
  assert.equal(repeated.items[0].translated, true);
  assert.equal(queryProblems(problems, { ...filter, page: 2 }).items[0].id, '0A');
  assert.equal(queryProblems(problems, { ...filter, band: '1200-1599' }).total, 0);
  assert.equal(queryProblems(problems, { ...filter, platform: 'atcoder' }).total, 0);
  assert.equal(queryProblems([{ ...problems[0], title: 'Graph' }], filter).total, 0);
  assert.equal(queryProblems(problems, filter).total, problems.length);
});
