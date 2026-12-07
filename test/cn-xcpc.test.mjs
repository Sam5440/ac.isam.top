import test from 'node:test';
import assert from 'node:assert/strict';

import { classifyCnXcpc, isCnXcpcContest, isWithinYears, yearsAgo } from '../lib/cn-xcpc.mjs';

const tier = (title) => classifyCnXcpc({ title }).tier;

test('classifyCnXcpc: ICPC Asia 中国站判为 core', () => {
  const cases = [
    'The 2024 ICPC Asia Nanjing Regional Contest (The 3rd Universal Cup. Stage 11: Nanjing)',
    'The 2025 ICPC Asia Shenyang Regional Contest',
    '2024 ICPC Asia Chengdu Regional Contest',
    'The 2021 ICPC Asia Shanghai Regional Programming Contest',
    '2022 ICPC Asia Xian Regional Contest',
    'The 2023 ICPC Asia Hong Kong Regional Programming Contest',
    'The 2021 ICPC Asia Taipei Regional Programming Contest',
    '2019 ICPC Asia-East Continent Final',
    '2021 ICPC Asia East Continent Final',
    '2016-2017 ACM-ICPC CHINA-Final',
  ];
  for (const t of cases) assert.equal(tier(t), 'core', t);
});

test('classifyCnXcpc: CCPC 全系列判为 core', () => {
  const cases = [
    'CCPC 2016-2017, Finals',
    '2018 China Collegiate Programming Contest Final (CCPC-Final 2018)',
    'The 2021 CCPC Guilin Onsite (XXII Open Cup, Grand Prix of EDG)',
    '2022 China Collegiate Programming Contest (CCPC) Weihai Site',
    'The 2023 CCPC Online Contest',
    'The 2025 CCPC National Invitational Contest (Northeast)',
    '2024 National Invitational of CCPC (Zhengzhou), 2024 CCPC Henan Provincial Collegiate Programming Contest',
    'CCPC2026黑龙江省大学生程序设计竞赛',
    '2023年中国大学生程序设计竞赛女生专场',
    'The 2024 CCPC Shandong Invitational Contest and Provincial Collegiate Programming Contest',
  ];
  for (const t of cases) assert.equal(tier(t), 'core', t);
});

test('classifyCnXcpc: 非 CCPC 冠名的中国省赛/市赛判为 provincial', () => {
  const cases = [
    'The 2025 Sichuan Provincial Collegiate Programming Contest',
    'The 6th Liaoning Provincial Collegiate Programming Contest',
    'The 21st Hunan Provincial Collegiate Programming Contest',
    'The 2024 Jiangsu Collegiate Programming Contest',
    '2026 Beijing Collegiate Programming Contest',
  ];
  for (const t of cases) assert.equal(tier(t), 'provincial', t);
});

test('classifyCnXcpc: 校赛/新生赛判为 school（不属于 XCPC 正赛）', () => {
  const cases = [
    'The 20-th Beihang University Collegiate Programming Contest (BCPC 2025)',
    '2025 Hunan University Freshman Contest',
    '2026 SCUT Programming Contest（2026 华南理工大学程序设计校赛）',
    '2025广东工业大学新生赛(决赛)',
    'National Taiwan University Class Preliminary 2026',
    '2025 Sun Yat-sen University Collegiate Programming Contest, Final',
  ];
  for (const t of cases) assert.equal(tier(t), 'school', t);
});

test('classifyCnXcpc: 其它亚洲/欧美赛区一律排除', () => {
  const cases = [
    'ICPC Asia Dhaka Regional Onsite 2025 — Replay Contest',
    'The 2022 ICPC Asia Jakarta Regional Contest',
    'The 2022 ICPC Asia Tehran Regional Contest',
    '2025 ICPC Asia Bangkok Regional Contest',
    '2024 ICPC Asia Pacific Championship',
    '2025-2026 ICPC North America Championship (NAC 2026)',
    '2026-2027 ICPC German Collegiate Programming Contest (GCPC 2026)',
    '2026-2027 ICPC Nordic Collegiate Programming Contest (NCPC 2026)',
    '2024-2025 ICPC, NERC, Northern Eurasia Finals',
    'The 2017-2018 ACM-ICPC Nordic Collegiate Programming Contest (NCPC 2017)',
    '2016-2017 ACM-ICPC, Asia Tsukuba Regional Contest',
    'The 2024 Damascus University Collegiate Programming Contest (DCPC 2024)',
    'The 2025 Homs Collegiate programming contest',
    'Shorouk Academy 2024 Collegiate Programming Contest',
    'ICPC 2024 World Finals',
  ];
  for (const t of cases) {
    const r = classifyCnXcpc({ title: t });
    assert.equal(r.tier, null, `${t} → ${r.tier} (${r.reason})`);
  }
});

