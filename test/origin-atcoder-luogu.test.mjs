import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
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

describe('AtCoder 提交与评测', () => {
  test('联合比赛按实际任务号选择语言和匹配提交记录', async () => {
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

  for (const { title, post, recheck, expectedId } of [
    { title: '新记录延迟出现，满 1200 毫秒重查一次并确认编号', post: row(100), recheck: row(101) + row(100), expectedId: '101' },
    { title: '重查后仍只有旧记录，返回待核对且不重投', post: row(100), recheck: row(100) },
    { title: '同题有多条新记录，直接返回待核对且不重投', post: row(102) + row(101) },
    { title: 'POST 超时，直接返回待核对且不重投', post: null },
  ]) {
    test(title, async (context) => {
      context.mock.timers.enable({ apis: ['setTimeout'] });
      const calls = { reads: 0, posts: 0 };
      const pending = atcoderAdapter.submit(atcoder, async (url, init) => {
        if (init.method === 'POST') {
          calls.posts++;
          if (post === null) throw new Error('timeout');
          return response(`${contest}/submissions/me`, post);
        }
        if (url.endsWith('/me')) return response(url, ++calls.reads === 1 ? row(100) : recheck);
        return response(url, form);
      });

      if (recheck) {
        await setImmediate();
        context.mock.timers.tick(1199);
        assert.equal(await Promise.race([pending, setImmediate()]), undefined);
        assert.deepEqual(calls, { reads: 1, posts: 1 });
        context.mock.timers.tick(1);
      }
      const result = await Promise.race([pending, setImmediate()]);
      assert.ok(result, '应已结束提交确认');
      if (expectedId) assert.equal(result.data.submissionId, expectedId);
      else assert.equal(result.unconfirmed, true);
      context.mock.timers.runAll();
      await setImmediate();
      assert.deepEqual(calls, { reads: recheck ? 2 : 1, posts: 1 });
    });
  }

  test('轮询同时匹配题号与提交号，保留用时和内存', async () => {
    const payload = { ...atcoder, submissionId: '100' };
    const wrong = await atcoderAdapter.pollVerdict(payload, async (url) => response(url, row(100, 'abc044_a') + row(200)));
    assert.equal(wrong.ok, false);
    const match = await atcoderAdapter.pollVerdict(payload, async (url) => response(url, row(200) + row(100, 'arc060_a', 'TLE')));
    assert.deepEqual(match.data, { submissionId: '100', final: true, status: 'TLE', timeMs: 10, memoryKb: 2048, url: `${contest}/submissions/100` });
  });
});

const luogu = { problemId: 'B2175', problemIndex: 'S', siteLang: 'cpp', code: 'int main(){}' };

function lentille(data, user = { uid: 123 }) {
  return `<meta name="csrf-token" content="fixture"><script type='application/json' id='lentille-context'>${JSON.stringify({ data, user })}</script>`;
}

describe('洛谷提交与评测', () => {
  test('按题号提交，C++20 使用 27，Python 关闭 O2', async () => {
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

  test('题号不匹配、未登录或语言不受支持时停止提交', async () => {
    for (const html of [lentille({ problem: { pid: 'P1001' } }), lentille({}, null), lentille({ problem: { acceptLanguages: [7] } })]) {
      const result = await luoguAdapter.submit(luogu, async (url, init) => {
        assert.notEqual(init.method, 'POST');
        return response(url, html);
      });
      assert.equal(result.ok, false);
      assert.notEqual(result.unconfirmed, true);
    }
  });

  test('记录兼容 Lentille 页面和旧 JSON，拒绝错号，未知状态继续轮询', async () => {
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
});
