import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildPdfFormatMessages,
  isPdfProblem,
  locateProblemPages,
  needsPdfFormat,
  normalizeSvgBlock,
  PDF_FORMAT_SYSTEM,
  validateFormattedPdfResult,
} from '../lib/pdf-format.mjs';
import { llmConfig, pdfFormatLlmConfig } from '../scripts/lib/llm.mjs';

test('isPdfProblem 与 needsPdfFormat 准确识别 PDF 题目状态', () => {
  assert.equal(isPdfProblem({ statementFormat: 'pdf' }), true);
  assert.equal(isPdfProblem({ statementPdf: 'https://codeforces.com/gym/104076/problem/D' }), true);
  assert.equal(isPdfProblem({ statementFormat: 'html' }), false);

  assert.equal(
    needsPdfFormat({ statementFormat: 'pdf', statementMd: 'raw text', statementPdf: 'https://x/a.pdf' }),
    true,
  );
  assert.equal(
    needsPdfFormat({
      statementFormat: 'pdf',
      statementMd: 'formatted',
      pdfFormattedAt: '2026-12-01T00:00:00Z',
    }),
    false,
  );
  assert.equal(
    needsPdfFormat({ statementFormat: 'pdf', statementMd: 'x', reuseOf: '1000A' }),
    false,
  );
});

test('normalizeSvgBlock 剥离危险标签与事件并压缩内部空行', () => {
  const dirty = `<?xml version="1.0"?>
  <!DOCTYPE svg>
  <!-- comment -->
  <svg viewBox="0 0 200 100" onload="alert(1)" style="background:red">
    <script>alert(2)</script>
    <foreignObject><div>x</div></foreignObject>
    <image href="https://evil.com/a.png" />

    <line x1="10" y1="10" x2="190" y2="10" stroke="currentColor" onclick="bad()" />

    <text x="20" y="40" fill="currentColor">Hello</text>
    <a href="javascript:alert(3)"><circle cx="50" cy="50" r="5"/></a>
    <use href="#arrow"/>
  </svg>`;
  const cleaned = normalizeSvgBlock(dirty);
  assert.ok(cleaned);
  assert.match(cleaned, /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.doesNotMatch(cleaned, /<script|<foreignObject|<image|onload|onclick|javascript:|style=/i);
  assert.match(cleaned, /<use href="#arrow"\/>/);
  assert.equal(cleaned.includes('\n\n'), false);
});

test('locateProblemPages 在整场题册 PDF 中精准定位目标题目页码', () => {
  const pages = Array.from({ length: 18 }, (_, i) => `Page ${i + 1} of 18\nSome text`);
  pages[4] = 'Problem D. Frozen Scoreboard\nTime limit: 2 seconds\nPage 5 of 18';
  pages[5] = 'Input\nOutput\nPage 6 of 18';
  pages[6] = 'Problem E. Another Problem\nTime limit: 1 second\nPage 7 of 18';
  pages[17] = 'Problem M. Best Carry Player\nTime limit: 1 second\nPage 18 of 18';

  assert.deepEqual(
    locateProblemPages(pages, { index: 'M', title: 'Best Carry Player', maxPages: 6 }),
    { firstPage: 18, lastPage: 18 },
  );
  assert.deepEqual(
    locateProblemPages(pages, { index: 'D', title: 'Frozen Scoreboard', maxPages: 6 }),
    { firstPage: 5, lastPage: 6 },
  );
});

test('buildPdfFormatMessages 根据是否附带截图构造多模态或纯文本消息', () => {
  const textOnly = buildPdfFormatMessages({
    title: 'Best Carry Player',
    index: 'M',
    contestTitle: '2022 ICPC Jinan',
    rawText: 'Prof. Pang is given n numbers',
    pageImages: [],
  });
  assert.equal(textOnly[0].content, PDF_FORMAT_SYSTEM);
  assert.equal(typeof textOnly[1].content, 'string');

  const multimodal = buildPdfFormatMessages({
    title: 'Best Carry Player',
    index: 'M',
    rawText: 'Prof. Pang is given n numbers',
    pageImages: ['data:image/png;base64,AAAA'],
  });
  assert.ok(Array.isArray(multimodal[1].content));
  assert.equal(multimodal[1].content[0].type, 'text');
  assert.equal(multimodal[1].content[1].type, 'image_url');
  assert.equal(multimodal[1].content[1].image_url.url, 'data:image/png;base64,AAAA');
});

test('validateFormattedPdfResult 校验结构、SVG 闭合及样例规范化', () => {
  const res = validateFormattedPdfResult(
    {
      title: 'Best Carry Player',
      timeLimitMs: 1000,
      memoryLimitMb: 512,
      statementMd:
        'Prof. Pang is given $n$ numbers.\n<svg viewBox="0 0 120 60"><rect x="1" y="1" width="20" height="20" stroke="currentColor" fill="none"/></svg>\n## Input\nFirst line $T$.',
      samples: [{ input: '1\n1\n12345\n', output: '0\n' }],
      hasFigures: true,
    },
    { fallbackTitle: 'Fallback', prevStatementMd: 'short' },
  );
  assert.equal(res.title, 'Best Carry Player');
  assert.equal(res.timeLimitMs, 1000);
  assert.equal(res.memoryLimitMb, 512);
  assert.equal(res.samples.length, 1);
  assert.equal(res.hasFigures, true);
  assert.match(res.statementMd, /\n\n<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);

  assert.throws(
    () =>
      validateFormattedPdfResult({
        statementMd: 'Broken <svg viewBox="0 0 10 10"><rect />',
      }),
    /unbalanced <svg>/,
  );
});

test('llmConfig 与 pdfFormatLlmConfig 允许本机端点免密访问且远端必须提供密钥', () => {
  const saved = { ...process.env };
  try {
    process.env.TRANSLATE_BASE_URL = 'http://127.0.0.1:3425/v1';
    process.env.TRANSLATE_API_KEY = '';
    process.env.TRANSLATE_MODEL = 'auto/gpt-6.1-sol';
    delete process.env.PDF_FORMAT_BASE_URL;
    delete process.env.PDF_FORMAT_API_KEY;

    assert.deepEqual(llmConfig(), {
      baseUrl: 'http://127.0.0.1:3425/v1',
      apiKey: '',
      model: 'auto/gpt-6.1-sol',
    });
    assert.deepEqual(pdfFormatLlmConfig(), {
      baseUrl: 'http://127.0.0.1:3425/v1',
      apiKey: '',
      model: 'auto/gpt-6.1-sol',
    });

    process.env.TRANSLATE_BASE_URL = 'https://api.example.com/v1';
    assert.equal(llmConfig(), null);
    assert.equal(pdfFormatLlmConfig(), null);
  } finally {
    process.env = saved;
  }
});