test('classifyCnXcpc: 非 XCPC 生态（Kotlin/Technocup/VK Cup）排除', () => {
  const cases = [
    'Kotlin Heroes: Practice 14',
    'Технокубок 2017 - Ознакомительный Раунд 3',
    'VK Cup 2015 - Finals',
    'Petrozavodsk Winter Camp 2020',
  ];
  for (const t of cases) assert.equal(tier(t), null, t);
});

test('classifyCnXcpc: 空标题与无信号标题返回 null', () => {
  assert.equal(classifyCnXcpc({ title: '' }).tier, null);
  assert.equal(classifyCnXcpc({}).tier, null);
  assert.equal(classifyCnXcpc({ title: 'Something Random Contest' }).tier, null);
});

test('isCnXcpcContest: 只把 core/provincial 视为 XCPC 正赛', () => {
  assert.equal(isCnXcpcContest({ title: '2024 ICPC Asia Nanjing Regional Contest' }).cn, true);
  assert.equal(isCnXcpcContest({ title: 'The 2025 Sichuan Provincial Collegiate Programming Contest' }).cn, true);
  assert.equal(isCnXcpcContest({ title: '2025 Hunan University Freshman Contest' }).cn, false);
  assert.equal(isCnXcpcContest({ title: 'ICPC Asia Dhaka Regional' }).cn, false);
});

test('isWithinYears: 边界与非法输入', () => {
  const since = new Date('2016-12-07T00:00:00Z');
  assert.equal(isWithinYears('2016-12-07T00:00:00.000Z', since), true);
  assert.equal(isWithinYears('2016-12-06T23:59:59.000Z', since), false);
  assert.equal(isWithinYears('2026-01-01T00:00:00.000Z', since), true);
  assert.equal(isWithinYears(null, since), false);
  assert.equal(isWithinYears('not-a-date', since), false);
});

test('yearsAgo: 按 UTC 整年回退', () => {
  const now = new Date('2026-12-07T10:00:00Z');
  assert.equal(yearsAgo(10, now).toISOString(), '2016-12-07T10:00:00.000Z');
  assert.equal(yearsAgo(1, now).toISOString(), '2025-12-07T10:00:00.000Z');
});

test('classifyCnXcpc: 逗号打断的 ACM-ICPC, Asia 写法仍判 core（旧实现漏判 14 场）', () => {
  const core = [
    '2018-2019 ACM-ICPC, Asia Nanjing Regional Contest',
    '2018-2019 ACM-ICPC, Asia Shenyang Regional Contest',
    '2018-2019 ACM-ICPC, Asia Xuzhou Regional Contest',
    '2018-2019 ACM-ICPC, Asia Jiaozuo Regional Contest',
    '2018-2019 ACM-ICPC, Asia East Continent Finals',
    '2020-2021 ACM-ICPC, Asia Nanjing Regional Contest (XXI Open Cup, Grand Prix of Nanjing)',
  ];
  for (const t of core) assert.equal(classifyCnXcpc({ title: t }).tier, 'core', t);
});

test('classifyCnXcpc: 只写城市/Site 的中国正赛判 core', () => {
  const core = [
    '2020 ICPC Shanghai Site',
    '2022 International Collegiate Programming Contest, Jinan Site',
    '2024 ICPC National Invitational Collegiate Programming Contest, Wuhan Site',
    '2025 ICPC Wuhan Invitational Contest (The 3rd Universal Cup. Stage 37: Wuhan)',
    'The 2024 ICPC Kunming Invitational Contest',
    '2018-2019 ACM-ICPC, China Multi-Provincial Collegiate Programming Contest',
    'The 17th Chinese Northeast Collegiate Programming Contest',
  ];
  for (const t of core) assert.equal(classifyCnXcpc({ title: t }).tier, 'core', t);
});

