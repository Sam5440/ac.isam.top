import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { JUDGE_LABELS, problemJudgeType } from '../lib/judge-types.mjs';
import { queryProblems } from '../lib/problem-query.mjs';
import { summarizeProblem } from '../lib/recent-problems.mjs';
import { summarizeSimulatorProblem } from '../lib/sim-contest.mjs';
import { buildIndex } from '../scripts/build-index.mjs';

test('六种题型在摘要、题库和模拟赛中只传递类型，未标注和无效类型不推断', () => {
  assert.deepEqual(Object.values(JUDGE_LABELS), ['传统题', '特殊判断题', '程序判断题', '交互题', '通信题', '多线程交互题']);
  for (const type of Object.keys(JUDGE_LABELS)) {
    const problem = { platform: 'codeforces', id: '100A', title: 'Example', judge: { type, source: 'checker' } };
    const summary = summarizeProblem(problem);
    const simulator = summarizeSimulatorProblem('codeforces', problem.id, summary);
    for (const record of [summary, simulator, ...queryProblems([summary, problem]).items]) {
      assert.equal(record.judgeType, type);
      assert.equal('judge' in record, false);
      assert.equal('source' in record, false);
    }
  }
  for (const type of [null, undefined, 'unknown', 'constructor', '__proto__', ['program']]) {
    const problem = { title: '交互题', judge: { type }, tags: ['interactive'] };
    assert.equal(problemJudgeType(problem), null);
    assert.equal('judgeType' in summarizeProblem(problem), false);
    assert.equal(queryProblems([problem]).items[0].judgeType, null);
  }
});

test('Gym 复用按原题号忽略大小写继承标注，独立标注优先，兼容模拟赛旧索引', (context) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-judge-index-'));
  context.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const original = { platform: 'codeforces', id: '100A', judge: { type: 'special', source: 'checker' } };
  const reused = { platform: 'cf-gyms', id: '101A', reuseOf: '100a', fetchedAt: '2026-12-01' };
  const override = { ...reused, id: '101B', judge: { type: 'traditional' } };
  const missing = { ...reused, id: '101C', reuseOf: '404a' };
  for (const problem of [original, reused, override, missing]) {
    const directory = path.join(root, problem.platform, 'problems');
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, `${problem.id}.json`), JSON.stringify(problem));
  }
  const index = buildIndex(root);
  assert.ok(!JSON.stringify(index).includes('checker'));
  for (const records of [index.problems, index.recentProblems, index.recentFetchedProblems]) {
    assert.equal(records.find(record => record.id === reused.id).judgeType, 'special');
    assert.equal(records.find(record => record.id === override.id).judgeType, 'traditional');
    assert.equal(records.find(record => record.id === missing.id).judgeType, undefined);
  }
  const fromReuse = summarizeSimulatorProblem('cf-gyms', reused.id, reused, { reused: summarizeProblem(original) });
  const legacy = summarizeSimulatorProblem('cf-gyms', reused.id, reused, { legacyIndex: true, legacyProblem: override });
  assert.equal(fromReuse.judgeType, 'special');
  assert.equal(legacy.judgeType, 'traditional');
});
