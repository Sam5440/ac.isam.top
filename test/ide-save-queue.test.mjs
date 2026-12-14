import test from 'node:test';
import assert from 'node:assert/strict';
import { createSaveQueue } from '../lib/ide-save-queue.mjs';
import { clearWorkspace, createFolder, getFile, putFile, readWorkspace, renameFile } from '../lib/ide-workspace.js';

test('同路径写入依次完成，重复保存共用任务，其他路径独立写入', async () => {
  const writes = [];
  const gate = Promise.withResolvers();
  const queue = createSaveQueue(async (path, content) => {
    if (content === 'first') await gate.promise;
    writes.push([path, content]);
  });
  const first = queue.save('main.cpp', 'first');
  assert.equal(queue.save('main.cpp', 'first'), first);
  const latest = queue.flush('main.cpp', 'last', 'last');
  assert.equal(queue.pendingFor('main.cpp'), latest);
  await queue.save('note.md', 'free');
  assert.deepEqual(writes, [['note.md', 'free']]);
  gate.resolve();
  await latest;
  assert.equal(queue.pendingFor('main.cpp'), undefined);
  assert.deepEqual(writes.slice(1), [['main.cpp', 'first'], ['main.cpp', 'last']]);
  assert.equal(queue.flush('main.cpp', 'last', 'last'), undefined);
});

test('落盘失败向文件操作传播，保留重试能力', async () => {
  let attempts = 0;
  const queue = createSaveQueue(async () => {
    if (++attempts === 1) throw new Error('空间不足');
  });
  const save = queue.save('file', 'new');
  assert.equal(queue.flush('file', 'new', 'old'), save);
  await assert.rejects(save, /空间不足/);
  await queue.flush('file', 'new', 'old');
  assert.equal(attempts, 2);
});

test('工作区快照一次分离文件与目录，同名冲突不覆盖文件或目录', async (context) => {
  context.after(clearWorkspace);
  await createFolder('src');
  const record = await putFile('src/draft.cpp', 'code');
  await putFile('readme.md', 'notes');
  await assert.rejects(createFolder('readme.md/child'), /同名文件/);
  await assert.rejects(putFile('src', 'text'), /同名文件夹/);
  await assert.rejects(renameFile('src/draft.cpp', 'readme.md'), /目标已存在/);
  assert.equal((await getFile('readme.md')).content, 'notes');
  const renamed = await renameFile('src/draft.cpp', 'src/main.cpp');
  assert.equal(renamed.createdAt, record.createdAt);
  assert.equal(renamed.content, 'code');
  const snapshot = await readWorkspace();
  assert.deepEqual(snapshot.folders, ['src']);
  assert.deepEqual(snapshot.files.map(({ path }) => path), ['readme.md', 'src/main.cpp']);
});