test('classifyCnXcpc: 城市名规则不得误收外国站点', () => {
  const drop = [
    'ICPC Asia Dhaka Regional Contest 2020',
    '2021-2022 ICPC German Collegiate Programming Contest (GCPC 2021)',
    '2024-2025 ICPC Southwestern European Regional Contest (SWERC 2024)',
    'The 2023 ICPC Asia Tehran Regional Contest',
    '2025-2026 ICPC Latin American Regional Programming Contest',
    '2026-2027 ICPC Nordic Collegiate Programming Contest (NCPC 2026)',
  ];
  for (const t of drop) assert.equal(classifyCnXcpc({ title: t }).tier, null, t);
});

test('classifyCnXcpc: 中文赛事名（省/市/高校）分级', () => {
  // 省赛/市赛 → provincial
  assert.equal(classifyCnXcpc({ title: '2025年北京市大学生程序设计竞赛暨“小米杯”全国邀请赛' }).tier, 'provincial');
  assert.equal(classifyCnXcpc({ title: '第十三届重庆市大学生程序设计竞赛' }).tier, 'provincial');
  // 高校自办 → school（大学/学院关键词优先于城市名）
  assert.equal(classifyCnXcpc({ title: '“壹零杯”第三届西华师范大学程序设计竞赛' }).tier, 'school');
  assert.equal(classifyCnXcpc({ title: '2026 华南师范大学程序设计竞赛 (SCNUCPC 2026)' }).tier, 'school');
  assert.equal(classifyCnXcpc({ title: '哈尔滨工程大学程序设计竞赛 2023' }).tier, 'school');
});

test('classifyCnXcpc: 权威 country 字段优先于标题（CF API）', () => {
  // 旧实现只要标题有 "ICPC Asia" 就判 core，这 5 场被误收。
  const foreignByCountry = [
    ['2018-2019 ACM-ICPC, Asia Nakhon Pathom Regional Contest', null], // 无 country，靠 FOREIGN 黑名单
    ['2013-2014 ACM-ICPC, Asia Aizu Regional Contest', 'Japan'],
    ['2011-2012 ACM-ICPC, Asia Fukuoka Regional Contest', 'Japan'],
    ['2017-2018 ACM-ICPC, Asia Daejeon Regional Contest', null], // 无 country，靠 FOREIGN 黑名单
    ['2012 ACM-ICPC Asia Hatyai Regional Programming Contest', null], // 无 country，靠 FOREIGN 黑名单
    ['The 2024 ICPC Asia Yokohama Regional Contest', 'Japan'],
    ['ICPC Asia Bangkok Regional Contest 2025', 'Thailand'],
    ['The 2026 ICPC Asia Japan Online First-Round Contest', null],
  ];
  for (const [title, country] of foreignByCountry) {
    const r = classifyCnXcpc({ title, country });
    assert.equal(r.tier, null, `${title} → ${r.tier} (${r.reason})`);
  }

  // 中国/港澳台 country 确认后，标题里没有地点也要判 core。
  const cnByCountry = [
    ['The 2026 ICPC Asia EC Regionals Online Contest (II)', 'China'],
    ['The 2025 ICPC Asia EC Regionals Online Contest (II)', null], // 无 country，靠 ec 关键词
    ['The 2024 ICPC Asia EC Regionals Online Contest (II)', null],
    ['The 2023 ICPC Asia EC Regionals Online Contest (I)', null],
    ['The 2023 ICPC Asia Taoyuan Regional Programming Contest', 'Taiwan'],
    ['The 2020 ICPC Asia Yinchuan Regional Programming Contest', 'China'],
    ['The 2019 ICPC Asia Yinchuan Regional Contest', 'China'],
    ['2019-2020 ICPC Asia Hong Kong Regional Contest', 'Hong Kong'],
    ['The 2020 ICPC Asia Macau Regional Contest', 'Macao'],
  ];
  for (const [title, country] of cnByCountry) {
    const r = classifyCnXcpc({ title, country });
    assert.ok(r.tier === 'core' || r.tier === 'provincial', `${title} → ${r.tier} (${r.reason})`);
  }

  // 中国 country + 省赛标题 → provincial（country 确认地区，档位仍按标题）。
  assert.equal(
    classifyCnXcpc({ title: 'The 2024 Shanghai Collegiate Programming Contest', country: 'China' }).tier,
    'provincial',
  );
  // 外国 country 直接排除，即使标题像中国赛事。
  assert.equal(classifyCnXcpc({ title: '2024 ICPC Asia Nanjing Regional Contest', country: 'Japan' }).tier, null);
});

