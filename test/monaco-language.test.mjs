import test from 'node:test';
import assert from 'node:assert/strict';
import {
  languageCompletions,
  languageHover,
  languageRequest,
  languageSignature,
} from '../lib/compiler/monaco-language.mjs';

const languages = {
  CompletionItemKind: { Method: 0, Function: 1, Field: 3, Variable: 4, Text: 18 },
  CompletionItemInsertTextRule: { InsertAsSnippet: 4 },
};
const range = { startLineNumber: 2, startColumn: 7, endLineNumber: 2, endColumn: 10 };
const editRange = { start: { line: 1, character: 5 }, end: { line: 1, character: 9 } };

test('语义成员保留精确方法、代码片段及 UTF-16 替换位置，移除兜底表的无关项', () => {
  const result = languageCompletions({
    isIncomplete: true,
    items: [{
      label: ' move', kind: 2, detail: 'void', filterText: 'move', sortText: '01',
      documentation: { kind: 'markdown', value: 'Move **x**' },
      textEdit: { newText: 'move(${1:x})', range: editRange }, insertTextFormat: 2,
    }],
  }, languages, range, [{ label: 'push_back' }], true);
  assert.equal(result.incomplete, true);
  assert.equal(result.suggestions.length, 1);
  assert.deepEqual(result.suggestions[0], {
    label: 'move', kind: 0, filterText: 'move', detail: 'void', sortText: '001',
    documentation: { value: 'Move **x**' }, insertText: 'move(${1:x})', insertTextRules: 4,
    range: { ...range, startColumn: 6 },
  });
});

test('普通补全语义结果优先，合并本地候选并去重，保留独立词条', () => {
  const fallback = [{ label: 'dp' }, { label: 'for0' }];
  const { suggestions } = languageCompletions([
    { label: 'dp', kind: 6, detail: 'int' }, { label: 'dp' }, { label: 'dfs', kind: 3 },
  ], languages, range, fallback, false);
  assert.deepEqual(suggestions.map((item) => item.label), ['dp', 'dfs', 'for0']);
  assert.equal(suggestions[0].kind, 4);
  assert.equal(suggestions[0].detail, 'int');
  assert.equal(suggestions[1].kind, 1);
  assert.equal(suggestions[1].insertText, 'dfs');
  assert.equal(suggestions[1].range, range);
  assert.equal(languageCompletions(null, languages, range, fallback, true).suggestions, fallback);
  assert.deepEqual(languageCompletions([], languages, range, fallback, true).suggestions, []);
});

test('接收候选时同步应用服务返回的自动导入，忽略不合法编辑', () => {
  const top = { line: 0, character: 0 };
  const zero = { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 };
  const text = 'from heapq import heappush\n';
  const { suggestions } = languageCompletions([{
    label: 'heappush', additionalTextEdits: [
      { newText: text, range: { start: top, end: top } }, { newText: 'bad' },
    ],
  }], languages, range, [], false);
  assert.deepEqual(suggestions[0].additionalTextEdits, [{ range: zero, text }]);
});

test('兼容 CompletionList 共享编辑规则和 InsertReplaceEdit，忽略不包含光标的无效范围', () => {
  const result = languageCompletions({
    itemDefaults: { editRange: { insert: editRange, replace: editRange }, insertTextFormat: 2 },
    items: [
      { label: 'first', textEditText: 'first($0)' },
      { label: 'second', textEdit: { insert: editRange, replace: editRange, newText: 'second' }, insertTextFormat: 1 },
      { label: 'third', textEdit: { range: { ...editRange, end: { line: 2, character: 0 } }, newText: 'third' } },
      { label: 'fourth', textEdit: { range: { ...editRange, end: { line: 1, character: 6 } }, newText: 'fourth' } },
    ],
  }, languages, range, [], true);
  assert.equal(result.suggestions[0].range.startColumn, 6);
  assert.equal(result.suggestions[0].insertText, 'first($0)');
  assert.equal(result.suggestions[0].insertTextRules, 4);
  assert.equal(result.suggestions[1].range.startColumn, 6);
  assert.equal(result.suggestions[1].insertTextRules, undefined);
  assert.equal(result.suggestions[2].range, range);
  assert.equal(result.suggestions[3].range, range);
});

