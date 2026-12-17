import assert from 'node:assert/strict';
import test from 'node:test';

import {
  artifactDownloadName,
  buildStandaloneHtmlDoc,
  htmlDocumentTitle,
  sanitizeArtifactFileName,
} from '../lib/chat-html-window.mjs';

test('sanitizeArtifactFileName 去掉路径与保留字符并保留中文', () => {
  assert.equal(sanitizeArtifactFileName('贪吃蛇 演示'), '贪吃蛇-演示');
  assert.equal(sanitizeArtifactFileName('a/b\\c:d*e?f"g<h>i|j'), 'a-b-c-d-e-f-g-h-i-j');
  assert.equal(sanitizeArtifactFileName('  ..隐藏.. '), '隐藏');
  assert.equal(sanitizeArtifactFileName(''), 'ai-preview');
  assert.equal(sanitizeArtifactFileName(null, 'demo'), 'demo');
  assert.ok(sanitizeArtifactFileName('长'.repeat(120)).length <= 60);
});

test('htmlDocumentTitle 取文档 <title>，缺失时回退', () => {
  assert.equal(htmlDocumentTitle('<html><head><title> 我的 页面 </title></head></html>'), '我的 页面');
  assert.equal(htmlDocumentTitle('<div>片段</div>', 'AI 生成的网页'), 'AI 生成的网页');
  assert.equal(htmlDocumentTitle(null, 'fallback'), 'fallback');
});

test('buildStandaloneHtmlDoc 给片段补全文档骨架并跟随亮暗主题', () => {
  const light = buildStandaloneHtmlDoc('<div id="app">hi</div>');
  assert.match(light, /^<!doctype html>/);
  assert.match(light, /<meta charset="utf-8">/);
  assert.match(light, /color-scheme: light/);
  assert.match(light, /background: #ffffff/);
  assert.match(light, /<div id="app">hi<\/div>/);

  const dark = buildStandaloneHtmlDoc('<div>hi</div>', { dark: true });
  assert.match(dark, /color-scheme: dark/);
  assert.match(dark, /background: #0f1117/);

  const titled = buildStandaloneHtmlDoc('<p>x</p>', { title: '演示' });
  assert.match(titled, /<title>演示<\/title>/);
  const escapedTitle = buildStandaloneHtmlDoc('<p>x</p>', { title: '<b>x</b>' });
  assert.match(escapedTitle, /<title>bx\/b<\/title>/);
});

test('buildStandaloneHtmlDoc 保留完整文档并注入主题基础样式', () => {
  const doc = '<!doctype html>\n<html><head><title>t</title></head><body><p>x</p></body></html>';
  const out = buildStandaloneHtmlDoc(doc, { dark: true });
  assert.match(out, /<head>[\s\S]*<style data-ac-chat-preview/);
  assert.match(out, /<title>t<\/title>/);
  assert.match(out, /<p>x<\/p>/);
  // 只注入一份，不重复包裹 body
  assert.equal(out.match(/<body/g).length, 1);
  assert.equal(out.match(/data-ac-chat-preview/g).length, 1);

  const headless = buildStandaloneHtmlDoc('<html><body>x</body></html>');
  assert.match(headless, /<html>\s*<head>/);
  assert.match(headless, /data-ac-chat-preview/);
});

test('artifactDownloadName 生成 <标题>.html', () => {
  assert.equal(
    artifactDownloadName('<html><head><title>贪吃蛇 游戏</title></head></html>'),
    '贪吃蛇-游戏.html',
  );
  assert.equal(artifactDownloadName('<div>x</div>'), 'ai-preview.html');
  assert.equal(artifactDownloadName('<div>x</div>', 'demo'), 'demo.html');
});
