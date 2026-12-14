import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { getAllContests, getContest, getContestPage, getContests } from '../lib/contest-data.mjs';

test('赛事快照按文件版本复用、失效与恢复，私有化摘要独立更新，查询不读题面', (context) => {
  const publicFile = path.resolve('data/atcoder/contests.json');
  const privateFile = path.resolve('data/private/vault.json');
  let publicData = JSON.stringify([
    { id: 'abc1', platform: 'atcoder', title: 'First', startTime: '2026-01-01' },
    { id: 'abc2', platform: 'atcoder', title: 'Other', startTime: '2026-02-01' },
  ]);
  let privateData = { contests: [] };
  let version = 1;
  const reads = [];
  context.mock.method(fs, 'statSync', (file) => {
    if (file !== publicFile || publicData === null) throw new Error('missing');
    return { mtimeMs: version, size: publicData.length };
  });
  context.mock.method(fs, 'readFileSync', (file) => {
    reads.push(file);
    if (file === publicFile) return publicData;
    if (file === privateFile) return JSON.stringify(privateData);
    throw new Error('unexpected read');
  });

  assert.equal(getContest('atcoder', 'ABC1').title, 'First');
  assert.equal(getContest('unknown', 'abc1'), null);
  const all = getAllContests();
  assert.deepEqual(all.map(({ id }) => id), ['abc2', 'abc1']);
  all.pop();
  getContests('atcoder').reverse();
  assert.equal(getAllContests().length, 2);
  assert.equal(getContestPage({}).items[0].id, 'abc2');
  assert.equal(getContestPage({ q: 'First' }).total, 1);
  assert.equal(reads.filter((file) => file === publicFile).length, 1);

  publicData = publicData.replace('First', 'Third');
  version += 1;
  assert.equal(getContestPage({ q: 'Third' }).total, 1);
  publicData = publicData.replace('Third', 'Changed size');
  assert.equal(getContestPage({ q: 'Changed' }).total, 1);
  const restored = publicData;
  publicData = null;
  assert.equal(getContestPage({}).total, 0);
  publicData = restored;
  assert.equal(getContestPage({}).total, 2);
  assert.equal(reads.filter((file) => file === publicFile).length, 4);

  privateData = { contests: [{ id: 'demo', label: '训练赛', file: 'demo.json', createdAt: '2026-03-01' }] };
  assert.equal(getContestPage({}).items[0].locked, true);
  assert.equal(getAllContests().length, 2);
  privateData.contests[0].label = '更新名称';
  assert.equal(getContestPage({ platform: 'private' }).items[0].title, '更新名称');
  assert.deepEqual(new Set(reads), new Set([publicFile, privateFile]));
});
