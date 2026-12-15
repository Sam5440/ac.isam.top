import assert from 'node:assert/strict';
import test from 'node:test';

import { checkSample, checkSampleDetailed } from '../lib/compiler/checker-vm.mjs';
import { checkedResult, isAlternative } from '../lib/compiler/sample-checker.mjs';
import { validateJudge } from '../scripts/lib/judges.mjs';
import { judgeFingerprint, loadProblem } from '../scripts/lib/store.mjs';

const checker = body => `function check(input, expected, actual) { ${body} }`;

test('检查器隔离宿主和样例，限制时间、参数长度与返回类型', async () => {
  const literal = '\n"); throw new Error(); //';
  const source = checker('return typeof fetch === "undefined" && typeof process === "undefined" && input === actual;');
  assert.equal(await checkSample(source, literal, '', literal), true);
  await assert.rejects(checkSample(checker('while (true) {}'), '', '', '', 20), /超时/);
  await assert.rejects(checkSample(checker('return 1;'), '', '', ''), /结果格式/);
  await assert.rejects(checkSample(source, '', '', 'a'.repeat(1048577)), /过大/);
  await assert.rejects(checkSample('return true;', '', '', ''), /程序格式/);
});

test('抓取自检拒绝无效题型、恒定结果与多余输出，样例说明翻译不影响指纹', async () => {
  const problem = { statementMd: 'test', samples: [{ input: '1', output: '2' }] };
  const fingerprint = judgeFingerprint(problem);
  await assert.rejects(validateJudge(problem, { type: 'other' }), /题型/);
  await assert.rejects(validateJudge(problem, { type: 'special', source: checker('return true;') }), /额外输出/);
  await assert.rejects(validateJudge(problem, { type: 'program', source: checker('return false;') }), /必须说明原因/);
  await assert.rejects(validateJudge(problem, { type: 'program', source: checker('return actual === expected || "答案错误";') }), /具体/);
  await assert.rejects(validateJudge(problem, { type: 'program', source: checker('return actual === expected || "必须输出一个整数";') }), /注释/);
  await assert.rejects(validateJudge({}, { type: 'program', source: checker('return true;') }), /空输出/);
  assert.deepEqual(await validateJudge(problem, { type: 'traditional' }), { type: 'traditional', fingerprint });
  problem.samples[0].noteZh = '说明';
  assert.equal(judgeFingerprint(problem), fingerprint);
  problem.samples[0].output = '3';
  assert.notEqual(judgeFingerprint(problem), fingerprint);
});

test('检验接受的不同输出计入通过并保留文本差异，失败展示具体原因', async () => {
  const result = { verdict: 'WA', actual: 'agminopr', expected: 'pirnogma' };
  const accepted = checkedResult(result, { status: '通过' });
  assert.equal(accepted.verdict, 'AC');
  assert.ok(isAlternative(accepted));
  assert.equal(result.verdict, 'WA');
  assert.equal(isAlternative(checkedResult({ verdict: 'AC' }, { status: '通过' })), false);
  for (const status of ['检验失败', '跳过', '检验超时']) assert.equal(checkedResult(result, { status }).verdict, 'WA');
  const problem = loadProblem('atcoder', 'abc488_b');
  const rejection = await checkSampleDetailed(problem.judge.source, 'programming', result.expected, 'agminopra');
  assert.equal(rejection.passed, false);
  assert.match(rejection.reason, /重复|长度/);
  const failed = checkedResult(result, { status: '未通过', reason: rejection.reason });
  assert.equal(failed.verdict, 'WA');
  assert.equal(failed.checkerReason, rejection.reason);
});

test('真实检查器接受不同的合法答案，拒绝错误答案和非法数字', async () => {
  for (const [platform, id, answer, invalid] of [
    ['atcoder', 'abc488_b', 'agminopr', ['agminopra', 'agminop']],
    ['nowcoder', 'nc142934ph', '1.50015', ['1.51', 'NaN', 'Infinity']],
    ['atcoder', 'abc487_d', '2\n1 0\n0 1', ['2\n1 0\n1 0']],
    ['luogu', 'p18094', output => output.replace('0 4', '4 0'), ['-1']],
    ['luogu', 'p18099', '1\n1\n3\n010\n6\n001100', ['1\n1\n1\n1\n1\n1']],
    ['codeforces', '2295c', output => output.replace('-----', '+++++'), ['+++++']],
  ]) {
    const problem = loadProblem(platform, id);
    const { input, output } = problem.samples[0];
    const actual = typeof answer === 'function' ? answer(output) : answer;
    assert.notEqual(actual.trim(), output.trim(), id);
    assert.deepEqual(await validateJudge(problem, problem.judge), problem.judge, id);
    assert.equal(await checkSample(problem.judge.source, input, output, actual), true, id);
    for (const wrong of invalid) assert.equal(await checkSample(problem.judge.source, input, output, wrong), false, id);
  }
});

test('ARC234 C 纯输出用例执行构造，区分有效解与题面的格式示例', async () => {
  const { judge } = loadProblem('atcoder', 'arc234_c');
  assert.equal(judge.outputOnly, true);
  const operations = [
    '^ 4 1', '- 3 1 2', '^ 3 3', '- 3 3 2', '- 1 4 3', '- 1 1 2', '- 3 1 2', '- 3 3 2', '- 2 1 3', '^ 2 2', '^ 3 4',
    ...Array(1000).fill(['- 3 3 1', '- 1 1 2']).flat(), '^ 1 4', '- 3 1 3', '- 4 4 3', '^ 3 3', '^ 4 4', '- 1 3 4',
  ];
  assert.equal(await checkSample(judge.source, '', '', [operations.length, ...operations].join('\n'), 10000), true);
  assert.equal(await checkSample(judge.source, '', '', '4\n^ 3 1\n^ 4 3\n- 4 4 3\n- 4 4 3'), false);
});
