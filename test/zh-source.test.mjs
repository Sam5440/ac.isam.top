import test from 'node:test';
import assert from 'node:assert/strict';

import {
  detectSourceLanguage,
  measureStatementSource,
  NO_TRANSLATION_MODEL,
  OFFICIAL_SOURCE_MODEL,
  stripHeadingLines,
  ZH_RATIO_THRESHOLD,
} from '../lib/zh-source.mjs';

const NC_EN_FENCED = [
  '## 题目描述',
  '',
  '```',
  'Fatigued by the endless toils of farming, Farmer John has decided',
  'to try his hand in the MP3 player market with the new iCow. It is',
  'an MP3 player that stores N songs (1 <= N <= 1,000).',
  '```',
  '',
  '## 输入格式',
  '',
  '```',
  '* Line 1: Two space-separated integers: N and T',
  '* Lines 2..N+1: Line i+1 contains a single integer: Ri',
  '```',
].join('\n');

const NC_ZH_WITH_CODE = [
  '## 题目描述',
  '',
  '恭喜你找到了本场比赛的签到题！只需要复制粘贴以下代码即可 AC：',
  '',
  '```',
  '#include <iostream>',
  'int main(){ std::cout << "hi"; return 0; }',
  '```',
  '',
  '## 输入格式',
  '',
  '```',
  '第一行两个整数 N,L，意义如代码所述。',
  '```',
].join('\n');

test('stripHeadingLines: 只剥标题行，围栏内 #include 不动', () => {
  const md = '# Title\n\n## 输入格式\n\n```\n#include <x>\n# not heading?\n```\n';
  const out = stripHeadingLines(md);
  assert.ok(!out.includes('## 输入格式'));
  assert.ok(!out.includes('# Title'));
  assert.ok(out.includes('#include <x>'));
  // 围栏内以 "# " 开头的行会按标题行剥掉（已知取舍：它不参与占比判定）
  assert.ok(!out.includes('# not heading?'));
});

test('measureStatementSource: 分母是「汉字 + 英文词」，代码标识符不稀释', () => {
  const m = measureStatementSource(NC_ZH_WITH_CODE);
  assert.ok(m.cjk > 20);
  // 若按字母算会被 #include/std::cout 拉到 0.2 以下，按词算仍然很高
  assert.ok(m.ratio > 0.5, `ratio=${m.ratio}`);
  assert.equal(m.kana, 0);
});

test('detectSourceLanguage: 牛客围栏英文散文 → other（必须送翻译）', () => {
  const d = detectSourceLanguage(NC_EN_FENCED);
  assert.equal(d.kind, 'other');
  assert.equal(d.reason, 'latin');
  assert.equal(d.cjk, 0);
});

test('detectSourceLanguage: 中文正文 + 代码围栏 → zh', () => {
  assert.equal(detectSourceLanguage(NC_ZH_WITH_CODE).kind, 'zh');
});

test('detectSourceLanguage: language=zh 直接认官方中文', () => {
  const d = detectSourceLanguage('anything at all, in English here', { language: 'zh' });
  assert.equal(d.kind, 'zh');
  assert.equal(d.reason, 'language');
});

test('detectSourceLanguage: 假名命中排除日文（即使汉字占比很高）', () => {
  const ja = '数字 $N$ が与えられます。 $N$ に $3$ が含まれる場合は YES、それ以外は NO と出力してください。';
  const d = detectSourceLanguage(ja, { language: 'ja' });
  assert.equal(d.kind, 'other');
  assert.equal(d.reason, 'kana');
  assert.ok(d.ratio > ZH_RATIO_THRESHOLD);
});

test('detectSourceLanguage: 纯图片/公式 → neutral；中文标题的纯图片页面 → zh', () => {
  assert.equal(detectSourceLanguage('![image](https://x.test/a.png)').kind, 'neutral');
  assert.equal(detectSourceLanguage('$$a + b = c$$').kind, 'neutral');
  const nc = '## 题目描述\n\n![image](https://x.test/a.png)\n\n## 输入格式\n\n```\n\n```\n';
  const d = detectSourceLanguage(nc);
  assert.equal(d.kind, 'zh');
  assert.equal(d.reason, 'no-prose-chinese-heading');
});

test('detectSourceLanguage: 英文题（含零散中文）不误判', () => {
  const md = '## Problem Statement\n\nGiven $n$ points, find the shortest path.\n\n## Input\n\nOne integer $n$.\n\n说明：无。';
  const d = detectSourceLanguage(md);
  assert.equal(d.kind, 'other');
});

test('稳定标记常量：与存量数据一致', () => {
  assert.equal(OFFICIAL_SOURCE_MODEL, '官方原文');
  assert.equal(NO_TRANSLATION_MODEL, '无需翻译');
});
