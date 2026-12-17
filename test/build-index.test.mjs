import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';

import { buildIndex } from '../scripts/build-index.mjs';
import { readJson, writeJson } from '../scripts/lib/util.mjs';

function tempRoot(context) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-index-test-'));
  context.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function writeContest(root, platform, startTime, problems) {
  const contest = { id: '999', platform, startTime, problems: problems.map(({ id }) => id) };
  writeJson(path.join(root, platform, 'contests.json'), [contest]);
  for (const problem of problems) {
    writeJson(path.join(root, platform, 'problems', `${problem.id.toLowerCase()}.json`), {
      platform, contestId: contest.id, title: problem.id, statementMd: '原文', ...problem,
    });
  }
}

describe('构建索引', () => {
  test('跨平台同号比赛分别统计，回填旧题只在最近抓取中排首位', (context) => {
    const root = tempRoot(context);
    writeContest(root, 'codeforces', '2026-02-01', [
      { id: '999A2', index: 'A2', fetchedAt: '2026-02-02', statementZhMd: '译文' },
      { id: '999A10', index: 'A10', fetchedAt: '2026-02-03', titleZh: '仅译名' },
    ]);
    writeContest(root, 'nowcoder', '2026-01-01', [
      { id: 'nc999pa', index: 'A', fetchedAt: '2026-03-01' },
    ]);

    const index = buildIndex(root);
    assert.deepEqual(index.recentProblems.map(({ id }) => id), ['999A2', '999A10', 'nc999pa']);
    assert.deepEqual(index.recentFetchedProblems.map(({ id }) => id), ['nc999pa', '999A10', '999A2']);
    assert.deepEqual(index.problems.filter(({ translated }) => translated).map(({ id }) => id), ['999A2']);
    assert.deepEqual(index.stats.byPlatform.codeforces, { contests: 1, problems: 2, translated: 1 });
    assert.deepEqual(index.stats.byPlatform.nowcoder, { contests: 1, problems: 1, translated: 0 });
    assert.deepEqual(index.recentContests.map(({ platform, problemCount, translatedCount }) =>
      [platform, problemCount, translatedCount]), [['codeforces', 2, 1], ['nowcoder', 1, 0]]);
    assert.deepEqual(readJson(path.join(root, 'metadata.json')).stats, index.stats);
  });

  test('跳过并报告损坏文件、缺失和非法题号，保留有效题目', (context) => {
    const root = tempRoot(context);
    const dir = path.join(root, 'atcoder', 'problems');
    writeJson(path.join(dir, 'abc1_a.json'), { platform: 'atcoder', id: 'abc1_a' });
    fs.writeFileSync(path.join(dir, 'broken.json'), '{');
    writeJson(path.join(dir, 'missing.json'), {});
    writeJson(path.join(dir, 'unsafe.json'), { id: 'abc1_b?lang=en' });
    const warn = context.mock.method(console, 'warn', () => {});

    buildIndex(root);
    const index = readJson(path.join(root, 'index.json'));
    assert.deepEqual(index.problems.map(({ id }) => id), ['abc1_a']);
    assert.equal(index.stats.problems, 1);
    const warnings = warn.mock.calls.map(({ arguments: args }) => args.join(' ')).join('\n');
    for (const file of ['broken.json', 'missing.json', 'unsafe.json']) {
      assert.ok(warnings.includes(`atcoder/${file}`), file);
    }
  });
});