test('语义签名支持重载、参数区间、选中签名自己的高亮位置和缺省值', () => {
  const signature = languageSignature({
    signatures: [
      { label: 'visit()' },
      { label: 'visit(node, parent)', parameters: [{ label: 'node' }, { label: [12, 18] }], activeParameter: 1 },
    ], activeSignature: 1, activeParameter: 0,
  });
  assert.equal(signature.value.activeSignature, 1);
  assert.equal(signature.value.activeParameter, 1);
  assert.deepEqual(signature.value.signatures[1].parameters[1].label, [12, 18]);
  assert.deepEqual(signature.value.signatures[0].parameters, []);
  signature.dispose();
  assert.equal(languageSignature({ signatures: [] }), null);
  assert.equal(languageSignature({ signatures: [{ label: 'go()' }], activeSignature: 4 }).value.activeSignature, 0);
});

test('悬浮文档兼容 Markdown、纯文本和多段 MarkedString，不透传信任标记', () => {
  const hover = languageHover({
    contents: [{ language: 'cpp', value: 'int 总数' }, '备注', { kind: 'markdown', value: '说明', isTrusted: true }],
    range: editRange,
  });
  assert.deepEqual(hover.contents, [{ value: '```cpp\nint 总数\n```' }, { value: '备注' }, { value: '说明' }]);
  assert.deepEqual(hover.range, { ...range, startColumn: 6 });
  assert.equal(languageHover({ contents: { kind: 'plaintext', value: 'value' } }).contents[0].value, '```\nvalue\n```');
  assert.equal(languageHover(null), null);
});

function fixture() {
  const model = { version: 4, getVersionId() { return this.version; }, getValue: () => 'int x;', isDisposed: () => false };
  const owner = { editor: { getModel: () => model }, service: {}, getService() { return this.service; } };
  const token = { isCancellationRequested: false };
  const position = { lineNumber: 1, column: 5 };
  const request = () => languageRequest(owner, model, position, token, 'hover', languageHover, () => 'fallback');
  return { model, owner, token, position, request };
}

test('对接服务时保留 Monaco 位置和取消令牌，禁用、失败或无结果时使用本地提示', async () => {
  const { owner, token, position, request } = fixture();
  let received;
  owner.service.request = async (...args) => { received = args; return { contents: 'int x' }; };
  assert.deepEqual((await request()).contents, [{ value: 'int x' }]);
  assert.deepEqual(received, ['textDocument/hover', 'int x;', position, token]);
  owner.service.request = async () => { throw new Error('worker stopped'); };
  assert.equal(await request(), 'fallback');
  owner.service.request = async () => null;
  assert.equal(await request(), 'fallback');
  owner.service = null;
  assert.equal(await request(), 'fallback');
});

test('取消、文本版本变化、切换编辑模型或服务后，不展示在途结果或旧兜底内容', async () => {
  for (const invalidate of [
    ({ token }) => { token.isCancellationRequested = true; },
    ({ model }) => { model.version++; },
    ({ model }) => { model.isDisposed = () => true; },
    ({ owner }) => { owner.editor.getModel = () => null; },
    ({ owner }) => { owner.getContext = () => ({ path: 'other.cpp' }); },
    ({ owner }) => { owner.service = null; },
  ]) {
    const state = fixture();
    state.owner.service.request = async () => ({ contents: 'old' });
    const pending = state.request();
    invalidate(state);
    assert.equal(await pending, null);
  }
});

test('签名请求在输入已同步后发出，取消时不再启动服务', async () => {
  const { model, owner, position, token } = fixture();
  let calls = 0;
  owner.service.request = async () => { calls++; return null; };
  const pending = languageRequest(owner, model, position, token, 'signatureHelp', languageSignature, () => null);
  token.isCancellationRequested = true;
  assert.equal(await pending, null);
  assert.equal(calls, 0);
});
