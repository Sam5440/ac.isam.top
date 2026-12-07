import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  locateProblemRanges,
  pageHeadings,
  pdfUrlWithPageRange,
  pickStatementPdf,
} from '../scripts/lib/gym-pdf-split.mjs';

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const loadPages = (name) => fs.readFileSync(path.join(FIXTURES, name), 'utf8').split('\n\f\n');

// 五份 fixture 都是真实 PDF 用 `pdftotext -layout` 抽出的页首片段（不提交 PDF 本体）：
//   105941（2025 CCPC 郑州，中文「Problem A.」标题、A/B/C… 共 13 题，目录页在 p1）
//   105924（2025 CCPC 东北，中文「Problem A.」标题 + 字间空格，12 题）
//   106030（2024 CCPC 重庆，「A . 题名」带空格、目录页带页码，13 题）
//   106565（2026 CCPC 福建，「C. Of course，宁宁」这类英文开头题名、题名后拼队伍、
//           I/M 两题的题号单独占一行且位于题名下方）
//   104875（NWERC 2022，页首是「NWERC 2022 ⏎ Problem A ⏎ Alternating Algorithm」：
//           题号与题名分两行，每页偶数页只有样例续页）
//   102091（Asia Nakhon Pathom 2018，页眉是「Problem K ⏎ 赛区名 ⏎ 真题名」的两列排版，
//           尾页是出题人名单）
//   104797（CERC 2021，「A – Airline」用 en dash 分隔题号与题名，偶数页常是只有
//           页眉 + `Page 6 of 26` 的印刷留白页）
//   104633（ICPC WF 2020，E 题页里有 `R: Raise – …` / `D: Depress – …` 这类条目，
//           旧版会把它误判成目录页；另有 `This page is intentionally left blank.` 页）
//   103941（2022 河南 CCPC，`Problem F.` 后面直接是「输入文件：standard input」，
//           题名只出现在首页「题目概况」表里：`F   集合之和   1s   512 MB`）
//   105544（2023 ICPC Asia Taoyuan，页首题号写成 `Problem PA`：P 是赛区前缀，
//           第二字母才是题号，31 页 A–M 共 13 题）
const CASES = [
  {
    name: 'gym-pdf-105941.txt',
    indices: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M'],
    expected: {
      A: [3, 4], B: [5, 6], C: [7, 8], D: [9, 9], E: [10, 11], F: [12, 12],
      G: [13, 14], H: [15, 15], I: [16, 18], J: [19, 19], K: [20, 20], L: [21, 21], M: [22, 22],
    },
  },
  {
    name: 'gym-pdf-105924.txt',
    indices: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'],
    expected: {
      A: [2, 2], B: [3, 3], C: [4, 5], D: [6, 6], E: [7, 8], F: [9, 9],
      G: [10, 10], H: [11, 11], I: [12, 12], J: [13, 13], K: [14, 14], L: [15, 16],
    },
  },
  {
    name: 'gym-pdf-106030.txt',
    indices: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M'],
    expected: {
      A: [2, 2], B: [3, 5], C: [6, 8], D: [9, 10], E: [11, 12], F: [13, 14],
      G: [15, 16], H: [17, 18], I: [19, 20], J: [21, 22], K: [23, 24], L: [25, 26], M: [27, 28],
    },
    toc: [1],
  },
  {
    name: 'gym-pdf-106565.txt',
    indices: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M'],
    expected: {
      A: [2, 3], B: [4, 5], C: [6, 7], D: [8, 10], E: [11, 12], F: [14, 14],
      G: [16, 17], H: [18, 19], I: [20, 20], J: [22, 24], K: [25, 26], L: [28, 30], M: [31, 32],
    },
  },
  {
    name: 'gym-pdf-104875.txt',
    indices: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'],
    expected: {
      A: [3, 4], B: [5, 6], C: [7, 8], D: [9, 10], E: [11, 12], F: [13, 14],
      G: [15, 16], H: [17, 18], I: [19, 20], J: [21, 22], K: [23, 24], L: [25, 26],
    },
  },
  {
    name: 'gym-pdf-102091.txt',
    indices: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'],
    expected: {
      A: [1, 3], B: [4, 4], C: [5, 5], D: [6, 6], E: [7, 8], F: [9, 10],
      G: [11, 12], H: [13, 14], I: [15, 16], J: [17, 17], K: [18, 19], L: [20, 21],
    },
  },
  {
    name: 'gym-pdf-104797.txt',
    indices: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'],
    expected: {
      A: [3, 4], B: [5, 7], C: [9, 10], D: [11, 12], E: [13, 14], F: [15, 16],
      G: [17, 18], H: [19, 20], I: [21, 22], J: [23, 24], K: [25, 26], L: [27, 28],
    },
  },
  {
    name: 'gym-pdf-103941.txt',
    indices: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'],
    expected: {
      A: [2, 2], B: [3, 3], C: [4, 5], D: [6, 8], E: [9, 9], F: [10, 10],
      G: [11, 11], H: [12, 13], I: [14, 16], J: [17, 18], K: [19, 19], L: [20, 21],
    },
  },
  {
    // 2023 ICPC Asia Taoyuan（105544）：页首题号写成 `Problem PA`（P = 赛区前缀），
    // 旧版只认 `Problem A`，整场 12 题全部 not-found-in-pdf。
    name: 'gym-pdf-105544.txt',
    indices: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M'],
    expected: {
      A: [1, 2], B: [3, 4], C: [5, 6], D: [7, 8], E: [9, 10], F: [11, 12],
      G: [13, 15], H: [16, 17], I: [18, 20], J: [21, 23], K: [24, 27], L: [28, 29], M: [30, 31],
    },
  },
];

