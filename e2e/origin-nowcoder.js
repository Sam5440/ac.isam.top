import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:3000');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname), '仅允许本地 Next 服务');
const problem = `${base.origin}/problems/nowcoder/nc100007pb`;
const code = 'int main(){return 1 + 2 == 3 && 4 > 0 ? 0 : 1;}';

function mockBridge() {
  if (window !== window.top) return;
  const mock = window.mockBridge = { posts: [], lists: [], polls: [], unexpected: [], finish: false, mismatch: false };
  function send(type, payload, id) {
    window.postMessage({ ns: 'ac-bridge', v: 1, type, payload, id }, location.origin);
  }
  window.addEventListener('message', ({ source, origin, data }) => {
    if (source !== window || origin !== location.origin || data?.ns !== 'ac-bridge' || data.v !== 1) return;
    const { type, payload, id } = data;
    if (type === 'HELLO') {
      send('READY', { impl: 'extension', version: '2.1.1', caps: ['fetch'], platforms: ['nowcoder'] });
      return;
    }
    if (type === 'FILL_FRAME' || type === 'SUBMIT') {
      mock.unexpected.push(type);
      send('RESPONSE', { ok: false, error: `意外的提交方式 ${type}` }, id);
      return;
    }
    if (type !== 'FETCH') return;
    const url = new URL(payload.url);
    const request = `${payload.method} ${url.pathname}`;
    const respond = (body) => {
      const text = typeof body === 'string' ? body : JSON.stringify(body);
      send('RESPONSE', { ok: true, data: { status: 200, url: url.href, headers: {}, text } }, id);
    };
    if (payload.platform === 'nowcoder' && url.origin === 'https://ac.nowcoder.com') {
      if (request === 'GET /acm/contest/100007/B') {
        const ids = mock.mismatch ? 'questionId:11115432,problemId:287300' : 'questionId:11115433,problemId:287302';
        return respond(`<script>window.isLogin=true;window.pageInfo={contestId:100007,${ids},tagId:4,subTagId:1,doneQuestionId:100007,selfType:8};</script>`);
      }
      if (request === 'GET /acm/contest/problem-list') {
        mock.lists.push(url.searchParams.get('id'));
        return respond({ code: 0, data: { data: [{ index: 'A', problemId: 287300 }, { index: 'B', problemId: 287302 }] } });
      }
      if (request === 'POST /nccommon/submit_cd') {
        mock.posts.push(payload.body);
        return respond({ code: 0, data: { submissionId: 7331 } });
      }
      if (request === 'GET /nccommon/status') {
        mock.polls.push(Object.fromEntries(url.searchParams));
        const status = mock.finish
          ? { status: 5, judgeReplyDesc: '答案正确', timeConsumption: 12, memoryConsumption: 512 }
          : { status: 2, judgeReplyDesc: '评测中' };
        return respond({ code: 0, data: { submissionId: 7331, ...status } });
      }
    }
    mock.unexpected.push(request);
    send('RESPONSE', { ok: false, error: `意外的请求 ${request}` }, id);
  });
}

const browser = await chromium.launch({ channel: 'chromium', headless: true });
try {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.route('**/*', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === base.origin) return route.continue();
    if (url.origin === 'https://ac.nowcoder.com' && request.resourceType() === 'document') {
      return route.fulfill({
        headers: { 'cross-origin-embedder-policy': 'credentialless', 'cross-origin-resource-policy': 'cross-origin' },
        contentType: 'text/html', body: '<!doctype html><title>Mock NowCoder</title>',
      });
    }
    return route.abort();
  });

  const page = await context.newPage();
  await page.addInitScript(mockBridge);
  await page.goto(problem, { waitUntil: 'domcontentloaded' });
  const panel = page.locator('[data-origin-panel][data-bridge-ready="true"]');
  const language = panel.locator('select[aria-label="原站提交语言"]');
  const row = panel.locator('[data-origin-submissions] tr[data-submission-id="7331"]');
  async function submit() {
    await language.locator('option[value="2"]').waitFor({ state: 'attached' });
    assert.equal(await language.inputValue(), '2');
    await panel.getByRole('button', { name: '粘贴代码' }).click();
    await panel.locator('textarea').fill(code);
    await panel.locator('[data-origin-oneclick-submit]').click();
  }

  await submit();
  await page.waitForFunction(() => window.mockBridge.polls.length > 0);
  await row.filter({ hasText: '评测中' }).waitFor();
  await page.evaluate(() => { window.mockBridge.finish = true; });
  await row.filter({ hasText: '答案正确' }).waitFor();
  const success = await page.evaluate(() => window.mockBridge);
  assert.deepEqual(success.unexpected, []);
  assert.deepEqual(success.lists, ['100007']);
  assert.equal(success.posts.length, 1, 'B 题只提交一次');
  const form = new URLSearchParams(success.posts[0]);
  assert.deepEqual(Object.fromEntries(form), {
    questionId: '11115433', tagId: '4', subTagId: '1', doneQuestionId: '100007',
    language: '2', languageName: 'C++（clang++18）', content: code,
  });
  assert.ok(success.polls.length >= 2);
  for (const params of success.polls) {
    assert.deepEqual(params, { submissionId: '7331', tagId: '4', subTagId: '1' });
  }

  await page.reload({ waitUntil: 'domcontentloaded' });
  await row.filter({ hasText: '答案正确' }).waitFor();
  await page.evaluate(() => { window.mockBridge.mismatch = true; });
  await submit();
  await panel.getByText(/牛客题号与原站比赛清单不匹配/).first().waitFor();
  const blocked = await page.evaluate(() => window.mockBridge);
  assert.deepEqual(blocked.lists, ['100007']);
  assert.deepEqual(blocked.unexpected, []);
  assert.deepEqual(blocked.posts, [], '刷新或 B 题页面误返回 A 题时不得发起提交');
  assert.deepEqual(blocked.polls, [], '刷新后不再轮询终态记录');
  await row.filter({ hasText: '答案正确' }).waitFor();
  console.log('✔ 牛客 B 题薄扩展提交、判题轮询、刷新保留和错误题号拦截通过');
} finally {
  await browser.close();
}
