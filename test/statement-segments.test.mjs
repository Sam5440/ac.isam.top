/**
 * 题面分段（lib/statement-segments.js）单测：跨空行公式不能被切断。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { pairSegments, splitBlocks } from '../lib/statement-segments.js';

describe('题面块分割', () => {
  test('普通段落按空行切分', () => {
  assert.deepEqual(splitBlocks('a\n\nb\n\nc'), ['a', 'b', 'c']);
  assert.deepEqual(splitBlocks(''), []);
});

  test('跨空行的大公式保持完整（1060h 的交互表）', () => {
  const md = [
    'para one',
    '',
    '$\\begin{array}{|c|c|} \\hline a & b \\\\',
    '',
    '\\hline c & d \\\\',
    '',
    '\\end{array}$',
    '',
    'para two',
  ].join('\n');
  const blocks = splitBlocks(md);
  assert.equal(blocks.length, 3);
  assert.equal(blocks[1].includes('\\begin{array}'), true);
  assert.equal(blocks[1].includes('\\end{array}$'), true);
});

  test('围栏代码块内的空行不切分', () => {
  assert.deepEqual(splitBlocks('x\n\n```\n\ncode\n\n```\n\ny'), [
    'x',
    '```\n\ncode\n\n```',
    'y',
  ]);
});

test('题面分段：忽略转义公式定界符，且保留含空行的 SVG', () => {
  assert.deepEqual(splitBlocks('前文 \\$ 不开始公式\n\n第二段'), ['前文 \\$ 不开始公式', '第二段']);
  const svg = ['<svg viewBox="0 0 1 1">', '<path d="a"/>', '', '<path d="b"/>', '</svg>'].join('\n');
  assert.deepEqual(splitBlocks(['说明', '', svg, '', '尾文'].join('\n')), ['说明', svg, '尾文']);
});
});

describe('题面译文配对', () => {
test('题面分段：中文侧多出纯图片段时保持其它段落一一配对', () => {
  // 题册解析把插图单独成段、英文侧同图被去重 → 块数不等；
  // 旧实现会整篇退化成单段，除首段外全部拿不到译文
  const en = ['intro text', 'answer'];
  const zh = ['中文引入', '![](data:image/webp;base64,AAAA)', '中文答案'];
  assert.deepEqual(pairSegments(en.join('\n\n'), zh.join('\n\n')), [
    { en: 'intro text', zh: '中文引入' },
    { en: 'answer', zh: '中文答案' },
  ]);
});
});

test('题面分段：中英小节标题一致时逐节对齐，并配对无标题引言', () => {
  const en = ['Lead in.', '', '#### Input', '', 'two ints', '', '#### Output', '', 'one int'];
  const zh = ['引言。', '', '#### 输入', '', '两个整数', '', '#### 输出', '', '一个整数'];
  assert.deepEqual(pairSegments(en.join('\n'), zh.join('\n')), [
    { en: 'Lead in.', zh: '引言。' },
    { en: '#### Input', zh: '#### 输入' },
    { en: 'two ints', zh: '两个整数' },
    { en: '#### Output', zh: '#### 输出' },
    { en: 'one int', zh: '一个整数' },
  ]);
});

test('题面分段：多出中文图片后按小节键对齐，缺少对应译文时保留为空', () => {
  assert.deepEqual(pairSegments('lead\n\n#### Input\n\nvalue\n\n#### Output\n\none\n\n#### Notes\n\nmissing', '引言\n\n#### 输出\n\n结果\n\n#### 输入\n\n甲'), [
    { en: 'lead', zh: '引言' },
    { en: '#### Input', zh: '#### 输入' },
    { en: 'value', zh: '甲' },
    { en: '#### Output', zh: '#### 输出' },
    { en: 'one', zh: '结果' },
    { en: '#### Notes', zh: null },
    { en: 'missing', zh: null },
  ]);
  assert.deepEqual(pairSegments('#### Input\n\nvalue\n\n#### Output\n\nresult\n\n#### Notes\n\nmissing', '#### 输入\n\n甲\n\n#### 输出\n\n乙'), [
    { en: '#### Input', zh: '#### 输入' },
    { en: 'value', zh: '甲' },
    { en: '#### Output', zh: '#### 输出' },
    { en: 'result', zh: '乙' },
    { en: '#### Notes', zh: null },
    { en: 'missing', zh: null },
  ]);
  assert.deepEqual(pairSegments('a\n\nb', null), [
    { en: 'a', zh: null },
    { en: 'b', zh: null },
  ]);
});
