import test from 'node:test';
import assert from 'node:assert/strict';
import { nowcoderAdapter, normalizeNowCoderJudgeStatus, parseNowCoderPageInfo } from '../lib/origin-adapters/nowcoder.mjs';
import { resolveOriginUrls } from '../lib/origin-platforms.mjs';

const request = {
  ...resolveOriginUrls('nowcoder', 'nc100007pb'), problemId: 'nc100007pb', siteLang: 'cpp', code: 'int main(){return 4 + 5;}',
};
const pageInfo = {
  contestId: '100007', problemId: '287302', questionId: '11115433', tagId: '4', subTagId: '1', doneQuestionId: '100007', selfType: '8',
};
const problems = [{ index: 'A', problemId: 287300 }, { index: 'B', problemId: 287302 }];
const html = (info) => `<script>window.isLogin = true; window.pageInfo = ${JSON.stringify(info)};</script>`;

function mock({ page = html(pageInfo), list = problems, response = () => Response.json({ code: 0, data: 7331 }) } = {}) {
  const posts = [];
  const fetchImpl = async (url, init) => {
    if (init.method === 'POST') {
      posts.push({ url, params: Object.fromEntries(new URLSearchParams(init.body)) });
      return response();
    }
    if (url.includes('/problem-list?')) {
      assert.equal(new URL(url).searchParams.get('id'), request.contestId);
      return Response.json({ code: 0, data: { data: list } });
    }
    return new Response(page);
  };
  return { posts, fetchImpl };
}

test('牛客：竞赛表单不能将自测 selfType、普通题库 problemId 或比赛编号误当 questionId', async () => {
  const { posts, fetchImpl } = mock({ page: `<script>window.earlier = {questionId: 11}; window.pageInfo = {
    contestId: '100007', questionId: '11115433', problemId: '287302',
    tagId: '4', // 定制
    subTagId: '1', doneQuestionId: '100007', selfType: '8',
  };</script>` });
  const result = await nowcoderAdapter.submit(request, fetchImpl);
  assert.equal(result.data.submissionId, '7331');
  assert.deepEqual(posts, [{
    url: 'https://ac.nowcoder.com/nccommon/submit_cd',
    params: { content: request.code, language: '2', languageName: 'C++（clang++18）', questionId: '11115433', tagId: '4', subTagId: '1', doneQuestionId: '100007' },
  }]);
});

test('牛客：单独题库题使用 subTagId 0 和 problemId，不伪造比赛', async () => {
  const { posts, fetchImpl } = mock({ page: html({ ...pageInfo, contestId: undefined, subTagId: '0', doneQuestionId: '287302' }) });
  const result = await nowcoderAdapter.submit({ ...resolveOriginUrls('nowcoder', '287302'), problemId: '287302', siteLang: 'python', code: 'print(5)' }, fetchImpl);
  assert.equal(result.ok, true);
  assert.equal(posts[0].params.subTagId, '0');
  assert.equal(posts[0].params.doneQuestionId, '287302');
  assert.equal(posts[0].params.language, '11');
});

test('牛客：同比赛的错题页、跨赛跳转、缺编号、重复题号和语言错配均不发送', async () => {
  for (const [options, patch] of [
    [{}, { problemId: 'nc100007pa' }], [{}, { problemIndex: 'C' }], [{}, { contestId: '999' }],
    [{ page: html({ ...pageInfo, problemId: '287300', questionId: '11115432' }) }],
    [{ page: html({ ...pageInfo, contestId: 999 }) }], [{ page: html({ ...pageInfo, doneQuestionId: 999 }) }],
    [{ page: html({ ...pageInfo, questionId: undefined }) }], [{ list: [...problems, problems[1]] }],
    [{ list: [] }], [{}, { langId: '33' }], [{}, { langId: '29' }],
  ]) {
    const { posts, fetchImpl } = mock(options);
    const result = await nowcoderAdapter.submit({ ...request, ...patch }, fetchImpl);
    assert.equal(result.ok, false);
    assert.equal(posts.length, 0);
  }
});

test('牛客：采用页面明确提供的语言编号，修正备用 PyPy3、Rust 与 g++ 编号', () => {
  const labels = new Map(parseNowCoderPageInfo(html(pageInfo)).languages.map((item) => [item.id, item.label]));
  assert.equal(labels.get('25'), 'PyPy3');
  assert.equal(labels.get('27'), 'Rust');
  assert.match(labels.get('38'), /g\+\+/);
  const page = html({ ...pageInfo, languageList: [{ id: 12, languageName: 'Python3', languageId: '11' }] });
  assert.deepEqual(parseNowCoderPageInfo(page).languages, [{ id: '11', label: 'Python3' }]);
});

test('牛客：验证码或明确拒绝不重投；断网、未知回执不记为成功或触发 iframe', async () => {
  for (const [response, expected] of [
    [() => { throw new Error('断网'); }, 'unconfirmed'],
    [() => Response.json({ code: 0, data: { id: 991, status: 0 } }), 'unconfirmed'],
    [() => Response.json({ code: 1125, msg: '请验证' }), 'captcha'],
    [() => Response.json({ code: -1, msg: '需要登录' }), 'login'],
    [() => Response.json({ code: -1, status: 0, data: 7331, msg: '重复提交' }), 'rejected'],
  ]) {
    const { posts, fetchImpl } = mock({ response });
    const result = await nowcoderAdapter.submit(request, fetchImpl, { submitInFrame: () => assert.fail('不应重复发送') });
    assert.equal(result.ok, false);
    assert.equal(result.needUser || (result.unconfirmed ? 'unconfirmed' : 'rejected'), expected);
    assert.equal(posts.length, 1);
  }
});

test('牛客：按提交编号和竞赛标签查询，拒收其他提交或无效回执', async () => {
  for (const [data, ok] of [[{ submissionId: 8876, status: 5 }, false], [{}, false], [{ submissionId: '7331', status: 12 }, true]]) {
    const result = await nowcoderAdapter.pollVerdict({ ...request, submissionId: 7331 }, async (url) => {
      assert.equal(url, 'https://ac.nowcoder.com/nccommon/status?submissionId=7331&tagId=4&subTagId=1');
      return Response.json({ code: 0, data });
    });
    assert.equal(result.ok, ok);
    if (ok) assert.equal(result.data.status, '编译错误');
  }
});

test('牛客：状态 0–2 继续查询，非 AC 的终态也必须停止轮询', () => {
  for (const status of [0, 1, 2]) assert.equal(normalizeNowCoderJudgeStatus({ status, finished: 'false', statusMessage: 'Processing' }).final, false);
  for (const status of [3, 4, 5, 6, 12, 14, 107]) assert.equal(normalizeNowCoderJudgeStatus({ status }).final, true);
  assert.deepEqual(normalizeNowCoderJudgeStatus({ status: '5', timeConsumption: '0', memoryConsumption: 512 }), {
    status: '答案正确', timeMs: 0, memoryKb: 512, final: true,
  });
});
