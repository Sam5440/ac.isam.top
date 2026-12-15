import test from 'node:test';
import assert from 'node:assert/strict';
import { createSubmissionTracker, submissionScope, submissionUrl } from '../lib/origin-submissions.mjs';
import { preferredSubmissionLanguage, normalizeOriginVerdict } from '../lib/origin-bridge.mjs';
import { resolveOriginUrls } from '../lib/origin-platforms.mjs';
import { LUOGU_DEFAULT_LANGS } from '../lib/origin-adapters/luogu.mjs';
import { NOWCODER_DEFAULT_LANGS } from '../lib/origin-adapters/nowcoder.mjs';
import { getCurrentCode, getCurrentEditorLang, registerEditorSource } from '../lib/editor-bridge.js';

const scope = submissionScope('codeforces', '1000A');
const result = (submissionId, status = 'Pending', final = false) => ({ ok: true, data: { submissionId, status, final } });
const details = { language: 'C++', size: 22, code: 'sample source' };

function setup(values = new Map()) {
  let now = 1000;
  const judges = [];
  const timers = new Set();
  const tracker = createSubmissionTracker({
    clock: () => ++now,
    schedule: (callback) => { timers.add(callback); return callback; },
    cancel: (timer) => timers.delete(timer),
    storage: {
      get length() { return values.size; },
      key: (index) => [...values.keys()][index],
      getItem: (key) => values.get(key),
      setItem: (key, value) => values.set(key, value),
    },
    onJudge: (...args) => judges.push(args),
  });
  const tick = async () => {
    const next = [...timers];
    timers.clear();
    await Promise.all(next.map((callback) => callback()));
  };
  return { tracker, values, tick, judges, timers };
}

test('两次提交独立轮询，错号、迟到终态、重复响应不能改写最新判题', async () => {
  const { tracker, tick, timers, judges } = setup();
  let iteration = 0;
  const first = tracker.start(scope, details);
  const earlier = tracker.finish(scope, first, result('11'), async () => ++iteration === 1 ? result('12', 'AC', true) : result('11', 'WA', true));
  const second = tracker.start(scope, details);
  tracker.finish(scope, second, result('12'), async () => result('12', 'Accepted', true));
  assert.equal(timers.size, 2);
  await tick();
  assert.equal(tracker.list(scope)[1].retrying, true);
  assert.equal(timers.size, 1);
  await tick();
  assert.deepEqual(tracker.list(scope).map((row) => row.status), ['Accepted', 'WA']);
  tracker.finish(scope, second, result('11', 'WA', true));
  tracker.track(scope, earlier, () => result('11'), true);
  assert.deepEqual(judges, [[scope, 'ac']]);
  assert.equal(timers.size, 0);
});

test('刷新只恢复本题待判记录，不落库源码、凭据和回执链接', async () => {
  const { tracker, values } = setup();
  tracker.finish(scope, tracker.start(scope, details), result(1, 'AC', true));
  tracker.finish(scope, tracker.start(scope, details), { ok: true, data: { submissionId: 2, url: 'https://example.invalid', token: 'private' } });
  tracker.start(scope, details);
  assert.doesNotMatch([...values.values()].join(''), /sample source|private|example\.invalid/);
  const restored = setup(values);
  const poll = (id) => result(id, 'WA', true);
  restored.tracker.resume(scope, poll);
  restored.tracker.resume(scope, poll);
  assert.equal(restored.timers.size, 1);
  assert.deepEqual(restored.tracker.list(submissionScope('cf-gyms', '1000a')), []);
  assert.deepEqual(restored.tracker.list(submissionScope('codeforces', '1000B')), []);
  await restored.tick();
  assert.deepEqual(restored.tracker.list(submissionScope('codeforces', '1000a')).map((row) => row.status), ['结果待核实', 'WA', 'AC']);
});

