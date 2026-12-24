import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderRich } from '../lib/render.js';

/** AtCoder 输入/输出格式块（原站 <pre><var>）与译文双重转义公式的渲染。 */

const tokens = (html) => [...html.matchAll(/data-display="0">\$([\s\S]*?)\$<\/code>/g)].map((m) => m[1]);

test('格式块：\\vdots / 下标 / \\mathrm 变成 KaTeX token', () => {
  const html = renderRich('```\nT\n\\mathrm{case}_1\n\\vdots\n\\mathrm{case}_T\n```');
  assert.match(html, /tex-format/);
  assert.deepEqual(tokens(html), ['T', '\\mathrm{case}_1', '\\vdots', '\\mathrm{case}_T']);
});

test('格式块：变量间空格保留，普通单词与省略号不进 KaTeX', () => {
  const html = renderRich('```\nn m swapLR\na_1 ... a_n\n```');
  assert.deepEqual(tokens(html), ['n', 'm', 'a_1', 'a_n']);
  assert.match(html, /swapLR/);
});

test('格式块：多字母底数改正体，A _ 1 收紧，\\cdotsc_ 补空格', () => {
  assert.deepEqual(tokens(renderRich('```\nQuery_1\n```')), ['\\mathrm{Query}_1']);
  assert.deepEqual(tokens(renderRich('```\nA _ 1 A _ 2\n```')), ['A_1', 'A_2']);
  assert.deepEqual(tokens(renderRich('```\nc_{1,1}\\cdotsc_{1,W}\n```')), ['c_{1,1}\\cdots', 'c_{1,W}']);
});

test('代码/伪代码与带语言的代码块保持原样', () => {
  for (const md of [
    '```\nprint "? {0}".format(a_1)\n```',
    '```\nfor a_1=1..n\n```',
    '```\nInput: N segments [L_1: R_1]\n```',
    '```cpp\nint a_1;\n```',
    '```\n3\n1 2 3\n```',
  ]) assert.doesNotMatch(renderRich(md), /zs-math/, md);
});

test('译文双重转义 $\\\\mathrm{case}_i$ 还原为单反斜杠，\\begin 环境内 \\\\ 换行不动', () => {
  assert.deepEqual(tokens(renderRich('其中 $\\\\mathrm{case}_i$ 表示')), ['\\mathrm{case}_i']);
  assert.deepEqual(tokens(renderRich('$1\\\\le N \\\\le 10$')), ['1\\le N \\le 10']);
  assert.match(renderRich('$\\begin{cases}1\\\\x\\end{cases}$'), /1\\\\x/);
});

test('围栏代码块支持 ~~~ 与多反引号定界符，语言只取首个词且不残留闭合反引号', () => {
  const tilde = renderRich('~~~cpp\nint a_1 = 1;\n~~~');
  assert.match(tilde, /<pre class="code-block" data-lang="cpp"><code>int a_1 = 1;<\/code><\/pre>/);
  assert.doesNotMatch(tilde, /zs-math/);

  const tildeFormat = renderRich('~~~\nQuery_1\n~~~');
  assert.match(tildeFormat, /tex-format/);
  assert.deepEqual(tokens(tildeFormat), ['\\mathrm{Query}_1']);

  const four = renderRich('````md\n# a_1 $x$\n````');
  assert.match(four, /<pre class="code-block" data-lang="md"><code># a_1 \$x\$<\/code><\/pre>/);
  assert.doesNotMatch(four, /zs-math/);
});

test('缩进代码块与原始 <pre>/<code> 不被数学/下标抢救改写', () => {
  const indented = renderRich('    for (int a_1 = 0; a_1 < n; a_1++) {}\n    $a$');
  assert.match(indented, /<pre><code>for \(int a_1 = 0; a_1 &lt; n; a_1\+\+\) \{\}\n\$a\$\n<\/code><\/pre>/);
  assert.doesNotMatch(indented, /zs-math/);

  const rawPre = renderRich('<pre>x_1 $a$ b_2</pre>');
  assert.equal(rawPre.trim(), '<pre>x_1 $a$ b_2</pre>');

  const rawCode = renderRich('<code>a_1 $x$ *em*</code>');
  assert.equal(rawCode.trim(), '<p><code>a_1 $x$ *em*</code></p>');
});

test('行内代码用任意长度反引号定界，不产生嵌套 code，内部不抢救下标', () => {
  const nested = renderRich('code: ``x_1 $a$ b_2``.');
  assert.equal(nested.trim(), '<p>code: <code class="inline-code">x_1 $a$ b_2</code>.</p>');
  assert.doesNotMatch(nested, /<code><code|<code class="zs-math"/);

  const latex = renderRich('`\\texttt{x_1}`');
  assert.match(latex, /<code class="inline-code">\\texttt\{x_1\}<\/code>/);
  assert.doesNotMatch(latex, /zs-math|<code><code/);
});

test('代码块不再被空段落包裹，空行与前后文本保持正常', () => {
  const html = renderRich('text\n\n```cpp\nint x_1 = 1;\n```\n\nafter');
  assert.doesNotMatch(html, /<p><\/p>/);
  assert.match(html, /<p>text<\/p>\n<pre class="code-block" data-lang="cpp"><code>int x_1 = 1;<\/code><\/pre>\n<p>after<\/p>/);
});

test('blockquote 内的围栏代码块保持引用层级且隔离公式', () => {
  const html = renderRich('> ```cpp\n> int a_1 = 1;\n> ```');
  assert.match(html, /<blockquote>[\s\S]*<pre class="code-block" data-lang="cpp"><code>int a_1 = 1;<\/code><\/pre>[\s\S]*<\/blockquote>/);
  assert.doesNotMatch(html, /zs-math/);
});
