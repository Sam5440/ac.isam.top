import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { legacyContestProblemSummaries } from '../lib/legacy-contest-problems.mjs';

test('旧比赛摘要仅按题回退缺漏记录并保持数字题号排序', (context) => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-legacy-contest-'));
  const platform = path.join(fixture, 'atcoder', 'problems');
  fs.mkdirSync(platform, { recursive: true });
  fs.writeFileSync(path.join(platform, 'abc2_a2.json'), JSON.stringify({ id: 'abc2_a2', platform: 'atcoder', index: 'A2', title: '$Two$', statementMd: '题面' }));
  fs.writeFileSync(path.join(platform, 'abc2_a10.json'), JSON.stringify({ id: 'abc2_a10', platform: 'atcoder', index: 'A10', title: 'Ten', statementMd: '完整题面' }));
  context.after(() => fs.rmSync(fixture, { recursive: true, force: true }));
  const summaries = new Map([
    ['atcoder:abc2_a2', { id: 'abc2_a2', platform: 'atcoder', index: 'A2', title: 'Two' }],
  ]);
  const result = legacyContestProblemSummaries({ platform: 'atcoder', problems: ['abc2_a10', 'abc2_a2'] }, summaries, fixture);
  assert.deepEqual(result.map(({ id, index }) => [id, index]), [['abc2_a2', 'A2'], ['abc2_a10', 'A10']]);
  assert.equal('statementMd' in result[1], false);
});

test('旧比赛题面文件缺失时跳过空记录', (context) => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-legacy-contest-missing-'));
  context.after(() => fs.rmSync(fixture, { recursive: true, force: true }));
  const result = legacyContestProblemSummaries(
    { platform: 'atcoder', problems: ['abc404_a'] },
    new Map(),
    fixture,
  );
  assert.deepEqual(result, []);
});
