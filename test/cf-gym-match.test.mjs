import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildGymMatcher, isMatchedGym, matchGymJobs, parseSince, sortGymJobs } from '../lib/cf-gym-match.mjs';

const gym = (id, title, startTime = null) => ({ id, title, startTime });

test('buildGymMatcher: 标题正则不区分大小写，命中 ICPC/CCPC 与连字符写法', () => {
  const m = buildGymMatcher({ titlePattern: 'icpc|ccpc' });
  assert.equal(isMatchedGym(gym(1, 'The 2026 ICPC Asia Chengdu Regional Contest'), m), true);
  assert.equal(isMatchedGym(gym(2, 'The 2026 CCPC Online Contest'), m), true);
  assert.equal(isMatchedGym(gym(3, '2025-2026 ICPC North America Championship'), m), true);
  assert.equal(isMatchedGym(gym(4, 'ICPC-2024 区域赛'), m), true);
  assert.equal(isMatchedGym(gym(5, 'Codeforces Round 900 (Div. 1)'), m), false);
  assert.equal(isMatchedGym(gym(6, null), m), false);
});

test('buildGymMatcher: 非法正则抛可读错误', () => {
  assert.throws(() => buildGymMatcher({ titlePattern: 'icpc(' }), /非法的标题正则/);
  assert.throws(() => buildGymMatcher({ titlePattern: '[icpc' }), /非法的标题正则/);
  assert.throws(() => buildGymMatcher({ excludePattern: 'ccpc(' }), /非法的排除正则/);
});

test('buildGymMatcher: exclude 排除命中标题的场次（其余全部保留）', () => {
  const m = buildGymMatcher({ excludePattern: 'icpc|ccpc' });
  assert.equal(isMatchedGym(gym(1, 'The 2026 ICPC Asia Chengdu Regional Contest'), m), false);
  assert.equal(isMatchedGym(gym(2, 'The 2026 CCPC Online Contest'), m), false);
  assert.equal(isMatchedGym(gym(3, 'Codeforces Round 900 (Div. 1)'), m), true);
  assert.equal(isMatchedGym(gym(4, null), m), true);
  // exclude 可与 since 组合：非 ICPC 但时间过老的同样排除
  const m2 = buildGymMatcher({ excludePattern: 'icpc|ccpc', since: '2020-01-01' });
  assert.equal(isMatchedGym(gym(5, 'Summer Contest', '2019-01-01T00:00:00.000Z'), m2), false);
  assert.equal(isMatchedGym(gym(6, 'Summer Contest', '2021-01-01T00:00:00.000Z'), m2), true);
});

test('buildGymMatcher: include + exclude 组合（先命中 include，再排除 exclude）', () => {
  const m = buildGymMatcher({ titlePattern: 'icpc|ccpc', excludePattern: 'online' });
  assert.equal(isMatchedGym(gym(1, 'The 2026 ICPC Asia Chengdu Regional Contest'), m), true);
  assert.equal(isMatchedGym(gym(2, 'The 2026 CCPC Online Contest'), m), false);
  assert.equal(isMatchedGym(gym(3, 'Codeforces Round 900'), m), false);
});

test('parseSince: 支持 YYYY-MM-DD 与 ISO，且不受本机时区影响', () => {
  assert.equal(parseSince('2006-01-01'), Date.UTC(2006, 0, 1));
  assert.equal(parseSince('2024-03-05T06:07:08Z'), Date.UTC(2024, 2, 5, 6, 7, 8));
  // 无时区时间按 UTC 解释
  assert.equal(parseSince('2024-03-05T06:07:08'), Date.UTC(2024, 2, 5, 6, 7, 8));
  assert.equal(parseSince('2024-03-05T10:00:00+02:00'), Date.UTC(2024, 2, 5, 8, 0, 0));
});

test('parseSince: 非法输入抛错（格式错、日期不存在、非字符串）', () => {
  assert.throws(() => parseSince('2006/01/01'), /非法的 since 日期/);
  assert.throws(() => parseSince('2026-02-31'), /日期不存在/);
  assert.throws(() => parseSince(''), /非法的 since 日期/);
  assert.throws(() => parseSince(2006), /非法的 since 日期/);
  assert.throws(() => buildGymMatcher({ since: 'abcdef' }), /非法的 since 日期/);
});

test('isMatchedGym: null startTime（隐藏 gym）保留', () => {
  const m = buildGymMatcher({ titlePattern: 'icpc', since: '2020-01-01' });
  assert.equal(isMatchedGym(gym(1, 'ICPC Hidden Gym', null), m), true);
  assert.equal(isMatchedGym(gym(2, 'ICPC Old Gym', '2018-01-01T00:00:00.000Z'), m), false);
});

