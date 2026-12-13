import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { gitBlobSha } from '../scripts/lib/git-blob-sha.mjs';

test('增量 Git blob 哈希与标准 SHA 对齐', async (context) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-git-blob-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'sample.bin');
  fs.writeFileSync(file, 'abc');
  assert.equal(await gitBlobSha(file), 'f2ba8f84ab5c1bce84a7b441cb1959cfc7093b7f');
});