for (const c of CASES) {
  test(`locateProblemRanges: ${c.name} 的题号→起止页与人工核对一致`, () => {
    const pages = loadPages(c.name);
    const { ranges, tocPages } = locateProblemRanges(pages, { indices: c.indices, maxPages: 6 });
    for (const [index, [first, last]] of Object.entries(c.expected)) {
      assert.ok(ranges[index], `${c.name} 未定位到题 ${index}`);
      assert.equal(ranges[index].firstPage, first, `${c.name} ${index} 起始页`);
      assert.equal(ranges[index].lastPage, last, `${c.name} ${index} 结束页`);
    }
    assert.deepEqual(tocPages, c.toc ?? [], `${c.name} 目录页`);
  });
}

test('locateProblemRanges: 题名只在首页「题目概况」表里时从表里补（103941 F「集合之和」）', () => {
  const pages = loadPages('gym-pdf-103941.txt');
  const { ranges } = locateProblemRanges(pages, { indices: ['F', 'H', 'L'], maxPages: 6 });
  // 页首只有 `Problem F.`，题名在表格里
  assert.equal(ranges.F.title, '集合之和');
  assert.equal(ranges.H.title, '旋转水管');
  assert.equal(ranges.L.title, '串串串串……');
});

test('locateProblemRanges: 页首标题被版面截断时用目录表里的完整题名（103941 A）', () => {
  const pages = loadPages('gym-pdf-103941.txt');
  const { ranges } = locateProblemRanges(pages, { indices: ['A', 'D', 'I'], maxPages: 6 });
  assert.equal(ranges.A.title, 'Mocha 上小班啦', '页首 `Problem A. Mocha 上小` 是截断版');
  assert.equal(ranges.D.title, 'Mocha 上中班啦');
  assert.equal(ranges.I.title, 'Oshwiciqwq 的电梯');
});

test('locateProblemRanges: 目录页被排除，其余题号不会落到第 1 页', () => {
  const pages = loadPages('gym-pdf-106030.txt');
  // 目录页判定只看「本次要抓的题号」：至少要在一页里看到 3 个本场题号才算清单页，
  // 所以要传完整题号集合（真实调用就是待抓题号全集）。
  const indices = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M'];
  const { ranges, tocPages } = locateProblemRanges(pages, { indices, maxPages: 6 });
  assert.deepEqual(tocPages, [1]);
  for (const index of indices) {
    assert.notEqual(ranges[index].firstPage, 1, `${index} 不应定位到目录页`);
  }
});

test('locateProblemRanges: 题册里不存在的题号返回空（不瞎猜页）', () => {
  const pages = loadPages('gym-pdf-105924.txt');
  const { ranges } = locateProblemRanges(pages, { indices: ['A', 'Z'], maxPages: 6 });
  assert.ok(ranges.A);
  assert.equal(ranges.Z, undefined);
});

