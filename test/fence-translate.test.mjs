import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { translateStatement } from '../scripts/lib/llm.mjs';
import { pLimit } from '../scripts/lib/util.mjs';

import {
  countProseFences,
  isProseFence,
  readProseFences,
  restoreProseFences,
  wrapProseFences,
  writeProseFences,
} from '../lib/fence-translate.mjs';

const NC = [
  '## 题目描述',
  '',
  '```',
  'Fatigued by the endless toils of farming, Farmer John has decided',
  'to try his hand in the MP3 player market with the new iCow.',
  '```',
  '',
  '## 输入格式',
  '',
  '```',
  '* Line 1: Two space-separated integers: N and T',
  '* Lines 2..N+1: Line i+1 contains a single integer: Ri',
  '```',
].join('\n');

test('isProseFence: 带语言标记 / 含代码特征 / 太短 → 不解包', () => {
  assert.equal(isProseFence({ lang: 'cpp', body: 'Farmer John has decided to try his hand in the market' }), false);
  assert.equal(isProseFence({ lang: '', body: 'int main(){ return 0; } some words here' }), false);
  assert.equal(isProseFence({ lang: '', body: 'too short' }), false);
  assert.equal(isProseFence({ lang: '', body: 'Farmer John has decided to try his hand' }), true);
});

test('wrapProseFences: 散文围栏换成标记块，代码围栏原样保留', () => {
  const md = NC + '\n\n```cpp\nint main() { return 0; }\n```\n';
  const { text, blocks } = wrapProseFences(md);
  assert.equal(blocks.length, 2);
  assert.ok(text.includes('[[FENCE_1]]'));
  assert.ok(text.includes('[[/FENCE_2]]'));
  assert.ok(text.includes('```cpp'), '代码围栏必须保留');
  assert.ok(!/```\nFarmer John/.test(text), '散文围栏的 ``` 应被换成标记');
  assert.ok(text.includes('[[FENCE_1]]\nFatigued by'), '正文要留在标记块里');
  assert.equal(countProseFences(md), 2);
});

test('restoreProseFences: 按原结构回填围栏，内容用译文', () => {
  const { blocks } = wrapProseFences(NC);
  const translated = [
    '## 题目描述',
    '',
    '[[FENCE_1]]',
    '农夫约翰厌倦了农活，决定在新 iCow 播放器市场上一试身手。',
    '[[/FENCE_1]]',
    '',
    '## 输入格式',
    '',
    '[[FENCE_2]]',
    '* 第 1 行：两个用空格分隔的整数 N 和 T',
    '[[/FENCE_2]]',
  ].join('\n');
  const { text, missing } = restoreProseFences(translated, blocks);
  assert.deepEqual(missing, []);
  assert.ok(text.includes('```\n农夫约翰厌倦了农活'));
  assert.ok(text.includes('```\n* 第 1 行'));
  assert.ok(!text.includes('[[FENCE_'));
});

test('restoreProseFences: 模型弄丢标记时报告 missing（调用方判失败重试）', () => {
  const { blocks } = wrapProseFences(NC);
  const { missing } = restoreProseFences('[[FENCE_1]]\n只有一块\n[[/FENCE_1]]', blocks);
  assert.deepEqual(missing, [2]);
});

test('readProseFences / writeProseFences: 读块与回填分离（供逐块补翻）', () => {
  const { blocks } = wrapProseFences(NC);
  const translated = [
    '[[FENCE_1]]',
    '译文一',
    '[[/FENCE_1]]',
    '[[FENCE_2]]',
    '译文二',
    '[[/FENCE_2]]',
  ].join('\n');
  const { bodies, missing } = readProseFences(translated, blocks);
  assert.deepEqual(missing, []);
  assert.equal(bodies.get(1), '译文一');
  const patched = writeProseFences(translated, blocks, new Map([[2, '补翻的译文']]));
  assert.ok(patched.includes('```\n补翻的译文\n```'));
  assert.ok(patched.includes('```\n译文一\n```'));
});

test('wrapProseFences: 未闭合围栏不吞后续内容', () => {
  const md = '## 题目描述\n\n```\nFarmer John has decided to try his hand here\n';
  const { blocks, text } = wrapProseFences(md);
  assert.equal(blocks.length, 0);
  assert.ok(text.includes('Farmer John'));
});

const mockConfig = { baseUrl: 'https://example.invalid', model: 'mock' };
const statement = { title: 'iCow', statementMd: NC };
const untranslated = JSON.stringify({ titleZh: '播放器', bodyZh: wrapProseFences(NC).text });

function completion(content) {
  return Response.json({ choices: [{ message: { content } }] });
}

test('多题并发时每题按顺序补译，包含补译在内的请求数不超过外层并发', async (context) => {
  let active = 0;
  let peak = 0;
  const requests = context.mock.method(globalThis, 'fetch', async (url, options) => {
    active++;
    peak = Math.max(peak, active);
    await nextTurn();
    active--;
    const prompt = JSON.parse(options.body).messages.at(-1).content;
    if (prompt.includes('<statement>')) return completion(untranslated);
    return completion(prompt.includes('Fatigued') ? '农夫决定尝试。' : '第一行有两个整数。');
  });
  const limit = pLimit(2);
  const jobs = Array.from({ length: 4 }, () => limit(() => translateStatement(mockConfig, statement)));
  const results = await Promise.all(jobs);
  assert.equal(peak, 2);
  assert.equal(requests.mock.callCount(), 12);
  for (const result of results) {
    assert.match(result.bodyZh, /```\n农夫决定尝试。\n```[\s\S]*```\n第一行有两个整数。\n```/);
  }
});

test('并发为一时补译失败保留原输出，下一块继续翻译', async (context) => {
  const responses = [untranslated, '```\n```', '第一行有两个整数。'];
  context.mock.method(globalThis, 'fetch', async () => completion(responses.shift()));
  const result = await pLimit(1)(() => translateStatement(mockConfig, statement));
  assert.match(result.bodyZh, /Fatigued by/);
  assert.match(result.bodyZh, /第一行有两个整数。/);
  assert.equal(responses.length, 0);
});

test('补译鉴权失败直接通知外层，不再发送后续围栏', async (context) => {
  for (const status of [401, 403]) {
    let calls = 0;
    const requests = context.mock.method(globalThis, 'fetch', async () => {
      calls++;
      return calls === 1 ? completion(untranslated) : new Response('', { status });
    });
    await assert.rejects(translateStatement(mockConfig, statement), new RegExp(`HTTP ${status}`));
    assert.equal(calls, 2);
    requests.mock.restore();
  }
});
