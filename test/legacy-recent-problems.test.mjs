import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { readLegacyRecentlyFetchedProblems } from '../lib/legacy-recent-problems.mjs';

test('旧索引首页按安全 id 回退扫描近期抓取摘要，不泄漏题面', (context) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-legacy-recent-'));
  context.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const directory = path.join(root, 'atcoder', 'problems');
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'new.json'), JSON.stringify({
    id: 'abc2_a', platform: 'atcoder', contestId: 'abc2', index: 'A', title: '$New$', fetchedAt: '2026-12-02', statementMd: '完整题面',
  }));
  fs.writeFileSync(path.join(directory, 'old.json'), JSON.stringify({
    id: 'abc1_a', platform: 'atcoder', contestId: 'abc1', index: 'A', title: 'Old', fetchedAt: '2026-12-01', statementMd: '旧题面',
  }));
  fs.writeFileSync(path.join(directory, 'missing-date.json'), JSON.stringify({
    id: 'abc3_a', platform: 'atcoder', fetchedAt: null, statementMd: '未完成题面',
  }));
  fs.writeFileSync(path.join(directory, 'unsafe-id.json'), JSON.stringify({
    id: 'abc4?a', platform: 'atcoder', fetchedAt: '2026-12-03', statementMd: '不合法题面',
  }));
  const recent = readLegacyRecentlyFetchedProblems(root, 1);
  assert.equal(recent.length, 1);
  assert.deepEqual(recent.map(({ id, title, fetchedAt }) => ({ id, title, fetchedAt })), [
    { id: 'abc2_a', title: 'New', fetchedAt: '2026-12-02' },
  ]);
  assert.equal('statementMd' in recent[0], false);
});
