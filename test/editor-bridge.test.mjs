import assert from 'node:assert/strict';
import test from 'node:test';
import { getCurrentCode, getCurrentEditorLang, registerEditorSource } from '../lib/editor-bridge.js';

test('题面只读取与当前题匹配的代码，未绑定的普通文件仍可使用', () => {
  let key = 'atcoder:abc100_a';
  let language = 'cpp';
  const release = registerEditorSource(() => 'draft', () => language, () => key);
  try {
    assert.equal(getCurrentCode(key), 'draft');
    assert.equal(getCurrentCode('atcoder:abc100_b'), '');
    assert.equal(getCurrentCode('codeforces:abc100_a'), '');
    assert.equal(getCurrentEditorLang(), 'cpp');
    language = 'python';
    key = null;
    assert.equal(getCurrentEditorLang(), 'python');
    assert.equal(getCurrentCode('atcoder:abc100_a', { requireMatch: true }), '');
    assert.equal(getCurrentCode('atcoder:abc100_a'), 'draft');
    language = 'markdown';
    assert.equal(getCurrentCode('atcoder:abc100_a'), '');
    assert.equal(getCurrentEditorLang(), null);
    language = 'cpp';
    key = 'private:contest';
    assert.equal(getCurrentCode(), '');
    assert.equal(getCurrentCode(key), '');
  } finally {
    release();
  }
});

test('快速切题时旧组件的注销不会清空新题的读取器', () => {
  const read = () => 'answer';
  const previous = registerEditorSource(read, () => 'cpp', () => 'atcoder:first');
  const current = registerEditorSource(read, () => 'python', () => 'atcoder:second');
  previous();
  assert.equal(getCurrentCode('atcoder:second'), 'answer');
  assert.equal(getCurrentEditorLang(), 'python');
  current();
  assert.equal(getCurrentCode(), '');
  assert.equal(getCurrentEditorLang(), null);
});
