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