test('isMatchedGym: since 边界——恰好等于 since 保留，早 1 毫秒排除', () => {
  const boundary = '2020-01-01T00:00:00.000Z';
  const m = buildGymMatcher({ titlePattern: 'icpc', since: '2020-01-01' });
  assert.equal(isMatchedGym(gym(1, 'ICPC Edge', boundary), m), true);
  assert.equal(isMatchedGym(gym(2, 'ICPC Before', '2019-12-31T23:59:59.999Z'), m), false);
});

test('isMatchedGym: 无关标题即使时间符合也排除', () => {
  const m = buildGymMatcher({ titlePattern: 'ccpc', since: '2006-01-01' });
  assert.equal(isMatchedGym(gym(1, 'Summer Training Contest 2024', '2024-06-01T00:00:00.000Z'), m), false);
});

test('isMatchedGym: 空 matcher 全部放行', () => {
  assert.equal(isMatchedGym(gym(1, 'Anything'), buildGymMatcher({})), true);
  assert.equal(isMatchedGym(gym(1, 'Anything'), null), true);
});

test('sortGymJobs: 开始时间降序，null 排最后，同时间按 id 降序', () => {
  const list = [
    gym(100, 'ICPC A', '2020-01-01T00:00:00.000Z'),
    gym(300, 'ICPC C', null),
    gym(200, 'ICPC B', '2022-01-01T00:00:00.000Z'),
    gym(400, 'ICPC D', null),
    gym(150, 'ICPC E', '2022-01-01T00:00:00.000Z'),
  ];
  const sorted = sortGymJobs(list).map((g) => g.id);
  assert.deepEqual(sorted, [200, 150, 100, 400, 300]);
  // 不修改入参
  assert.deepEqual(list.map((g) => g.id), [100, 300, 200, 400, 150]);
});

test('sortGymJobs: 无开始时间时按 id 数值降序稳定兜底', () => {
  const sorted = sortGymJobs([gym(100001, 'ICPC X'), gym(100099, 'ICPC Y'), gym(100050, 'ICPC Z')]);
  assert.deepEqual(sorted.map((g) => g.id), [100099, 100050, 100001]);
});

test('matchGymJobs: 过滤 + 排序组合，隐藏 gym 保留且排在后面', () => {
  const list = [
    gym(1, 'ICPC 2022', '2022-05-01T00:00:00.000Z'),
    gym(2, 'Codeforces Round', '2022-06-01T00:00:00.000Z'),
    gym(3, 'ICPC Hidden', null),
    gym(4, 'CCPC 2019', '2019-05-01T00:00:00.000Z'),
  ];
  const m = buildGymMatcher({ titlePattern: 'icpc|ccpc', since: '2020-01-01' });
  assert.deepEqual(matchGymJobs(list, m).map((g) => g.id), [1, 3]);
  assert.deepEqual(matchGymJobs(list, null).map((g) => g.id), [2, 1, 4, 3]);
});

test('buildGymMatcher: cnXcpc 归一（true → xcpc，非法档位抛错）', () => {
  assert.equal(buildGymMatcher({ cnXcpc: true }).cnXcpcTier, 'xcpc');
  assert.equal(buildGymMatcher({ cnXcpc: 'core' }).cnXcpcTier, 'core');
  assert.equal(buildGymMatcher({ cnXcpc: 'all' }).cnXcpcTier, 'all');
  assert.equal(buildGymMatcher({}).cnXcpcTier, null);
  assert.throws(() => buildGymMatcher({ cnXcpc: 'bogus' }), /非法的 --cn-xcpc 档位/);
});

test('isMatchedGym: cnXcpc 只收中国 XCPC，排除其它亚洲/欧洲赛区', () => {
  const m = buildGymMatcher({ cnXcpc: true });
  const keep = [
    'The 2024 ICPC Asia Nanjing Regional Contest',
    '2022 China Collegiate Programming Contest (CCPC) Guilin Site',
    'The 2025 Sichuan Provincial Collegiate Programming Contest',
  ];
  const drop = [
    'ICPC Asia Dhaka Regional Onsite 2025 — Replay Contest',
    '2024-2025 ICPC, NERC, Northern Eurasia Finals',
    '2026-2027 ICPC Nordic Collegiate Programming Contest (NCPC 2026)',
    '2026-2027 ICPC German Collegiate Programming Contest (GCPC 2026)',
    'Kotlin Heroes: Practice 14',
  ];
  for (const t of keep) assert.equal(isMatchedGym(gym(1, t), m), true, t);
  for (const t of drop) assert.equal(isMatchedGym(gym(1, t), m), false, t);
});

