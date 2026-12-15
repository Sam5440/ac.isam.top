import assert from 'node:assert/strict';
import test from 'node:test';
import { atcoderAdapter, parseAtCoderSubmitPage } from '../lib/origin-adapters/atcoder.mjs';
import { luoguAdapter, parseLuoguProblemPage } from '../lib/origin-adapters/luogu.mjs';

const contest = 'https://atcoder.jp/contests/abc044';
const atcoder = { contestId: 'abc044', problemId: 'arc060_a', problemIndex: 'C', code: 'int main(){}', siteLang: 'cpp' };
const form = `<form action="/contests/abc044/submit">
  <input type="hidden" name="csrf_token" value="form-token">
  <select name="data.TaskScreenName"><option value="arc060_a">C</option></select>
  <div id="select-lang-abc044_a"><select name="data.LanguageId"><option value="22">Python</option></select></div>
  <div id="select-lang-arc060_a"><select><option value="77">C++ 20</option></select></div>
</form>`;

function row(id, task = 'arc060_a', status = 'AC') {
  return `<tr><td><a href="/contests/abc044/tasks/${task}">题目</a></td>
    <td><span class='label label-default'>${status}</span></td><td>10 ms</td><td>2048 KB</td>
    <td><a href="/contests/abc044/submissions/${id}">详情</a></td></tr>`;
}

function response(url, html) {
  return { url, ok: true, status: 200, text: async () => html };
}

test('AtCoder 联合比赛保留实际任务号，选择本题语言，不取另一题的新提交', async () => {
  assert.deepEqual(parseAtCoderSubmitPage(form, 'arc060_a').languages.map(({ id }) => id), ['77']);
  const result = await atcoderAdapter.submit(atcoder, async (url, init) => {
    if (init.method === 'POST') {
      assert.equal(url, `${contest}/submit`);
      const body = new URLSearchParams(init.body);
      assert.equal(body.get('data.TaskScreenName'), 'arc060_a');
      assert.equal(body.get('data.LanguageId'), '77');
      return response(`${contest}/submissions/me`, row(103, 'abc044_a') + row(102, 'arc060_a', '1 / 15 WA') + row(100));
    }
    if (url === `${contest}/submissions/me`) return response(url, row(100));
    assert.equal(url, `${contest}/submit?taskScreenName=arc060_a`);
    return response(url, form);
  });
  assert.equal(result.data.submissionId, '102');
  assert.equal(result.data.final, false);
  assert.equal(result.data.url, `${contest}/submissions/102`);
});

test('AtCoder 延迟显示新提交时只重查记录，不重投', async () => {
  let reads = 0;
  let posts = 0;
  const result = await atcoderAdapter.submit(atcoder, async (url, init) => {
    if (init.method === 'POST') {
      posts++;
      return response(`${contest}/submissions/me`, row(100));
    }
    if (url.endsWith('/me')) return response(url, ++reads === 1 ? row(100) : row(101) + row(100));
    return response(url, form);
  });
  assert.equal(posts, 1);
  assert.equal(reads, 2);
  assert.equal(result.data.submissionId, '101');
});

test('AtCoder 旧记录、多条同题新记录和 POST 超时均不自动重投', async () => {
  for (const content of [row(100), row(102) + row(101), null]) {
    let count = 0;
    const result = await atcoderAdapter.submit(atcoder, async (url, init) => {
      if (init.method === 'POST') {
        count++;
        if (!content) throw new Error('timeout');
        return response(`${contest}/submissions/me`, content);
      }
      return response(url, url.endsWith('/me') ? row(100) : form);
    });
    assert.equal(result.unconfirmed, true);
    assert.equal(count, 1);
  }
});

test('AtCoder 轮询同时匹配题号与提交号，保留用时和内存', async () => {
  const payload = { ...atcoder, submissionId: '100' };
  const wrong = await atcoderAdapter.pollVerdict(payload, async (url) => response(url, row(100, 'abc044_a') + row(200)));
  assert.equal(wrong.ok, false);
  const match = await atcoderAdapter.pollVerdict(payload, async (url) => response(url, row(200) + row(100, 'arc060_a', 'TLE')));
  assert.deepEqual(match.data, { submissionId: '100', final: true, status: 'TLE', timeMs: 10, memoryKb: 2048, url: `${contest}/submissions/100` });
});

const luogu = { problemId: 'B2175', problemIndex: 'S', siteLang: 'cpp', code: 'int main(){}' };

function lentille(data, user = { uid: 123 }) {
  return `<meta name="csrf-token" content="fixture"><script type='application/json' id='lentille-context'>${JSON.stringify({ data, user })}</script>`;
}

test('洛谷以题号而不是比赛序号提交，C++20 使用 27，Python 不启用 O2', async () => {
  const html = lentille({ problem: { pid: 'B2175', acceptLanguages: ['28', 27, 7, 12] } });
  assert.deepEqual(parseLuoguProblemPage(html).languages.map(({ label }) => label), ['C++20', 'C++17', 'C++14 (GCC 9)', 'Python 3']);
  for (const [siteLang, lang, enableO2] of [['cpp', 27, 1], ['python', 7, 0]]) {
    const result = await luoguAdapter.submit({ ...luogu, siteLang }, async (url, init) => {
      if (init.method === 'POST') {
        assert.equal(url, 'https://www.luogu.com.cn/fe/api/problem/submit/B2175');
        assert.deepEqual(JSON.parse(init.body), { lang, enableO2, code: luogu.code });
        return Response.json({ rid: 120 });
      }
      assert.equal(url, 'https://www.luogu.com.cn/problem/B2175');
      return response(url, html);
    });
    assert.equal(result.data.submissionId, '120');
  }
});

test('洛谷不向不匹配的题目、未登录页面或不支持的语言提交', async () => {
  for (const html of [lentille({ problem: { pid: 'P1001' } }), lentille({}, null), lentille({ problem: { acceptLanguages: [7] } })]) {
    const result = await luoguAdapter.submit(luogu, async (url, init) => {
      assert.notEqual(init.method, 'POST');
      return response(url, html);
    });
    assert.equal(result.ok, false);
    assert.notEqual(result.unconfirmed, true);
  }
});

test('洛谷记录兼容 Lentille 页面和旧 JSON，不认其他题号、记录号与未知状态', async () => {
  const payload = { ...luogu, submissionId: '12345' };
  const record = { id: 12345, problem: { pid: 'B2175' }, status: 12, time: 23, memory: 456 };
  for (const content of [lentille({ record }), JSON.stringify({ currentData: { record } })]) {
    const result = await luoguAdapter.pollVerdict(payload, async () => new Response(content));
    assert.equal(result.data.submissionId, '12345');
    assert.equal(result.data.status, 'Accepted');
    assert.equal(result.data.timeMs, 23);
    assert.equal(result.data.memoryKb, 456);
  }
  for (const override of [{ id: 9999 }, { problem: { pid: 'B3614' } }]) {
    const result = await luoguAdapter.pollVerdict(payload, async () => new Response(lentille({ record: { ...record, ...override } })));
    assert.equal(result.ok, false);
  }
  for (const status of [0, 1, -1, 999]) {
    const result = await luoguAdapter.pollVerdict(payload, async () => new Response(lentille({ record: { ...record, status } })));
    assert.equal(result.data.final, false);
  }
});