test('未知编号、非法编号和重复编号不关联旧提交，明确拒绝不轮询', () => {
  const { tracker, timers } = setup();
  const finish = (reply) => tracker.finish(scope, tracker.start(scope, details), reply, () => assert.fail());
  assert.equal(finish(result(8, '答案正确', true)).state, 'final');
  for (const reply of [result(8), result(0), result(['8']), result(null), { unconfirmed: true }]) {
    assert.equal(finish(reply).state, 'unknown');
  }
  assert.equal(finish({ needUser: 'login' }).status, '需登录');
  assert.equal(finish({ ok: false }).state, 'rejected');
  assert.equal(timers.size, 0);
});

test('断网退避有界、验证暂停、手动仅续查，终态更新到其他标签页', async () => {
  const { tracker, timers, tick } = setup();
  const record = tracker.finish(scope, tracker.start(scope, details), result(52), async () => { throw Error('offline'); });
  for (let index = 0; index < 60; index++) await tick();
  assert.equal(tracker.list(scope)[0].state, 'paused');
  assert.equal(timers.size, 0);
  tracker.track(scope, record, async () => ({ needUser: 'captcha' }), true);
  await tick();
  const paused = tracker.list(scope)[0];
  assert.equal(paused.state, 'paused');
  assert.equal(paused.needUser, 'captcha');
  tracker.track(scope, paused, async () => result(52), true);
  assert.equal(timers.size, 1);
  tracker.refreshFromStorage(record.key, JSON.stringify({ ...paused, state: 'final', status: 'AC' }));
  tracker.refreshFromStorage(record.key, JSON.stringify(paused));
  assert.equal(tracker.list(scope)[0].status, 'AC');
  assert.equal(timers.size, 0);
});

test('草稿、语言和题号不能从其他题目或过期语言映射中串入', () => {
  const unregister = registerEditorSource(() => 'other', () => 'python', () => 'codeforces:1000B');
  try {
    assert.equal(getCurrentCode('codeforces:1000A', { requireMatch: true }), '');
    assert.equal(getCurrentEditorLang('codeforces:1000A'), null);
  } finally { unregister(); }
  assert.equal(preferredSubmissionLanguage(NOWCODER_DEFAULT_LANGS, 'nowcoder', 'cpp', { nowcoder: { cpp: '11' } }).id, '2');
  assert.equal(preferredSubmissionLanguage(NOWCODER_DEFAULT_LANGS, 'nowcoder', 'python', { nowcoder: { python: '25' } }).id, '25');
  assert.equal(preferredSubmissionLanguage(LUOGU_DEFAULT_LANGS, 'luogu', 'cpp', { luogu: { cpp: '28' } }).id, '27');
  assert.equal(preferredSubmissionLanguage(LUOGU_DEFAULT_LANGS, 'luogu', 'cpp', { luogu: { cpp: 'v2:28' } }).id, '28');
  assert.equal(preferredSubmissionLanguage([{ id: '1', label: 'C' }], 'nowcoder', 'cpp'), null);
  const stale = { contestId: 5, index: 'A', url: 'https://ac.nowcoder.com/acm/contest/5/A' };
  assert.equal(resolveOriginUrls('nowcoder', 'nc100007pb', stale).submitUrl, 'https://ac.nowcoder.com/acm/contest/100007/B');
  const gym = resolveOriginUrls('cf-gyms', '102345b2', stale);
  assert.equal(gym.submitUrl, 'https://codeforces.com/gym/102345/submit?submittedProblemIndex=B2');
  assert.equal(submissionUrl('cf-gyms', gym, '45'), 'https://codeforces.com/gym/102345/submission/45');
  assert.equal(submissionUrl('cf-gyms', gym, '../45'), gym.statusUrl);
  for (const status of ['未通过', '部分通过', 'Unaccepted']) assert.equal(normalizeOriginVerdict(status), 'fail');
  for (const status of ['Testing', 'WJ', '3 / 8 WA', '评测中']) assert.equal(normalizeOriginVerdict(status), 'pending');
});
