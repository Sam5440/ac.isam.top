import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CODE_CAP,
  RUNRESULT_CAP,
  SAMPLE_CAP,
  STATEMENT_CAP,
  buildSystemPrompt,
  contextSamples,
  contextSwitches,
  deepSeekDraft,
} from '../lib/chat-context.mjs';

const problem = {
  id: 'abc001_a',
  platform: 'atcoder',
  index: 'A',
  title: 'Placing Marbles',
  titleZh: '放弹珠',
  statementMd: 'Given a string S.',
  timeLimitMs: 2000,
  memoryLimitMb: 256,
  samples: [
    { input: '1', output: '1' },
    { input: '2', output: '2' },
    { input: '3', output: '3' },
    { input: '4', output: '4' },
  ],
};

test('DeepSeek 待发 TXT 只带选中内容，关闭题面后文件名也不含题号', () => {
  const draft = deepSeekDraft(problem, {}, buildSystemPrompt(problem, {}, 'int main(){}'));
  assert.equal(draft.name, 'AC-abc001_a.txt');
  assert.match(draft.text, /atcoder · abc001_a · 放弹珠/);
  assert.match(draft.text, /int main/);
  const switches = { includeStatement: false, includeCode: false, runResult: { problemKey: 'atcoder:abc001_a', compileError: '错误示例' } };
  const hidden = deepSeekDraft(problem, switches, buildSystemPrompt(problem, switches, 'int main(){}'));
  assert.equal(hidden.name, 'AC-context.txt');
  assert.match(hidden.text, /错误示例/);
  assert.doesNotMatch(JSON.stringify(hidden), /abc001_a|放弹珠|atcoder|int main|Given a string/);
  assert.equal(deepSeekDraft({ ...problem, platform: 'private' }, {}, 'test'), null);
});

test('buildSystemPrompt: 默认包含题目、样例与代码', () => {
  const out = buildSystemPrompt(problem, {}, 'int main(){}');
  assert.match(out, /# 当前题目：A\. 放弹珠/);
  assert.match(out, /原题名：Placing Marbles/);
  assert.match(out, /时限 2s，内存 256MB/);
  assert.match(out, /## 题面/);
  assert.match(out, /## 当前编辑器代码/);
  assert.match(out, /int main\(\)\{\}/);
  assert.match(out, /### 样例 1/);
});

test('buildSystemPrompt: 样例最多附带 3 个', () => {
  const out = buildSystemPrompt(problem, {}, '');
  assert.match(out, /### 样例 3/);
  assert.doesNotMatch(out, /### 样例 4/);
  assert.equal(SAMPLE_CAP, 3);
});

test('buildSystemPrompt: 开关关闭时省略对应段落', () => {
  const out = buildSystemPrompt(problem, { includeStatement: false, includeCode: false }, 'int x;');
  assert.doesNotMatch(out, /## 题目上下文/);
  assert.doesNotMatch(out, /## 当前编辑器代码/);
  assert.match(out, /算法竞赛教练/);
});

test('buildSystemPrompt: 题面与代码按上限截断', () => {
  const big = {
    ...problem,
    statementMd: 'x'.repeat(STATEMENT_CAP + 500),
  };
  const out = buildSystemPrompt(big, {}, 'y'.repeat(CODE_CAP + 500));
  assert.ok(!out.includes('x'.repeat(STATEMENT_CAP + 1)));
  assert.ok(!out.includes('y'.repeat(CODE_CAP + 1)));
});

test('buildSystemPrompt: 运行结果只在有内容时注入且截断', () => {
  const empty = buildSystemPrompt(problem, { runResult: { cases: [] } }, '');
  assert.doesNotMatch(empty, /## 最近一次运行/);

  const ok = buildSystemPrompt(
    problem,
    { runResult: { problemKey: 'atcoder:abc001_a', cases: [{ index: 0, verdict: 'AC', elapsedMs: 12 }] } },
    '',
  );
  assert.match(ok, /## 最近一次运行/);
  assert.match(ok, /样例 1：通过（12ms）/);

  const err = buildSystemPrompt(problem, { runResult: { compileError: 'e'.repeat(RUNRESULT_CAP + 100) } }, '');
  assert.match(err, /编译失败/);
  assert.ok(!err.includes('e'.repeat(RUNRESULT_CAP + 1)));
});

test('buildSystemPrompt: 无题目时只有基础提示词', () => {
  const out = buildSystemPrompt(null, {}, '');
  assert.equal(out.includes('## 题目上下文'), false);
  assert.match(out, /算法竞赛教练/);
});

test('contextSwitches: 默认全开，显式 false 关闭', () => {
  assert.deepEqual(contextSwitches({}), {
    includeStatement: true,
    includeSamples: true,
    includeCode: true,
    includeRunErrors: true,
  });
  assert.deepEqual(contextSwitches({ includeSamples: false, includeCode: false }), {
    includeStatement: true,
    includeSamples: false,
    includeCode: false,
    includeRunErrors: true,
  });
});

test('contextSamples: 受开关约束且最多 3 个', () => {
  assert.equal(contextSamples(problem, {}).length, 3);
  assert.equal(contextSamples(problem, { includeSamples: false }).length, 0);
  assert.equal(contextSamples(null, {}).length, 0);
});
