import assert from 'node:assert/strict';
import test from 'node:test';
import { cfGymsAdapter, codeforcesAdapter, parseCodeforcesStatusTable } from '../lib/origin-adapters/codeforces.mjs';

const root = 'https://codeforces.com';
const contest = { problemId: '207d10', contestId: 207, problemIndex: 'd10', code: 'int main(){}', siteLang: 'cpp' };
const gym = { ...contest, problemId: '100155a', contestId: 100155, problemIndex: 'A' };
const form = `
  <script src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script>
  <form action="/search"><input type="hidden" name="csrf_token" value="other"></form>
  <form method="post" action="?csrf_token=example">
    <input type="hidden" name="csrf_token" value="example">
    <select name="submittedProblemIndex"><option value="B">B</option><option value="D10">D10</option><option value="A">A</option></select>
    <select name="programTypeId"><option value="31">Python 3</option><option value="89">GNU G++20</option></select>
    <textarea name="source"></textarea>
  </form>`;

function row(id, target, verdict = 'Accepted', attrs = '') {
  return `<tr data-submission-id='${id}' ${attrs}>
    <td><a href='${target}'>题目</a></td>
    <td class='status-verdict-cell'><span class='submissionVerdictWrapper'><span>${verdict}</span></span></td>
    <td>31&nbsp;ms</td><td>1,024 KB</td>
  </tr>`;
}

function mockFetch(steps) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, ...init });
    const response = steps[calls.length - 1];
    if (!response) throw new Error('意外请求');
    const { html, to = url, status = 200 } = response;
    return { ok: status === 200, status, url: to, headers: new Headers(), text: async () => html };
  };
  return { calls, fetchImpl };
}

for (const [adapter, request, base, index] of [
  [codeforcesAdapter, contest, '/contest/207', 'D10'],
  [cfGymsAdapter, gym, '/gym/100155', 'A'],
]) {
  test(`${adapter.id}：按比赛和题号匹配新增提交，不把首行旧结果或其他题记入本站`, async () => {
    const target = `${base}/problem/${index}`;
    const previous = row(777, target);
    const fresh = row(779, target, 'Running on test 2', 'waiting="true"');
    const { calls, fetchImpl } = mockFetch([
      { html: form }, { html: previous },
      { html: row(780, `${base}/problem/B`) + previous + fresh, to: `${root}${base}/my` },
      { html: row(780, `${base}/problem/B`) + row(779, target, 'Wrong answer on test 4') },
    ]);
    const result = await adapter.submit(request, fetchImpl);
    assert.equal(result.ok, true, result.error);
    assert.equal(result.data.submissionId, '779');
    assert.equal(result.data.final, false);
    assert.equal(calls[0].url, `${root}${base}/submit?submittedProblemIndex=${index}`);
    assert.equal(calls[1].url, `${root}${base}/my`);
    assert.equal(calls[2].method, 'POST');
    const body = new URLSearchParams(calls[2].body);
    assert.equal(body.get('csrf_token'), 'example');
    assert.equal(body.get('submittedProblemIndex'), index);
    assert.equal(body.get('programTypeId'), '89');
    assert.equal(body.get('source'), request.code);
    const poll = await adapter.pollVerdict({ ...request, statusUrl: result.data.url, submissionId: '779' }, fetchImpl);
    assert.equal(calls[3].url, `${root}${base}/my`);
    assert.equal(poll.data.status, 'Wrong answer on test 4');
    assert.equal(poll.data.timeMs, 31);
    assert.equal(poll.data.memoryKb, 1024);
    assert.equal(poll.data.final, true);
    assert.equal(poll.data.url, `${root}${base}/submission/779`);
  });
}

test('CF：公共状态页不认领他人记录，回到个人记录核对', async () => {
  const target = '/problemset/problem/207/D10';
  const { fetchImpl } = mockFetch([
    { html: form }, { html: '<table class="status-frame-datatable"></table>' },
    { html: row(999, target), to: `${root}/contest/207/status` }, { html: row(888, target) },
  ]);
  const result = await codeforcesAdapter.submit(contest, fetchImpl);
  assert.equal(result.data.submissionId, '888');
  assert.equal(result.data.final, true);
});

