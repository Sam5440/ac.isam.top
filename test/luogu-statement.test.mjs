import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  absolutizeLuoguMarkdown,
  buildLuoguStatement,
  buildLuoguTagMap,
  classifyLuoguStatus,
  detectLuoguLanguage,
  luoguTagNames,
  normalizeLuoguContest,
  normalizeLuoguProblem,
  parseLentilleContext,
  parseLuoguContestList,
  parseLuoguLimits,
  parseLuoguSamples,
} from '../scripts/lib/luogu.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const readFixture = (name) => fs.readFileSync(path.join(HERE, 'fixtures', name), 'utf8');

/** P3398 的算法标签（真实 /_lfe/tags 截取：2=算法，其余为来源/年份/赛事）。 */
const TAG_MAP = buildLuoguTagMap({
  tags: [
    { id: 33, name: '2016', type: 1 },
    { id: 43, name: '倍增', type: 2 },
    { id: 81, name: '洛谷原创', type: 6 },
    { id: 211, name: '最近公共祖先 LCA', type: 2 },
    { id: 228, name: '树链剖分', type: 2 },
    { id: 337, name: '洛谷月赛', type: 6 },
  ],
});

test('parseLentilleContext：从真实题面 HTML 取出 lentille-context', () => {
  const ctx = parseLentilleContext(readFixture('luogu-problem-p3398.html'));
  assert.ok(ctx);
  assert.equal(ctx.data.problem.pid, 'P3398');
  assert.equal(ctx.data.problem.name, '仓鼠找 sugar');
  assert.ok(Array.isArray(ctx.data.problem.samples));
});

test('parseLentilleContext：无 script 时返回 null', () => {
  assert.equal(parseLentilleContext('<html><body>nothing</body></html>'), null);
  assert.equal(parseLentilleContext(''), null);
  assert.equal(parseLentilleContext(undefined), null);
});

test('classifyLuoguStatus：401/403/404 视为不可见（跳过，不重试）；5xx 才重试', () => {
  assert.equal(classifyLuoguStatus(200), 'ok');
  assert.equal(classifyLuoguStatus(404), 'unavailable');
  assert.equal(classifyLuoguStatus(401), 'unavailable');
  assert.equal(classifyLuoguStatus(403), 'unavailable');
  assert.equal(classifyLuoguStatus(500), 'retry');
  assert.equal(classifyLuoguStatus(429), 'retry');
});

test('normalizeLuoguProblem：中文题 → 译文取原文（官方原文 / language=zh）', () => {
  const ctx = parseLentilleContext(readFixture('luogu-problem-p3398.html'));
  const rec = normalizeLuoguProblem(ctx, { tagMap: TAG_MAP });
  assert.ok(rec);
  assert.equal(rec.id, 'P3398');
  assert.equal(rec.platform, 'luogu');
  assert.equal(rec.language, 'zh');
  assert.equal(rec.titleZh, rec.title, '中文题 titleZh 应为标题本身');
  assert.equal(rec.statementZhMd, rec.statementMd, '中文题译文即原文');
  assert.equal(rec.translateModel, '官方原文');
  assert.equal(rec.difficulty, null, '洛谷难度色阶不塞进数值 difficulty');
  assert.deepEqual(rec.tags, ['倍增', '最近公共祖先 LCA', '树链剖分'], '只取算法类（type=2）标签');
  assert.equal(rec.timeLimitMs, 1000);
  assert.equal(rec.memoryLimitMb, 125);
  assert.equal(rec.samples.length, 1);
  assert.equal(rec.samples[0].input.split('\n')[0], '5 5');
  assert.equal(rec.url, 'https://www.luogu.com.cn/problem/P3398');
});

