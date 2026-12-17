import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CHAT_CODE_FOLD,
  codeFoldPlan,
  countCodeLines,
  decodeCodeEntities,
  foldCodeBlocksInHtml,
  foldExpandLabel,
  foldLanguageLabel,
  foldLanguageOf,
} from '../lib/chat-code-fold.mjs';

const cppLines = (n) => Array.from({ length: n }, (_, i) => `int a${i};`).join('\n');
const htmlLines = (n) => Array.from({ length: n }, (_, i) => `<div>${i}</div>`).join('\n');

test('foldLanguageOf 归一化 HTML 与 C++ 语言名，其它语言不参与折叠', () => {
  for (const lang of ['html', 'HTML', 'htm', 'xhtml']) assert.equal(foldLanguageOf(lang), 'html');
  for (const lang of ['cpp', 'c++', 'C++', 'cc', 'cxx', 'cpp17']) assert.equal(foldLanguageOf(lang), 'cpp');
  for (const lang of ['py', 'python', 'javascript', 'text', '', null, undefined]) {
    assert.equal(foldLanguageOf(lang), null);
  }
  assert.equal(foldLanguageLabel('html'), 'HTML');
  assert.equal(foldLanguageLabel('c++'), 'C++');
  assert.equal(foldLanguageLabel('python'), '');
});

test('countCodeLines 忽略末尾换行但保留中间空行', () => {
  assert.equal(countCodeLines(''), 0);
  assert.equal(countCodeLines('a'), 1);
  assert.equal(countCodeLines('a\n'), 1);
  assert.equal(countCodeLines('a\r\nb\r\n'), 2);
  assert.equal(countCodeLines('a\n\nb'), 3);
});

test('codeFoldPlan 只在超过阈值时折叠：HTML 10 行、C++ 100 行，预览 5 行', () => {
  assert.equal(CHAT_CODE_FOLD.preview, 5);

  assert.equal(codeFoldPlan('python', cppLines(200)), null);

  const htmlAtLimit = codeFoldPlan('html', htmlLines(10));
  assert.equal(htmlAtLimit.foldable, false);
  assert.equal(htmlAtLimit.hidden, 0);

  const htmlOver = codeFoldPlan('html', htmlLines(11));
  assert.equal(htmlOver.foldable, true);
  assert.equal(htmlOver.total, 11);
  assert.equal(htmlOver.hidden, 6);

  const cppAtLimit = codeFoldPlan('cpp', cppLines(100));
  assert.equal(cppAtLimit.foldable, false);

  const cppOver = codeFoldPlan('c++', cppLines(101));
  assert.equal(cppOver.foldable, true);
  assert.equal(cppOver.label, 'C++');
  assert.equal(cppOver.hidden, 96);
});

test('foldExpandLabel 给出总行数与折叠行数', () => {
  assert.equal(foldExpandLabel(codeFoldPlan('html', htmlLines(3))), '');
  assert.equal(
    foldExpandLabel(codeFoldPlan('html', htmlLines(12))),
    '展开全部 12 行（已折叠 7 行）',
  );
});

test('decodeCodeEntities 还原 renderRich 对代码文本的实体转义', () => {
  assert.equal(decodeCodeEntities('&lt;div&gt; &amp; &quot;x&quot;'), '<div> & "x"');
});

test('foldCodeBlocksInHtml 折叠超阈值代码块，展开状态按 key 输出完整代码', () => {
  const html = [
    '<p>网页：</p>',
    `<pre class="code-block" data-lang="html"><code>${htmlLines(12)
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')}</code></pre>`,
    '<p>短代码：</p>',
    '<pre class="code-block" data-lang="cpp"><code>int main(){}</code></pre>',
  ].join('');

  const collapsed = foldCodeBlocksInHtml(html, { keyPrefix: '3/' });
  assert.match(collapsed, /data-fold-key="3\/0"/);
  assert.match(collapsed, /aria-expanded="false"/);
  assert.match(collapsed, /展开全部 12 行（已折叠 7 行）/);
  // 折叠时只保留前 5 行
  const body = collapsed.split('<pre class="code-block" data-lang="html"><code>')[1].split('</code>')[0];
  assert.equal(body.split('\n').length, 5);
  // 未超过阈值的 C++ 代码块原样保留，不生成折叠框
  assert.equal(collapsed.match(/chat-code-fold-toggle/g).length, 1);
  assert.match(collapsed, /<pre class="code-block" data-lang="cpp"><code>int main\(\)\{\}<\/code><\/pre>/);

  const expanded = foldCodeBlocksInHtml(html, { keyPrefix: '3/', expanded: ['3/0'] });
  assert.match(expanded, /aria-expanded="true"/);
  assert.match(expanded, /收起，仅显示前 5 行/);
  const fullBody = expanded.split('<pre class="code-block" data-lang="html"><code>')[1].split('</code>')[0];
  assert.equal(fullBody.split('\n').length, 12);
});

test('foldCodeBlocksInHtml 忽略非代码块 HTML 与无 data-lang 的普通 pre', () => {
  const html = '<table><tr><td>x</td></tr></table><pre class="code-block"><code>a\nb</code></pre>';
  assert.equal(foldCodeBlocksInHtml(html), html);
  assert.equal(foldCodeBlocksInHtml(''), '');
  assert.equal(foldCodeBlocksInHtml(null), '');
});
