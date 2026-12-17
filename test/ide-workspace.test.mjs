import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  clearWorkspace,
  createFolder,
  deleteEntries,
  deleteFolder,
  importFiles,
  listFiles,
  listFolders,
  putFile,
  renameFolder,
} from '../lib/ide-workspace.js';

describe('IDE 工作区目录操作', () => {
  test('改名搬迁整棵目录树并补齐目标父目录', async (context) => {
    context.after(clearWorkspace);
    await createFolder('src/nested');
    await putFile('src/main.cpp', 'main');
    await putFile('src/nested/helper.py', 'helper');

    const result = await renameFolder('src', 'archive/code');

    assert.equal(result.from, 'src');
    assert.equal(result.to, 'archive/code');
    assert.deepEqual(result.moved.map(({ from, to }) => ({ from, to })), [
      { from: 'src/main.cpp', to: 'archive/code/main.cpp' },
      { from: 'src/nested/helper.py', to: 'archive/code/nested/helper.py' },
    ]);
    assert.deepEqual(await listFolders(), ['archive', 'archive/code', 'archive/code/nested']);
    assert.deepEqual((await listFiles()).map(({ path }) => path), [
      'archive/code/main.cpp', 'archive/code/nested/helper.py',
    ]);
  });

  test('目标文件冲突时拒绝目录改名且保留源目标内容', async (context) => {
    context.after(clearWorkspace);
    await createFolder('src/nested');
    await putFile('src/main.cpp', 'source');
    await putFile('src/nested/helper.cpp', 'nested');
    await putFile('dest/main.cpp', 'existing');
    const before = await listFiles();

    await assert.rejects(renameFolder('src', 'dest'), /目标已存在：dest\/main\.cpp/);

    assert.deepEqual(await listFiles(), before);
    assert.deepEqual(await listFolders(), ['src', 'src/nested']);
  });
});

describe('IDE 工作区文件操作', () => {
  test('导入时保留上传目录层级并支持目标目录和文件名回退', async (context) => {
    context.after(clearWorkspace);
    const imported = await importFiles([
      null,
      { name: 'main.cpp', webkitRelativePath: 'project/src/main.cpp', text: async () => 'int main() {}' },
      { name: 'notes.md', text: async () => '# Notes' },
    ], '/uploads/');

    assert.deepEqual(imported.map(({ path, name, lang, content }) => ({ path, name, lang, content })), [
      { path: 'uploads/project/src/main.cpp', name: 'main.cpp', lang: 'cpp', content: 'int main() {}' },
      { path: 'uploads/notes.md', name: 'notes.md', lang: 'markdown', content: '# Notes' },
    ]);
    assert.deepEqual((await listFiles()).map(({ path }) => path), imported.map(({ path }) => path).sort());
  });

  test('递归删目录仅命中完整路径前缀，批量删除路径会去重', async (context) => {
    context.after(clearWorkspace);
    await createFolder('assets/nested');
    await createFolder('assets-old');
    await putFile('assets/a.txt', 'a');
    await putFile('assets/nested/b.txt', 'b');
    await putFile('assets-old/keep.txt', 'keep');

    assert.deepEqual(await deleteFolder('assets/'), ['assets/a.txt', 'assets/nested/b.txt']);
    assert.deepEqual(await deleteEntries(['assets-old/keep.txt', 'assets-old/keep.txt', null, '']), [
      'assets-old/keep.txt',
    ]);
    assert.deepEqual(await listFiles(), []);
    assert.deepEqual(await listFolders(), ['assets-old']);
  });
});
