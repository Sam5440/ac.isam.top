import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { isBlockedHtml } from '../scripts/lib/nowcoder-browser.mjs';
import {
  isOfficialNowcoderTitle,
  isPaidNowcoderStatement,
  isSignupRequiredStatement,
  nextBreakerAction,
  parseJsonLoose,
  parseDurationZh,
  parseNowcoderContestList,
  parseNowcoderContestPage,
  parseNowcoderListPagination,
  parseNowcoderProblemList,
  parseNowcoderStatementHtml,
  parseShanghaiDateTime,
} from '../scripts/lib/nowcoder.mjs';

const FIX = (name) => fs.readFileSync(path.join(import.meta.dirname, 'fixtures', name), 'utf8');
const ZH_HTML = FIX('nowcoder-statement-zh.html');
const EN_HTML = FIX('nowcoder-statement-en.html');
const ZH_URL = 'https://ac.nowcoder.com/acm/contest/111666/A';
const EN_URL = 'https://ac.nowcoder.com/acm/contest/140734/A';

/**
 * 牛客题面解析的回归基准：fixture 是 2026-12 真实页面的 div.question-module。
 * 该版本页面把公式服务端渲染成 KaTeX（MathML + 字形树 + annotation 里的 TeX），
 * 直接按文本抽取会得到 `000 代表…` 这种重复；解析器必须还原为 `$0$`。
 */