test('locateProblemRanges: maxPages 限制单题最多取几页，且不越界', () => {
  const pages = loadPages('gym-pdf-105941.txt');
  const { ranges } = locateProblemRanges(pages, { indices: ['I', 'M'], maxPages: 1 });
  assert.equal(ranges.I.firstPage, 16);
  assert.equal(ranges.I.lastPage, 16);
  assert.equal(ranges.M.firstPage, 22);
  assert.ok(ranges.M.lastPage <= pages.length);
});

test('locateProblemRanges: 空输入与无题号时安全返回', () => {
  assert.deepEqual(locateProblemRanges([], { indices: ['A'] }).ranges, {});
  const pages = loadPages('gym-pdf-105941.txt');
  assert.deepEqual(locateProblemRanges(pages, { indices: [] }).ranges, {});
});

test('pageHeadings: 「Problem A. 题名」与「A . 题名」两种版式都能识别', () => {
  const pages941 = loadPages('gym-pdf-105941.txt');
  const heads941 = pageHeadings(pages941[2]); // p3 = Problem A
  assert.equal(heads941[0].index, 'A');
  assert.match(heads941[0].title, /Toxel/);

  const pages030 = loadPages('gym-pdf-106030.txt');
  const heads030 = pageHeadings(pages030[1]); // p2 = A . 乘积…
  assert.equal(heads030[0].index, 'A');
  assert.match(heads030[0].title, /乘积/);
});

test('pageHeadings: 中文标题的字间空格被折叠（拉丁词与中文之间的空格保留）', () => {
  // 105924 的标题在 PDF 里是「GD 终极 节 奏 实 验 室」
  const pages = loadPages('gym-pdf-105924.txt');
  const heads = pageHeadings(pages[1]);
  assert.equal(heads[0].index, 'A');
  assert.match(heads[0].title, /终极节奏实验室/, `标题: ${heads[0].title}`);
  assert.match(heads[0].title, /^GD /, `拉丁词与中文之间应保留空格: ${heads[0].title}`);
});

test('pageHeadings: 英文虚词开头的混排题名不算正文（106565C Of course，宁宁）', () => {
  const pages = loadPages('gym-pdf-106565.txt');
  const heads = pageHeadings(pages[5], { indices: ['C'] }); // p6 = C
  assert.equal(heads[0]?.index, 'C');
  assert.equal(heads[0].title, 'Of course，宁宁');
});

test('pageHeadings: 前缀题号单独一行、题名在下一行（NWERC 的 `Problem A` ⏎ 题名）', () => {
  const pages = loadPages('gym-pdf-104875.txt');
  const heads = pageHeadings(pages[2], { indices: ['A'] }); // p3 = Problem A
  assert.equal(heads[0]?.index, 'A');
  assert.equal(heads[0].title, 'Alternating Algorithm');
});

test('pageHeadings: 页眉赛区名排在题号右边时取真题名（102091 K 两列排版）', () => {
  const pages = loadPages('gym-pdf-102091.txt');
  const heads = pageHeadings(pages[17], { indices: ['K'] }); // p18 = Problem K
  assert.equal(heads[0]?.index, 'K');
  assert.equal(heads[0].title, 'The Stream of Corning 2');
});

test('locateProblemRanges: 出题人名单尾页不算进最后一题（102091 L）', () => {
  const pages = loadPages('gym-pdf-102091.txt');
  const { ranges } = locateProblemRanges(pages, { indices: ['L'], maxPages: 6 });
  assert.equal(ranges.L.firstPage, 20);
  assert.equal(ranges.L.lastPage, 21, '第 22 页是 Problem Setters，应被剥掉');
});

test('locateProblemRanges: 只有页眉 + 页码的印刷留白页不算进上一题（CERC 104797 B）', () => {
  const pages = loadPages('gym-pdf-104797.txt');
  const { ranges } = locateProblemRanges(pages, { indices: ['B'], maxPages: 6 });
  assert.equal(ranges.B.firstPage, 5);
  assert.equal(ranges.B.lastPage, 7, '第 8 页只有 `Page 6 of 26`，应被剥掉');
});

test('locateProblemRanges: 题面里的 `D: …` 条目不会把整页误判成目录页（104633 E）', () => {
  const pages = loadPages('gym-pdf-104633.txt');
  const { ranges, tocPages } = locateProblemRanges(pages, {
    indices: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O'],
    maxPages: 6,
  });
  assert.deepEqual(tocPages, [], '104633 没有目录页');
  assert.ok(ranges.E, 'E 题不能因为页内 `R/D/H/V: …` 条目而丢失');
  assert.equal(ranges.E.firstPage, 9);
});

