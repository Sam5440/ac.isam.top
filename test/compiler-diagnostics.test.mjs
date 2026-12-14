import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const self = {};
const source = readFileSync(new URL('../public/compiler-js/bridge.js', import.meta.url), 'utf8');
runInNewContext(source, { self, TextEncoder });
const { createClangApi, syntaxCheck, codeComplete, runCases } = self.CPBridge;
const input = 'editor.cc';

function compiler() {
  const calls = [];
  const messages = [];
  class MemFS {}
  class APIClass {
    constructor(options) {
      this.memfs = new MemFS();
      this.options = options;
      this.clangCommonArgs = [];
    }
    getModule() { return {}; }
    async run(module, ...args) {
      calls.push(args);
      if (args.includes('-emit-pch')) return;
      this.options.hostWrite(this.output ?? '');
      if (this.fail) throw Object.assign(new Error('clang exit'), { code: 1 });
    }
    async compile() { await this.run({}); }
  }
  const bundle = createClangApi({ APIClass, MemFS, hostWrite: (text) => messages.push(text) });
  return { bundle, api: bundle.api, calls, messages };
}

test('检查与运行共用 UTF-16 零基列和标识符范围，原始日志保留 clang 字节列', async () => {
  const { bundle, api, messages } = compiler();
  const prefix = 'int main(){ /*中文🐱*/ ';
  const contents = `\r\n${prefix}missing=1; }`;
  const byteCol = Buffer.byteLength(prefix) + 1;
  api.output = `\x1b[1m/${input}:2:${byteCol}: \x1b[0merror: unknown name\n`;
  api.fail = true;
  const { diagnostics, all } = await syntaxCheck(bundle, { input, contents });
  assert.equal(all[0].col, byteCol);
  assert.equal(diagnostics[0].col, prefix.length);
  assert.equal(diagnostics[0].endCol, prefix.length + 'missing'.length);
  assert.equal(messages.length, 0);
  await assert.rejects(runCases(bundle, { input, contents }), (error) => {
    assert.deepEqual(error.diagnostics, diagnostics);
    assert.equal(error.message, `2:${prefix.length + 1} unknown name`);
    return true;
  });
  assert.equal(messages.length, 1);
});

test('标准库模板错误回到实例化位置，纯头文件或无位置的错误也不显示检查通过', async () => {
  const { bundle, api } = compiler();
  const contents = '\nvector<void> broken;';
  const error = '/include/vector.h:99:52: error: cannot form a reference to void';
  api.output = `${error}\n${input}:2:14: note: in instantiation of template class`;
  api.fail = true;
  const { diagnostics, all } = await syntaxCheck(bundle, { input, contents });
  assert.equal(all[1].severity, 'note');
  assert.equal(diagnostics[0].severity, 'error');
  assert.equal(diagnostics[0].line, 2);
  assert.equal(diagnostics[0].col, 13);
  assert.match(diagnostics[0].message, /cannot form a reference/);
  for (api.output of [error, 'fatal error: broken PCH', 'error: invalid standard']) {
    const result = await syntaxCheck(bundle, { input, contents });
    assert.equal(result.diagnostics[0].severity, 'error');
  }
  api.output = 'unexpected compiler failure';
  await assert.rejects(syntaxCheck(bundle, { input, contents }), /clang exit/);
});

test('检查与补全独立重置日志，先前请求截断不影响新诊断', async () => {
  const { bundle, api, calls } = compiler();
  bundle.log.truncated = true;
  bundle.log.text = 'old log';
  api.output = `${input}:1:1: error: unknown identifier`;
  const { diagnostics } = await syntaxCheck(bundle, { input, contents: 'broken' });
  assert.equal(diagnostics.length, 1);
  assert.ok(calls[0].includes('-fsyntax-only'));
  assert.equal(calls[0][calls[0].lastIndexOf('-ferror-limit') + 1], '100');
  api.output = '';
  assert.equal((await syntaxCheck(bundle, { input, contents: '' })).diagnostics.length, 0);
  assert.equal(bundle.log.text, '');
});

test('只为文件开头的真实万能头构建 PCH，同标准检查与补全复用', async () => {
  const { bundle, calls } = compiler();
  const include = '#include <bits/stdc++.h>';
  for (const contents of [
    `// ${include}\nint main(){}`, `/* ${include} */`, `#if 0\n${include}\n#endif`,
    `#define NDEBUG\n${include}`, `const char* text = "${include}";`, 'int main(){}',
  ]) {
    await syntaxCheck(bundle, { input, contents });
  }
  assert.ok(calls.every((args) => !args.includes('-emit-pch') && !args.includes('-include-pch')));
  const contents = `/* 注释 */\n// code\n  ${include}\n`;
  await syntaxCheck(bundle, { input, contents });
  await codeComplete(bundle, { input, contents, line: 4, col: 1 });
  assert.equal(calls.filter((args) => args.includes('-emit-pch')).length, 1);
  assert.equal(calls.filter((args) => args.includes('-include-pch')).length, 2);
});

test('成员补全使用 UTF-8 光标列，重载去重并在截断前优先保留源码符号', async () => {
  const { bundle, api, calls } = compiler();
  const prefix = '/*中文🐱*/ obj.';
  const contents = `struct Obj { int myValue; };\r\n${prefix}`;
  api.output = [
    ...Array.from({ length: 130 }, (_, index) => `COMPLETION: method : method(${index})`),
    ...Array.from({ length: 130 }, (_, index) => `COMPLETION: name${index} : name${index}`),
    'COMPLETION: myValue : [#int#]myValue',
  ].join('\n');
  const items = await codeComplete(bundle, { input, contents, line: 2, col: prefix.length + 1 });
  assert.ok(calls[0].includes(`${input}:2:${Buffer.byteLength(prefix) + 1}`));
  assert.equal(items.length, 120);
  assert.equal(items[0].name, 'myValue');
  assert.equal(items.filter((item) => item.name === 'method').length, 1);
});

test('Python 编译检查捕获循环外 break，区分字节与字符列，且不执行用户代码', (context) => {
  const worker = readFileSync(new URL('../public/compiler-js/py-worker.js', import.meta.url), 'utf8');
  const setup = runInNewContext(`${worker}\nLINT_SETUP`, { self: { fetch() {} } });
  const cases = ['value = "🐱"; break', '中文变量 = 42; test error', 'return 42', 'await work()', 'raise RuntimeError()'];
  const script = `${setup}\nimport sys\nfor code in json.load(sys.stdin): print(_ys_lint(code))`;
  const result = spawnSync('python3', ['-I', '-c', script], { input: JSON.stringify(cases), encoding: 'utf8' });
  if (result.error?.code === 'ENOENT') return context.skip('本机没有 python3');
  assert.equal(result.status, 0, result.stderr);
  const diagnostics = result.stdout.trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(diagnostics[0][0].col, cases[0].indexOf('break'));
  assert.equal(diagnostics[1][0].col, cases[1].indexOf('error'));
  assert.match(diagnostics[2][0].message, /outside function/);
  assert.deepEqual(diagnostics.slice(3), [[], []]);
});