test('normalizeLuoguProblem：原文公式与代码块保持 Markdown 原样', () => {
  const ctx = parseLentilleContext(readFixture('luogu-problem-p3398.html'));
  const rec = normalizeLuoguProblem(ctx, { tagMap: TAG_MAP });
  assert.match(rec.statementMd, /^\s*## 题目描述/m);
  assert.ok(rec.statementMd.includes('$1\\sim n$'), '行内公式应保留 $…$');
  assert.ok(rec.statementMd.includes('$a$'));
});

test('normalizeLuoguProblem：缺正文返回 null（空题号跳过）', () => {
  const empty = { data: { problem: { pid: 'P9', name: 'x', contenu: { name: 'x' }, samples: [] } } };
  assert.equal(normalizeLuoguProblem(empty, { tagMap: TAG_MAP }), null);
  assert.equal(normalizeLuoguProblem(null), null);
  assert.equal(normalizeLuoguProblem({ data: {} }), null);
});

test('normalizeLuoguProblem：英文原题 → statementZhMd 置空、language=en', () => {
  const ctx = {
    data: {
      problem: {
        pid: 'P777',
        name: 'A Plus B',
        tags: [],
        samples: [['1 2', '3']],
        limits: { time: [1000], memory: [262144] },
        contenu: {
          name: 'A Plus B',
          description: 'Given two integers $a, b$, output their sum.',
          formatI: 'Two integers.',
          formatO: 'One integer.',
          locale: 'en',
        },
      },
    },
  };
  const rec = normalizeLuoguProblem(ctx);
  assert.equal(rec.language, 'en');
  assert.equal(rec.statementZhMd, null);
  assert.equal(rec.titleZh, null);
  assert.equal(rec.translateModel, undefined);
});

test('normalizeLuoguProblem：比赛题带上 contestId / index', () => {
  const ctx = parseLentilleContext(readFixture('luogu-problem-p3398.html'));
  const rec = normalizeLuoguProblem(ctx, { tagMap: TAG_MAP, contestId: '368856', index: 'B' });
  assert.equal(rec.contestId, '368856');
  assert.equal(rec.index, 'B');
});

test('parseLuoguSamples：解析输入/输出与可选说明', () => {
  assert.deepEqual(parseLuoguSamples([['1 2', '3']]), [{ input: '1 2', output: '3' }]);
  assert.deepEqual(parseLuoguSamples([['a\r\nb', 'c', '这是说明']]), [
    { input: 'a\nb', output: 'c', note: '这是说明' },
  ]);
  assert.deepEqual(parseLuoguSamples(undefined), []);
  assert.deepEqual(parseLuoguSamples([null, 'x', ['only-in']]), [{ input: 'only-in', output: '' }]);
});

test('parseLuoguLimits：毫秒 / KB→MB，缺失留 null', () => {
  assert.deepEqual(parseLuoguLimits({ time: [1000, 2000], memory: [131072] }), {
    timeLimitMs: 1000,
    memoryLimitMb: 128,
  });
  assert.deepEqual(parseLuoguLimits({ time: [], memory: [] }), { timeLimitMs: null, memoryLimitMb: null });
  assert.deepEqual(parseLuoguLimits(undefined), { timeLimitMs: null, memoryLimitMb: null });
});

test('buildLuoguStatement：只输出有内容的小节并加 ## 标题', () => {
  const md = buildLuoguStatement({
    background: '背景',
    description: '描述',
    formatI: '输入',
    formatO: '',
    hint: '提示',
  });
  assert.ok(md.startsWith('## 题目背景\n\n背景'));
  assert.ok(md.includes('## 题目描述\n\n描述'));
  assert.ok(md.includes('## 输入格式\n\n输入'));
  assert.ok(!md.includes('输出格式'), '空小节应省略');
  assert.ok(md.includes('## 说明/提示\n\n提示'));
});

test('absolutizeLuoguMarkdown：站内相对链接补成绝对 URL', () => {
  assert.equal(
    absolutizeLuoguMarkdown('[P1001](/problem/P1001) 与 ![x](/upload/a.png)'),
    '[P1001](https://www.luogu.com.cn/problem/P1001) 与 ![x](https://www.luogu.com.cn/upload/a.png)',
  );
  assert.equal(
    absolutizeLuoguMarkdown('![x](//cdn.luogu.com.cn/a.png)'),
    '![x](https://cdn.luogu.com.cn/a.png)',
  );
  // 已经绝对 / 锚点 / mailto 不动
  const keep = '![x](https://cdn.luogu.com.cn/a.png) [a](#sec) [m](mailto:a@b.c)';
  assert.equal(absolutizeLuoguMarkdown(keep), keep);
});

test('buildLuoguTagMap / luoguTagNames：只保留 type=2 算法标签', () => {
  assert.equal(TAG_MAP.get(43).name, '倍增');
  assert.deepEqual(luoguTagNames([33, 43, 9999], TAG_MAP), ['倍增']);
  assert.deepEqual(luoguTagNames([], TAG_MAP), []);
  assert.deepEqual(luoguTagNames([43], null), []);
});

test('detectLuoguLanguage：中文高占比判 zh，纯英文判 en', () => {
  assert.equal(detectLuoguLanguage('给定两个整数 $a,b$，求它们的和。'), 'zh');
  assert.equal(detectLuoguLanguage('Given two integers a and b, print their sum.'), 'en');
  assert.equal(detectLuoguLanguage(''), 'en');
});

test('parseLuoguContestList：解析比赛列表并保留起止时间/题数', () => {
  const ctx = {
    data: {
      contests: {
        result: [
          { id: 1, name: '洛谷 12 月月赛', startTime: 100, endTime: 200, problemCount: 4, visibility: 1 },
          { id: 2, name: 'X', startTime: null, endTime: null, problemCount: 0 },
        ],
      },
    },
  };
  const rows = parseLuoguContestList(ctx);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].id, '1');
  assert.equal(rows[0].startTime, 100);
  assert.equal(rows[0].problemCount, 4);
  assert.deepEqual(parseLuoguContestList(null), []);
});

test('normalizeLuoguContest：从真实比赛 HTML 解析题单（P 号 + 题号 A/B）', () => {
  const ctx = parseLentilleContext(readFixture('luogu-contest-368856.html'));
  const norm = normalizeLuoguContest(ctx);
  assert.ok(norm);
  assert.equal(norm.meta.platform, 'luogu');
  assert.equal(norm.meta.id, '368856');
  assert.ok(norm.meta.title.length > 0);
  assert.ok(norm.meta.startTime, '开始时间应为 ISO 字符串');
  assert.ok(norm.meta.startTime.endsWith('Z'));
  assert.ok(norm.meta.durationSeconds > 0);
  assert.equal(norm.meta.url, 'https://www.luogu.com.cn/contest/368856');
  assert.equal(norm.problems.length, 2);
  assert.match(norm.problems[0].pid, /^P\d+$/);
  assert.equal(norm.problems[0].index, 'A');
  assert.deepEqual(norm.meta.problems, norm.problems.map((p) => p.pid));
});
