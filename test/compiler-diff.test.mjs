import assert from 'node:assert/strict';
import test from 'node:test';

import { judgeCase, normalizeOutput, truncate } from '../lib/compiler/diff.js';

test('输出归一化将换行符统一并忽略行尾空白与文末空行', () => {
  assert.deepEqual(normalizeOutput('a  \r\nb\t\r\n\r\n'), ['a', 'b']);
  assert.deepEqual(normalizeOutput(null), []);
});

test('样例对拍区分行内容不符、少输出和多输出', () => {
  assert.deepEqual(judgeCase('a\nb\n', ' a\nb'), {
    verdict: 'WA',
    diff: { line: 1, expected: 'a', actual: ' a' },
    expected: 'a\nb',
    actual: ' a\nb',
  });
  assert.deepEqual(judgeCase('a\nb', 'a'), {
    verdict: 'WA',
    diff: { line: 2, expected: 'b', actual: '<无输出>' },
    expected: 'a\nb',
    actual: 'a',
  });
  assert.equal(judgeCase('a', 'a\nb').diff.line, 2);
  assert.equal(judgeCase('a  \r\n\r\n', 'a\n').verdict, 'AC');
});

test('行尾空格和制表符归一，但行首空白仍报告差异', () => {
  assert.equal(judgeCase('value \t\r\n', 'value\n').verdict, 'AC');
  assert.deepEqual(judgeCase('value', ' value').diff, { line: 1, expected: 'value', actual: ' value' });
});

test('输出截断保留完整文本、UTF-16 长度提示与零长度边界', () => {
  assert.equal(truncate(null), '');
  assert.equal(truncate('abc', 3), 'abc');
  assert.equal(truncate('abcdef', 3), 'abc\n…（截断，共 6 字符）');
  assert.equal(truncate('abc', 0), '\n…（截断，共 3 字符）');
  assert.equal(truncate('😀x', 2), '😀\n…（截断，共 3 字符）');
});