test('parseNowcoderStatementHtml: 中文题（KaTeX 版页面）', () => {
  const st = parseNowcoderStatementHtml(ZH_HTML, ZH_URL);
  assert.equal(st.language, 'zh');
  assert.equal(st.timeLimitMs, 1000);
  assert.equal(st.memoryLimitMb, 256);
  assert.equal(st.samples.length, 3);
  assert.deepEqual(st.samples[0], { input: '1 2', output: 'Hongwins' });
  assert.equal(st.statementZhMd, st.statementMd, '中文题译文=原文');
  assert.match(st.statementMd, /^## 题目描述/);
  assert.match(st.statementMd, /## 输入格式/);
  assert.match(st.statementMd, /## 输出格式/);
  // 公式：还原成 $…$，不能留下 KaTeX 字形重复或 \hspace 缩进
  assert.match(st.statementMd, /\$0\$/);
  assert.doesNotMatch(st.statementMd, /000 代表/);
  assert.doesNotMatch(st.statementMd, /hspace/);
  assert.match(st.statementMd, /\$x,y \\left\(0 \\leq x,y \\leq 2\\right\)\$/);
  // 样例说明（这里页面本身没有 note）不会凭空产生
  assert.equal(st.samples[0].note, undefined);
});

test('parseNowcoderStatementHtml: 英文题（ICPC 系）译文留空交给翻译管线', () => {
  const st = parseNowcoderStatementHtml(EN_HTML, EN_URL);
  assert.equal(st.language, 'en');
  assert.equal(st.statementZhMd, null);
  assert.equal(st.timeLimitMs, 1000);
  assert.equal(st.memoryLimitMb, 1024);
  assert.equal(st.samples.length, 5);
  assert.equal(st.samples[0].input, '4 1 2\n1 2 5 10');
  assert.equal(st.samples[0].output, 'Yes');
  assert.match(st.statementMd, /A group of \$n\$ walkers/);
  assert.match(st.statementMd, /\$\(1 \\leq L < R\)\$/);
  assert.doesNotMatch(st.statementMd, /nnn walkers/, '不应残留 MathML/字形副本');
});

test('parseNowcoderStatementHtml: 没有 question-module 时抛错（调用方保留旧数据）', () => {
  assert.throws(() => parseNowcoderStatementHtml('<html><body>无题面</body></html>', ZH_URL), /container not found/);
});

test('parseNowcoderContestList: 真实列表页卡片（双层实体编码 data-json）', () => {
  const list = parseNowcoderContestList(FIX('nowcoder-contest-list.html'));
  assert.equal(list.length, 2);
  assert.deepEqual(
    list.map((c) => [c.id, c.title, c.startTime, c.durationSeconds]),
    [
      ['140237', '牛客挑战赛92', '2026-09-25T11:00:00.000Z', 10800],
      ['140489', '牛客周赛 Round 162', '2026-09-20T11:00:00.000Z', 7200],
    ],
  );
  assert.equal(list[0].url, 'https://ac.nowcoder.com/acm/contest/140237');
});

test('parseNowcoderListPagination: 页数来自 data-total，当前页来自 active 项', () => {
  // fixture 取自第 2 页（list-0.html）
  assert.deepEqual(parseNowcoderListPagination(FIX('nowcoder-contest-list.html')), { lastPage: 46, page: 2 });
  assert.deepEqual(parseNowcoderListPagination('<ul data-total="7"></ul>'), { lastPage: 7, page: 1 });
  assert.equal(parseNowcoderListPagination('<html></html>'), null);
});

test('parseNowcoderContestPage: title 与 window.pageInfo 毫秒时间', () => {
  const c = parseNowcoderContestPage(FIX('nowcoder-contest.html'), '143482');
  assert.equal(c.title, '牛客练习赛160');
  assert.equal(c.id, '143482');
  assert.equal(c.startTime, '2026-11-27T11:00:00.000Z');
  assert.equal(c.durationSeconds, 9000);
  assert.equal(c.url, 'https://ac.nowcoder.com/acm/contest/143482');
});

test('parseNowcoderContestPage: 缺脚本 meta 时按页面「比赛时间」+ Asia/Shanghai 换算', () => {
  const c = parseNowcoderContestPage(FIX('nowcoder-contest-shanghai.html'), '123456');
  assert.equal(c.title, '牛客周赛 Round 999');
  assert.equal(c.startTime, '2026-12-06T11:00:00.000Z'); // 19:00 +08:00
  assert.equal(c.durationSeconds, 7200);
  assert.deepEqual(c.problemIndexes.sort(), ['A', 'AA', 'B']);
});

test('parseNowcoderContestPage: 内测比赛的 2031 年 endTime 不许算出荒唐时长', () => {
  const html = `<html><head><title>牛客周赛 Round 166内测_x</title></head><body>
    <script>window.pageInfo = {"competitionName_var":"牛客周赛 Round 166内测","startTime":1738461600000,"endTime":1924995600000};</script>
  </body></html>`;
  const c = parseNowcoderContestPage(html, '142090');
  assert.equal(c.title, '牛客周赛 Round 166内测');
  assert.equal(c.startTime, '2025-02-02T02:00:00.000Z');
  assert.equal(c.durationSeconds, null);
});

test('parseNowcoderContestPage: 404 / 风控页返回 null', () => {
  assert.equal(parseNowcoderContestPage(FIX('nowcoder-contest-missing.html'), '1'), null);
  assert.equal(parseNowcoderContestPage('<html><body>空</body></html>', '1'), null);
});

test('parseShanghaiDateTime / parseDurationZh', () => {
  assert.equal(parseShanghaiDateTime('2026-12-06 19:00'), '2026-12-06T11:00:00.000Z');
  assert.equal(parseShanghaiDateTime('2026-1-2 3:04:05'), '2026-01-01T19:04:05.000Z');
  assert.equal(parseShanghaiDateTime('不是时间'), null);
  assert.equal(parseDurationZh('2小时'), 7200);
  assert.equal(parseDurationZh('2小时30分钟'), 9000);
  assert.equal(parseDurationZh('5天'), 432000);
  assert.equal(parseDurationZh(''), null);
});

test('parseNowcoderStatementHtml: 公式 annotation 末尾的 TeX 控制空格不许留下裸反斜杠', () => {
  const html = String.raw`<html><body><div class="question-module"><div class="terminal-topic">
<h2 class="subject-item-title">题目描述</h2>
<div class="subject-describe"><div class="subject-question">她拿出了 <span class="katex"><span class="katex-mathml"><math><semantics><mrow></mrow><annotation encoding="application/x-tex">n\ </annotation></semantics></math></span><span class="katex-html">n</span></span> 个碗。</div></div>
</div></div></body></html>`;
  const st = parseNowcoderStatementHtml(html, ZH_URL);
  assert.match(st.statementMd, /\$n\$/);
  assert.doesNotMatch(st.statementMd, /\\\$/);
});

test('parseNowcoderStatementHtml: 降级渲染的 alt="latex" 公式从 URL 还原 TeX', () => {
  const st = parseNowcoderStatementHtml(FIX('nowcoder-statement-degraded.html'), ZH_URL);
  assert.match(st.statementMd, /\$n \\times m\$/);
  assert.match(st.statementMd, /\$0\$/);
  assert.match(st.statementMd, /\$1\$/);
  assert.match(st.statementMd, /\$n\$/);
  assert.doesNotMatch(st.statementMd, /\$n\\\$/);
  assert.doesNotMatch(st.statementMd, /latex/);
  // 旧版 alt 自带 TeX 但以控制空格结尾：同样要清掉裸反斜杠
  assert.doesNotMatch(st.statementMd, /\$[^$\n]{1,60}\\\$/);
  assert.deepEqual(st.samples, [{ input: '1 1', output: '1' }]);
});

test('parseNowcoderStatementHtml: 相邻公式之间补空格，不拼成块公式定界符 $$', () => {
  const html = String.raw`<html><body><div class="question-module"><div class="terminal-topic">
<h2 class="subject-item-title">题目描述</h2>
<div class="subject-describe"><div class="subject-question">满足：<span class="katex"><span class="katex-mathml"><math><semantics><mrow></mrow><annotation encoding="application/x-tex">\hspace{23pt}\bullet\,</annotation></semantics></math></span><span class="katex-html">•</span></span><span class="katex"><span class="katex-mathml"><math><semantics><mrow></mrow><annotation encoding="application/x-tex">(1, 4)</annotation></semantics></math></span><span class="katex-html">(1,4)</span></span> 是相似二元组。</div></div>
</div></div></body></html>`;
  const st = parseNowcoderStatementHtml(html, ZH_URL);
  assert.doesNotMatch(st.statementMd, /\$\$/);
  assert.match(st.statementMd, /\$\\hspace\{23pt\}\\bullet\\,\$ \$\(1, 4\)\$/);
});

test("parseNowcoderStatementHtml: 站点备注里的 $$$x$$$（CF 风格）归一成 $x$", () => {
  const html = String.raw`<html><body><div class="question-module"><div class="terminal-topic">
<h2 class="subject-item-title">备注:</h2>
<div class="subject-describe"><div class="subject-question"><pre><p>use a piece of length $$$11$$$ to cover $$$20$$$.</p></pre></div></div>
</div></div></body></html>`;
  const st = parseNowcoderStatementHtml(html, ZH_URL);
  assert.match(st.statementMd, /length \$11\$ to cover \$20\$/);
  assert.doesNotMatch(st.statementMd, /\$\$\$/);
  assert.doesNotMatch(st.statementMd, /\$ \$/);
});

test('parseNowcoderStatementHtml: 跨 <div> 分段的首尾公式不许拼成 $$', () => {
  const html = String.raw`<html><body><div class="question-module"><div class="terminal-topic">
<h2 class="subject-item-title">输入描述:</h2>
<div class="subject-describe"><div class="subject-question"><pre><div>共 <span class="katex"><span class="katex-mathml"><math><semantics><mrow></mrow><annotation encoding="application/x-tex">a_i</annotation></semantics></math></span><span class="katex-html">a</span></span></div><div><span class="katex"><span class="katex-mathml"><math><semantics><mrow></mrow><annotation encoding="application/x-tex">1\le n \le 2\times 10^6</annotation></semantics></math></span><span class="katex-html">1</span></span></div></pre></div></div>
</div></div></body></html>`;
  const st = parseNowcoderStatementHtml(html, ZH_URL);
  assert.doesNotMatch(st.statementMd, /\$\$/);
  assert.match(st.statementMd, /\$a_i\$ \$1\\le n \\le 2\\times 10\^6\$/);
});

test('parseNowcoderStatementHtml: 只用来缩进的占位公式（$~~~~~~$）整块丢弃', () => {
  const html = String.raw`<html><body><div class="question-module"><div class="terminal-topic">
<h2 class="subject-item-title">题目描述</h2>
<div class="subject-describe"><div class="subject-question"><span class="katex"><span class="katex-mathml"><math><semantics><mrow></mrow><annotation encoding="application/x-tex">~~~~~~</annotation></semantics></math></span><span class="katex-html">~~~~~~</span></span>小歪有一个整数 <span class="katex"><span class="katex-mathml"><math><semantics><mrow></mrow><annotation encoding="application/x-tex">s</annotation></semantics></math></span><span class="katex-html">s</span></span> 。<img src="https://www.nowcoder.com/equation?tex=%5Chspace%7B23pt%7D" alt="\hspace{23pt}" />下一行。</div></div>
</div></div></body></html>`;
  const st = parseNowcoderStatementHtml(html, ZH_URL);
  assert.match(st.statementMd, /小歪有一个整数 \$s\$ 。/);
  assert.match(st.statementMd, /下一行。/);
  assert.doesNotMatch(st.statementMd, /~/);
  assert.doesNotMatch(st.statementMd, /hspace/);
});

test('parseNowcoderStatementHtml: 站点降级渲染的 $latex$ 占位符必须抛错（不落库）', () => {
  const html = String.raw`<html><body><div class="question-module"><div class="terminal-topic">
<h2 class="subject-item-title">题目描述</h2>
<div class="subject-describe"><div class="subject-question">一张 <span class="katex"><span class="katex-mathml"><math><semantics><mrow></mrow><annotation encoding="application/x-tex">latex</annotation></semantics></math></span><span class="katex-html">latex</span></span> 的纸。</div></div>
</div></div></body></html>`;
  assert.throws(() => parseNowcoderStatementHtml(html, ZH_URL), /formula-placeholder/);
});

test('parseNowcoderProblemList: 过滤非字母题号并按题号排序', () => {
  const list = parseNowcoderProblemList({
    code: 0,
    data: {
      data: [
        { index: 'B', problemId: 2, title: '两' },
        { index: 'A', problemId: 1, title: '一' },
        { index: '1', problemId: 3, title: '非题号' },
        { index: '', problemId: 4, title: '空' },
      ],
    },
  });
  assert.deepEqual(list.map((p) => p.index), ['A', 'B']);
  assert.throws(() => parseNowcoderProblemList({ code: 1, msg: 'boom' }), /boom/);
});

test('isBlockedHtml: 只看 title / 风控 DOM，不误伤题面正文里的「验证码」', () => {
  assert.equal(isBlockedHtml('<html><head><title>牛客网-安全验证</title></head><body></body></html>'), true);
  assert.equal(isBlockedHtml('<html><head><title>Just a moment...</title></head></html>'), true);
  // 题面标题里出现「验证码」是正常题目，不是拦截页
  assert.equal(isBlockedHtml('<html><head><title>A-验证码_牛客周赛 Round 1</title></head><body><div class="question-module">验证码</div></body></html>'), false);
  assert.equal(isBlockedHtml(ZH_HTML), false);
  assert.equal(isBlockedHtml(''), false);
});

test('isPaidNowcoderStatement: 付费比赛题面页（暑期多校训练营）', () => {
  assert.equal(isPaidNowcoderStatement('<title>牛客网-该题目为付费比赛题目，请购买后查看</title>'), true);
  assert.equal(isPaidNowcoderStatement('暂无权限，请购买后查看'), true);
  assert.equal(isPaidNowcoderStatement(ZH_HTML), false);
});

test('isOfficialNowcoderTitle: ID 探测回退只认官方系列', () => {
  assert.equal(isOfficialNowcoderTitle('牛客周赛 Round 172'), true);
  assert.equal(isOfficialNowcoderTitle('牛客小白月赛141'), true);
  assert.equal(isOfficialNowcoderTitle('2026牛客暑期多校训练营10'), true);
  assert.equal(isOfficialNowcoderTitle('2026年CCPC新疆维吾尔自治区大学生程序设计竞赛'), false);
  assert.equal(isOfficialNowcoderTitle('随便一场比赛'), false);
});

test('isSignupRequiredStatement: 需要报名的比赛提示页（匿名不可见）', () => {
  assert.equal(isSignupRequiredStatement('<title>牛客网-报名后才能查看题目</title>'), true);
  assert.equal(isSignupRequiredStatement('<div>报名后方可查看本题</div>'), false);
  assert.equal(isSignupRequiredStatement('<div class="question-module">题目描述</div>'), false);
});

test('parseJsonLoose: 纯 JSON / Chrome JSON 查看器页面 / 垃圾输入', () => {
  const payload = { msg: 'OK', code: 0, data: { data: [{ index: 'A', title: '花绽晴窗含韵' }] } };
  assert.deepEqual(parseJsonLoose(JSON.stringify(payload)), payload);
  assert.deepEqual(parseJsonLoose('\uFEFF' + JSON.stringify(payload)), payload);

  // goto 回退时 Chrome 内置 JSON 查看器会把 JSON 塞进 <pre>，并把 < > & 反转义成实体
  const viewer =
    '<html><head><meta name="color-scheme" content="light dark"><meta charset="utf-8"></head>' +
    '<body><pre>' +
    JSON.stringify(payload).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') +
    '</pre><div class="json-formatter-container"></div></body></html>';
  assert.deepEqual(parseJsonLoose(viewer), payload);

  assert.equal(parseJsonLoose(''), null);
  assert.equal(parseJsonLoose('<html><title>报名后才能查看题目</title></html>'), null);
  assert.equal(parseJsonLoose(null), null);
});

test('nextBreakerAction: 连续失败 5 次重建、20 次熔断停止', () => {
  assert.equal(nextBreakerAction(0), 'continue');
  assert.equal(nextBreakerAction(4), 'continue');
  assert.equal(nextBreakerAction(5), 'rebuild');
  assert.equal(nextBreakerAction(19), 'rebuild');
  assert.equal(nextBreakerAction(20), 'stop');
  assert.equal(nextBreakerAction(999), 'stop');
  // 阈值可注入（CI 想调松/调紧时不用改逻辑）
  assert.equal(nextBreakerAction(3, { rebuildAfter: 3, stopAfter: 10 }), 'rebuild');
  assert.equal(nextBreakerAction(10, { rebuildAfter: 3, stopAfter: 10 }), 'stop');
});

/**
 * 站点的 equation 图片地址（alt 通常为空，TeX 在 tex= 参数里）。
 * 用 encodeURIComponent 拼，避免测试文件里出现难读的转义串。
 */
const eqImg = (tex) =>
  `<img alt="" src="https://www.nowcoder.com/equation?tex=${encodeURIComponent(tex)}">`;

const statementHtml = (body) =>
  `<div class="question-module">` +
  `<h2 class="subject-item-title">题目描述</h2>` +
  `<div class="subject-describe"><div class="subject-question">${body}</div></div>` +
  `</div>`;

test('parseNowcoderStatementHtml: 公式 TeX 内部再套 `$…$`（nc12548pc）不再截断外层公式', () => {
  // 站点原文：\textbf{… no one $a_i$ will appear …} —— 数学模式里的 `$` 是非法字符，
  // 保留下来会把外层 `$…$` 提前截断，渲染出裸 `$` 与 `a_i` 原文。
  const tex = String.raw`\textbf{currently no Lord will have more than 15 cities, which means no one $a_i$ will appear more than 15 times in this line.}`;
  const { statementMd } = parseNowcoderStatementHtml(
    statementHtml(`It is guaranteed that ${eqImg(tex)}<br><br>It is guaranteed that the sum of n is small.`),
    ZH_URL,
  );
  assert.equal((statementMd.match(/\$/g) || []).length, 2, '只应保留一对外层定界符');
  assert.equal(statementMd.includes('$$'), false, '不能出现空公式/块公式定界符');
  assert.equal(statementMd.includes('$a_i$'), false, '内层 `$a_i$` 的定界符要被剁掉');
  assert.match(statementMd, /\\textbf\{currently no Lord[^}]*a_i[^}]*\}/, 'TeX 内容本身保留');
});

test('parseNowcoderStatementHtml: `\\$`（字面美元符）保留，不被当成多余定界符', () => {
  const { statementMd } = parseNowcoderStatementHtml(
    statementHtml(`The price is ${eqImg(String.raw`\$5`)} per item.`),
    ZH_URL,
  );
  assert.match(statementMd, /\$\\\$5\$/);
  // 外层定界符 2 个 + `\$` 里的 1 个 = 3 个（`\$` 是一个字符对，不是两个 $）
  assert.equal((statementMd.match(/\$/g) || []).length, 3);
});

test('parseNowcoderStatementHtml: 相邻公式之间补空格，不拼成 `$a$$b$`', () => {
  const { statementMd } = parseNowcoderStatementHtml(
    statementHtml(`value ${eqImg('a')} ${eqImg('b')} and ${eqImg('c')}${eqImg('d')}`),
    ZH_URL,
  );
  assert.equal(statementMd.includes('$$'), false, `落盘内容：${statementMd}`);
  assert.match(statementMd, /\$a\$ \$b\$/);
  assert.match(statementMd, /\$c\$ \$d\$/);
});