test('isMatchedGym: cnXcpc 档位可切换（core 不含省赛，school 只收校赛）', () => {
  const core = buildGymMatcher({ cnXcpc: 'core' });
  assert.equal(isMatchedGym(gym(1, 'The 2024 ICPC Asia Nanjing Regional Contest'), core), true);
  assert.equal(isMatchedGym(gym(2, 'The 2025 Sichuan Provincial Collegiate Programming Contest'), core), false);

  const school = buildGymMatcher({ cnXcpc: 'school' });
  assert.equal(isMatchedGym(gym(1, 'The 2024 ICPC Asia Nanjing Regional Contest'), school), false);
  assert.equal(isMatchedGym(gym(2, 'The 20-th Beihang University Collegiate Programming Contest'), school), true);
});

test('isMatchedGym: cnXcpc 与 title-match / since 组合（三者都要满足）', () => {
  const m = buildGymMatcher({ cnXcpc: true, titlePattern: 'ccpc', since: '2020-01-01' });
  assert.equal(isMatchedGym(gym(1, '2022 China Collegiate Programming Contest (CCPC) Guilin Site', '2022-10-30T00:00:00.000Z'), m), true);
  // 命中 cnXcpc 但不含 ccpc
  assert.equal(isMatchedGym(gym(2, 'The 2024 ICPC Asia Nanjing Regional Contest', '2024-11-01T00:00:00.000Z'), m), false);
  // 命中 cnXcpc + ccpc 但早于 since
  assert.equal(isMatchedGym(gym(3, 'CCPC 2016-2017, Finals', '2017-01-07T00:00:00.000Z'), m), false);
  // 非中国赛区即使含 ccpc 也排除
  assert.equal(isMatchedGym(gym(4, 'CCPC-like Dhaka Contest', '2024-01-01T00:00:00.000Z'), m), false);
});

test('buildGymMatcher: cnXcpc 归一化（true → xcpc，非法档位抛错）', () => {
  assert.equal(buildGymMatcher({ cnXcpc: true }).cnXcpcTier, 'xcpc');
  assert.equal(buildGymMatcher({ cnXcpc: 'core' }).cnXcpcTier, 'core');
  assert.equal(buildGymMatcher({ cnXcpc: 'all' }).cnXcpcTier, 'all');
  assert.equal(buildGymMatcher({}).cnXcpcTier, null);
  assert.equal(buildGymMatcher({ cnXcpc: false }).cnXcpcTier, null);
  assert.throws(() => buildGymMatcher({ cnXcpc: 'asia' }), /非法的 --cn-xcpc 档位/);
});

test('isMatchedGym: cnXcpc 只收中国 XCPC 正赛（校赛与外国赛区都排除）', () => {
  const m = buildGymMatcher({ cnXcpc: true });
  assert.equal(isMatchedGym(gym(1, 'The 2024 ICPC Asia Nanjing Regional Contest'), m), true);
  assert.equal(isMatchedGym(gym(2, '2022 China Collegiate Programming Contest (CCPC) Guilin Site'), m), true);
  assert.equal(isMatchedGym(gym(3, 'The 2025 Sichuan Provincial Collegiate Programming Contest'), m), true);
  // 校赛不算 XCPC
  assert.equal(isMatchedGym(gym(4, 'The 20-th Beihang University Collegiate Programming Contest'), m), false);
  // 外国赛区
  assert.equal(isMatchedGym(gym(5, 'ICPC Asia Dhaka Regional Onsite 2025'), m), false);
  assert.equal(isMatchedGym(gym(6, '2026-2027 ICPC Nordic Collegiate Programming Contest (NCPC 2026)'), m), false);
});

test('isMatchedGym: cnXcpc=school 只收校赛', () => {
  const m = buildGymMatcher({ cnXcpc: 'school' });
  assert.equal(isMatchedGym(gym(1, '2025 Hunan University Freshman Contest'), m), true);
  assert.equal(isMatchedGym(gym(2, 'The 2024 ICPC Asia Nanjing Regional Contest'), m), false);
});

test('isMatchedGym: cnXcpc 与 since 组合', () => {
  const m = buildGymMatcher({ cnXcpc: true, since: '2020-01-01' });
  assert.equal(isMatchedGym(gym(1, 'The 2024 ICPC Asia Nanjing Regional Contest', '2024-12-01T00:00:00.000Z'), m), true);
  assert.equal(isMatchedGym(gym(2, '2017-2018 ACM-ICPC Asia East Continent League Final', '2017-12-17T00:00:00.000Z'), m), false);
});