test('pageHeadings: 题名后拼的队伍信息被剥离（`题名 | 2025sch#N_学校_队名`）', () => {
  const pages = loadPages('gym-pdf-106565.txt');
  const heads = pageHeadings(pages[1], { indices: ['A'] }); // p2 = A
  assert.equal(heads[0].index, 'A');
  assert.equal(heads[0].title, '贝贝拯救FJCPC');
});

test('pageHeadings: 题名在上、题号单独一行（I/M 版式）也能识别', () => {
  const pages = loadPages('gym-pdf-106565.txt');
  const headsI = pageHeadings(pages[19], { indices: ['I'] }); // p20
  assert.equal(headsI[0]?.index, 'I');
  assert.equal(headsI[0].title, '限号出行');

  const headsM = pageHeadings(pages[30], { indices: ['M'] }); // p31
  assert.equal(headsM[0]?.index, 'M');
  assert.equal(headsM[0].title, '夜空之猴');
});

test('pageHeadings: 正文里的孤立字母不会被当成题号（题号集合之外一律忽略）', () => {
  // 105924 p7 的正文里出现了孤立字母 P；只抓 A 时它不能变成标题把 E 的结束页截断
  const pages = loadPages('gym-pdf-105924.txt');
  const heads = pageHeadings(pages[6], { indices: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'] });
  assert.equal(heads.some((h) => h.index === 'P'), false);
  const { ranges } = locateProblemRanges(pages, { indices: ['E'], maxPages: 6 });
  assert.equal(ranges.E.lastPage, 8);
});

test('pickStatementPdf: 优先题面，排除题解/slide', () => {
  const cases = [
    [
      [
        { url: 'https://codeforces.com/gym/105941/attachments/download/31813/正式赛题面.pdf', name: '正式赛题面.pdf' },
        { url: 'https://codeforces.com/gym/105941/attachments/download/31814/sol.pdf', name: 'sol.pdf' },
      ],
      '正式赛题面.pdf',
    ],
    [
      [
        { url: 'https://x/attachments/download/1/statements.pdf', name: 'statements.pdf' },
        { url: 'https://x/attachments/download/2/tutorial.pdf', name: 'tutorial.pdf' },
      ],
      'statements.pdf',
    ],
    [
      [
        { url: 'https://x/attachments/download/1/solution.pdf', name: 'solution.pdf' },
        { url: 'https://x/attachments/download/2/problemset_codeforces.pdf', name: 'problemset_codeforces.pdf' },
      ],
      'problemset_codeforces.pdf',
    ],
    [
      [
        { url: 'https://x/attachments/download/1/day1.pdf', name: 'day1.pdf' },
        { url: 'https://x/attachments/download/2/slide.pdf', name: 'slide.pdf' },
      ],
      'day1.pdf',
    ],
  ];
  for (const [links, expected] of cases) {
    const picked = pickStatementPdf(links);
    assert.equal(picked?.name, expected);
  }
});

test('pickStatementPdf: 只有题解时返回 null（宁缺毋滥）', () => {
  assert.equal(pickStatementPdf([{ url: 'https://x/a/solution.pdf', name: 'solution.pdf' }]), null);
  assert.equal(pickStatementPdf([]), null);
  assert.equal(pickStatementPdf(null), null);
});

test('pickStatementPdf: 忽略非 PDF 附件', () => {
  const picked = pickStatementPdf([
    { url: 'https://x/attachments/download/1/notes.txt', name: 'notes.txt' },
    { url: 'https://x/attachments/download/2/statement.pdf', name: 'statement.pdf' },
  ]);
  assert.equal(picked?.name, 'statement.pdf');
});

test('pdfUrlWithPageRange: 拼 #page 片段并吞掉已有 hash', () => {
  const url = 'https://codeforces.com/gym/105941/attachments/download/31813/x.pdf';
  assert.equal(pdfUrlWithPageRange(url, { firstPage: 7 }), `${url}#page=7`);
  assert.equal(pdfUrlWithPageRange(`${url}#page=3`, { firstPage: 9 }), `${url}#page=9`);
  assert.equal(pdfUrlWithPageRange(url, null), url);
  assert.equal(pdfUrlWithPageRange('', { firstPage: 3 }), '');
});