test('classifyCnXcpc: 「ICPC Asia + 外国站点」不得判 core（2026-12-07 实测 5 场误收）', () => {
  const drop = [
    '2018-2019 ACM-ICPC, Asia Nakhon Pathom Regional Contest',
    '2013-2014 ACM-ICPC, Asia Aizu Regional Contest',
    '2011-2012 ACM-ICPC, Asia Fukuoka Regional Contest',
    '2017-2018 ACM-ICPC, Asia Daejeon Regional Contest',
    '2012 ACM-ICPC Asia Hatyai Regional Programming Contest',
  ];
  for (const t of drop) {
    const r = classifyCnXcpc({ title: t });
    assert.equal(r.tier, null, `${t} → ${r.tier} (${r.reason})`);
  }
});

test('classifyCnXcpc: 权威 country 字段优先于标题猜测', () => {
  // country 明确非中国 → 即使标题写着 "ICPC Asia" 也排除
  assert.equal(classifyCnXcpc({ title: 'The 2024 ICPC Asia Yokohama Regional Contest', country: 'Japan' }).tier, null);
  assert.equal(classifyCnXcpc({ title: 'ICPC Asia Bangkok Regional Contest 2025', country: 'Thailand' }).tier, null);
  // country 明确中国/港澳台 → 进入档位判定
  assert.equal(classifyCnXcpc({ title: 'The 2026 ICPC Asia EC Regionals Online Contest (II)', country: 'China' }).tier, 'core');
  assert.equal(classifyCnXcpc({ title: 'The 2023 ICPC Asia Taoyuan Regional Programming Contest', country: 'Taiwan' }).tier, 'core');
  assert.equal(classifyCnXcpc({ title: 'The 2020 ICPC Asia Macau Regional Contest', country: 'Macao' }).tier, 'core');
  assert.equal(classifyCnXcpc({ title: '2019-2020 ICPC Asia Hong Kong Regional Contest', country: 'Hong Kong' }).tier, 'core');
  // country 中国 + 省赛标题 → provincial（country 只解决归属，不改档位）
  assert.equal(classifyCnXcpc({ title: 'The 2024 Shanghai Collegiate Programming Contest', country: 'China' }).tier, 'provincial');
  // country 中国 + 高校校赛 → 仍是 school
  assert.equal(classifyCnXcpc({ title: '2026 Beijing Collegiate Programming Contest', country: 'China' }).tier, 'provincial');
  assert.equal(classifyCnXcpc({ title: 'The 20-th Beihang University Collegiate Programming Contest (BCPC 2025)', country: 'China' }).tier, 'school');
});

test('classifyCnXcpc: 银川/桃园等中国城市不得漏判', () => {
  assert.equal(classifyCnXcpc({ title: 'The 2020 ICPC Asia Yinchuan Regional Programming Contest', country: 'China' }).tier, 'core');
  assert.equal(classifyCnXcpc({ title: 'The 2023 ICPC Asia Taoyuan Regional Programming Contest', country: 'Taiwan' }).tier, 'core');
  // 无 country 时靠城市名兜底
  assert.equal(classifyCnXcpc({ title: 'The 2019 ICPC Asia Yinchuan Regional Contest' }).tier, 'core');
  assert.equal(classifyCnXcpc({ title: 'The 2023 ICPC Asia Taoyuan Regional Contest' }).tier, 'core');
});

test('classifyCnXcpc: country 缺失时仍靠标题排除外国赛区', () => {
  assert.equal(classifyCnXcpc({ title: '2018-2019 ACM-ICPC, Asia Nakhon Pathom Regional Contest', country: null }).tier, null);
  assert.equal(classifyCnXcpc({ title: 'The 2025 ICPC Asia EC Regionals Online Contest (II)', country: null }).tier, 'core');
});