test('CF：回执延迟时只额外查询一次个人页，保留 Python 选择', async () => {
  const target = '/contest/207/problem/D10';
  const old = row(777, target);
  const { fetchImpl, calls } = mockFetch([
    { html: form }, { html: old }, { html: old, to: `${root}/contest/207/my` },
    { html: row(778, target, 'In queue') + old },
  ]);
  const result = await codeforcesAdapter.submit({ ...contest, siteLang: 'python' }, fetchImpl);
  assert.equal(result.data.submissionId, '778');
  assert.equal(result.data.final, false);
  assert.equal(new URLSearchParams(calls[2].body).get('programTypeId'), '31');
  assert.equal(calls[3].url, `${root}/contest/207/my`);
});

test('CF：POST 断网不重发；原站明确错误优先于页面里的记录', async () => {
  const before = [{ html: form }, { html: row(70, '/contest/207/problem/D10') }];
  const interrupted = mockFetch(before);
  const result = await codeforcesAdapter.submit(contest, interrupted.fetchImpl);
  assert.equal(result.unconfirmed, true);
  assert.equal(interrupted.calls.length, 3);
  const html = `<span class='error'></span><span class='error'>Duplicate code</span>${row(80, '/contest/207/problem/D10')}`;
  const duplicate = mockFetch([...before, { html }]);
  assert.equal((await codeforcesAdapter.submit(contest, duplicate.fetchImpl)).error, 'Duplicate code');
  assert.equal(duplicate.calls.length, 3);
});

test('CF：回执只有历史记录、另一场比赛或多笔同题新记录时不误认、不重发', async () => {
  const target = '/contest/207/problem/D10';
  const old = row(777, target);
  for (const html of [old, row(778, '/contest/208/problem/D10'), row(778, target) + row(779, target)]) {
    const { fetchImpl, calls } = mockFetch([{ html: form }, { html: old }, { html, to: `${root}/contest/207/my` }, { html }]);
    const result = await codeforcesAdapter.submit(contest, fetchImpl);
    assert.equal(result.ok, false);
    assert.equal(result.unconfirmed, true);
    assert.equal(calls.filter((call) => call.method === 'POST').length, 1);
  }
});

test('CF：题号冲突、失效语言、实际验证控件和未登录一律不提交', async () => {
  for (const [request, response, reason] of [
    [{ ...contest, problemId: '207A' }, { html: form }],
    [{ ...contest, langId: '12345' }, { html: form }],
    [contest, { html: form.replace('value="D10"', 'value="D1"') }],
    [contest, { html: form.replace('<textarea', '<div class="cf-turnstile"></div><textarea') }, 'captcha'],
    [contest, { html: 'login', to: `${root}/enter?back=submit` }, 'login'],
    [contest, { html: form, status: 500 }],
  ]) {
    const { fetchImpl, calls } = mockFetch([response]);
    const result = await codeforcesAdapter.submit(request, fetchImpl);
    assert.equal(result.ok, false);
    if (reason) assert.equal(result.needUser, reason);
    assert.ok(calls.length <= 1 && !calls.some((call) => call.method === 'POST'));
  }
});

test('CF：等待标记、未知结构与嵌套判词不提前终止轮询', () => {
  assert.equal(parseCodeforcesStatusTable(row(12, '/contest/207/problem/D10', 'Accepted', 'waiting="true"')).final, false);
  assert.equal(parseCodeforcesStatusTable('<tr data-submission-id="9"><td>?</td></tr>').final, false);
  const html = `<tr data-submission-id="5"><td class="status-verdict-cell" verdict="OK"><span class="submissionVerdictWrapper"><span>Принято</span></span></td></tr>`;
  assert.equal(parseCodeforcesStatusTable(html, '5').status, 'Accepted');
});

test('Gym：轮询必须有编号，不能串到 CF 同号题或同场其他题', async () => {
  for (const [id, target] of [[null, '/gym/100155/problem/A'], ['5', '/contest/100155/problem/A'], ['5', '/gym/100155/problem/B']]) {
    const { fetchImpl } = mockFetch([{ html: row(5, target) }]);
    const result = await cfGymsAdapter.pollVerdict({ ...gym, submissionId: id }, fetchImpl);
    assert.equal(result.ok, false);
  }
});
