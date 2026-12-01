import test from 'node:test';
import assert from 'node:assert/strict';

import { dedupVisuals, extractVisualKeys } from '../lib/img-dedup.js';
import { renderRich, sanitizeRichHtml } from '../lib/render.js';
import { pairSegments, splitBlocks } from '../lib/statement-segments.js';

const SAMPLE_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 120">',
  '  <defs><marker id="arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0 L10 5 L0 10 z" fill="currentColor"/></marker></defs>',
  '  <line x1="20" y1="60" x2="200" y2="60" stroke="currentColor" stroke-width="2" marker-end="url(#arr)"/>',
  '  <text x="110" y="45" text-anchor="middle" fill="currentColor">a<tspan dy="3" font-size="10">i</tspan></text>',
  '</svg>',
].join('\n');

test('renderRich 保留静态 SVG 配图并包裹为 figure.stmt-svg，同时拦截危险元素', () => {
  const md = `第一段 $a_i$。\n\n${SAMPLE_SVG}\n\n第二段结束。`;
  const html = renderRich(md, { translation: true });
  assert.match(html, /<figure class="stmt-svg"><svg\b/);
  assert.match(html, /viewBox="0 0 240 120"/);
  assert.match(html, /marker-end="url\(#arr\)"/);
  assert.match(html, /<tspan dy="3" font-size="10">i<\/tspan>/);
  // SVG 内部文本不应被包裹为 data-zh-prose
  assert.doesNotMatch(html, /<svg\b[^>]*>(?:(?!<\/svg>)[\s\S])*data-zh-prose/);

  const xssSvg = sanitizeRichHtml(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" onload="alert(1)"><script>alert(2)</script><foreignObject><b>x</b></foreignObject><path d="M0 0 L5 5" stroke="url(https://evil.com/x)" fill="currentColor"/></svg>',
  );
  assert.doesNotMatch(xssSvg, /onload|<script|<foreignObject|evil\.com/i);
  assert.match(xssSvg, /fill="currentColor"/);
});

test('splitBlocks 与 pairSegments 保持多行 SVG 完整并正确对齐中英段落', () => {
  const svgWithTwoLines = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50">\n<rect x="2" y="2" width="20" height="20" fill="none" stroke="currentColor"/>\n</svg>';
  const en = `Intro paragraph.\n\n${svgWithTwoLines}\n\n## Input\n\nOne integer $n$.`;
  const zh = `简介段落。\n\n${svgWithTwoLines}\n\n## 输入格式\n\n一个整数 $n$。`;

  const blocks = splitBlocks(en);
  assert.equal(blocks.length, 4);
  assert.ok(blocks[1].startsWith('<svg'));
  assert.ok(blocks[1].endsWith('</svg>'));

  const segs = pairSegments(en, zh);
  assert.equal(segs.length, 4);
  assert.equal(segs[0].zh, '简介段落。');
  assert.equal(segs[3].zh, '一个整数 $n$。');
});

test('extractVisualKeys 与 dedupVisuals 对照模式下去重相同 SVG（含 figure 外壳）', () => {
  const enHtml = renderRich(`Text\n\n${SAMPLE_SVG}`);
  const zhHtml = renderRich(`中文说明\n\n${SAMPLE_SVG}`, { translation: true });
  const keys = extractVisualKeys(enHtml);
  assert.equal(keys.size, 1);

  const deduped = dedupVisuals(zhHtml, keys);
  assert.doesNotMatch(deduped, /<svg\b/);
  assert.doesNotMatch(deduped, /<figure class="stmt-svg">/);
  assert.match(deduped, /中文说明/);
});
