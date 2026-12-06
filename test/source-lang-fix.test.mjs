import test from 'node:test';
import assert from 'node:assert/strict';

import { applySourceLanguage } from '../scripts/lib/source-lang-fix.mjs';

const ZH = '## 题目描述\n\n给定两个整数 $a$ 和 $b$，请输出它们的和。输入保证 $1 \\le a,b \\le 10^9$。\n';
const EN = '## Problem Statement\n\nGiven two integers $a$ and $b$, print their sum.\n';
const NEUTRAL = '## Problem Statement\n\n![image](https://x.test/a.png)\n';

const run = (problems) => {
  const saved = [];
  const res = applySourceLanguage(problems, { save: (p) => saved.push(p) });
  return { saved, res };
};

test('applySourceLanguage: 中文原文 → 官方中文（清 translatedAt）', () => {
  const { saved, res } = run([
    { platform: 'nowcoder', id: 'nc1', statementMd: ZH, statementZhMd: null, language: 'en', translatedAt: '2026-01-01T00:00:00Z' },
  ]);
  assert.equal(res.official, 1);
  assert.equal(saved.length, 1);
  const p = saved[0];
  assert.equal(p.language, 'zh');
  assert.equal(p.statementZhMd, ZH);
  assert.equal(p.translateModel, '官方原文');
  assert.equal('translatedAt' in p, false);
});

test('applySourceLanguage: 英文原文不动（交给翻译管线）', () => {
  const { saved, res } = run([{ platform: 'codeforces', id: '1A', statementMd: EN, language: 'en' }]);
  assert.equal(saved.length, 0);
  assert.equal(res.marked.length, 0);
});

test('applySourceLanguage: 纯图片/公式 → 无需翻译，statementZhMd 保持空', () => {
  const { saved, res } = run([
    { platform: 'codeforces', id: '1663A', statementMd: NEUTRAL, language: 'en' },
    { platform: 'codeforces', id: '2095F', statementMd: '$$a + b = c$$', language: 'en' },
  ]);
  assert.equal(res.neutral, 2);
  for (const p of saved) {
    assert.equal(p.translateModel, '无需翻译');
    assert.equal(p.statementZhMd, undefined);
    assert.equal(p.language, 'en');
  }
});

test('applySourceLanguage: 已有译文 / 已标记无需翻译的题跳过（幂等）', () => {
  const { saved } = run([
    { platform: 'nowcoder', id: 'nc2', statementMd: ZH, statementZhMd: '已有译文', language: 'zh' },
    { platform: 'codeforces', id: '1663A', statementMd: NEUTRAL, translateModel: '无需翻译' },
  ]);
  assert.equal(saved.length, 0);
});

test('applySourceLanguage: 牛客围栏英文正文不会被当成中文', () => {
  const fenced = [
    '## 题目描述',
    '',
    '```',
    'Farmer John has decided to try his hand in the MP3 player market',
    'with a new player that stores N songs and plays them in order.',
    '```',
  ].join('\n');
  const { saved } = run([{ platform: 'nowcoder', id: 'nc3', statementMd: fenced, language: 'en' }]);
  assert.equal(saved.length, 0);
});
