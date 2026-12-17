import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { jsonSnapshot } from '../lib/json-snapshot.mjs';

function withSnapshotReads(context) {
  const version = () => version.current;
  version.current = null;
  const content = () => content.current;
  content.current = null;
  let reads = 0;
  context.mock.method(fs, 'statSync', () => version());
  context.mock.method(fs, 'readFileSync', () => {
    reads += 1;
    const raw = content();
    return typeof raw === 'function' ? raw() : raw;
  });
  return { version, content, reads: () => reads };
}

test('快照：文件版本未变时只解析一次并复用相同对象', (context) => {
  const io = withSnapshotReads(context);
  io.version.current = { mtimeMs: 1, size: 7 };
  io.content.current = '{"v":1}';
  const snapshot = jsonSnapshot('/data.json');
  const first = snapshot();
  assert.equal(snapshot(), first);
  assert.equal(io.reads(), 1);
});

test('快照：按 mtime 和大小重读，损坏后清除旧值并允许恢复', (context) => {
  const io = withSnapshotReads(context);
  io.version.current = { mtimeMs: 1, size: 7 };
  io.content.current = '{"v":1}';
  const snapshot = jsonSnapshot('/data.json');
  assert.deepEqual(snapshot(), { v: 1 });

  io.version.current = { mtimeMs: 1, size: 8 };
  io.content.current = '{"v":2}';
  assert.deepEqual(snapshot(), { v: 2 });

  io.version.current = { mtimeMs: 2, size: 8 };
  io.content.current = '{bad';
  assert.equal(snapshot(), null);
  io.version.current = { mtimeMs: 1, size: 7 };
  io.content.current = '{"v":4}';
  assert.deepEqual(snapshot(), { v: 4 });
});

test('快照：文件缺失或读取失败时返回 null，恢复后可重试', (context) => {
  const io = withSnapshotReads(context);
  io.version.current = { mtimeMs: 1, size: 7 };
  io.content.current = () => { throw new Error('ENOENT'); };
  const snapshot = jsonSnapshot('/missing.json');
  assert.equal(snapshot(), null);
  assert.equal(io.reads(), 1);

  io.version.current = { mtimeMs: 2, size: 7 };
  io.content.current = '{"ok":true}';
  assert.deepEqual(snapshot(), { ok: true });
});
