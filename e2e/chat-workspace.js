import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const extension = path.resolve('extensions/ac-bridge');
const origin = 'https://chat.deepseek.com';
const legacyPath = '/a/chat/s/11111111-1111-4111-8111-111111111111';
const powChallenge = {
  algorithm: 'DeepSeekHashV1',
  challenge: 'f93426a6aff4a3905caaba5eac6f475ff24d0dd28d39c57501ed6c39a7216ce7',
  salt: 'abc123',
  signature: 'sig-workspace',
  difficulty: 1,
  expire_at: 1700000000,
  target_path: '/api/v0/chat/completion',
};
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium', headless: true, viewport: { width: 390, height: 780 }, hasTouch: true,
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
});
const errors = [];
const requests = [];
const dsRequests = [];
const dsCompletions = [];
const answer = '可以这样写：\n```cpp\n#include <cstdio>\nint main(){int a;scanf("%d",&a);printf("%d",a+1);}\n```';
let dsSessionSeq = 0;

function sseFor(content, readyId, reasoning) {
  return [
    `event: ready\ndata: ${JSON.stringify({ request_message_id: readyId - 1, response_message_id: readyId, model_type: 'default' })}\n\n`,
    `data: ${JSON.stringify({ v: { response: { message_id: readyId, parent_id: readyId - 1, role: 'ASSISTANT', status: 'WIP', fragments: [{ id: 1, type: 'THINK', content: reasoning }] } } })}\n\n`,
    `data: ${JSON.stringify({ p: 'response/fragments', o: 'APPEND', v: [{ id: 2, type: 'RESPONSE', content }] })}\n\n`,
    `event: title\ndata: ${JSON.stringify({ content: 'DeepSeek 对话' })}\n\n`,
    `data: ${JSON.stringify({ p: 'response/status', o: 'SET', v: 'FINISHED' })}\n\n`,
    `event: close\ndata: ${JSON.stringify({ click_behavior: 'none', auto_resume: false })}\n\n`,
  ].join('');
}

try {
  // 已登录的 DeepSeek 官网标签页：content script 会把 userToken / deviceId 同步给扩展
  await context.route(`${origin}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.resourceType() === 'document') {
      return route.fulfill({
        headers: { 'Content-Security-Policy': "frame-ancestors 'none'" },
        contentType: 'text/html; charset=utf-8',
        body: '<!doctype html><html><body>DeepSeek mock</body></html>',
      });
    }
    const entry = {
      path: url.pathname,
      method: request.method(),
      headers: request.headers(),
      body: request.postData() ? JSON.parse(request.postData()) : null,
    };
    dsRequests.push(entry);
    if (url.pathname === '/api/v0/chat/create_pow_challenge') {
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ code: 0, data: { biz_code: 0, biz_data: { challenge: powChallenge } } }) });
    }
    if (url.pathname === '/api/v0/chat_session/create') {
      dsSessionSeq += 1;
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ code: 0, data: { biz_code: 0, biz_data: { chat_session: { id: `ds-session-${dsSessionSeq}` } } } }) });
    }
    if (url.pathname === '/api/v0/chat/completion') {
      dsCompletions.push(entry);
      const second = entry.body?.parent_message_id != null;
      const content = second ? '第二轮 DeepSeek 回答' : '第一轮 DeepSeek 回答';
      const readyId = second ? 21 : 11;
      return route.fulfill({
        contentType: 'text/event-stream; charset=utf-8',
        body: sseFor(content, readyId, '思考：先看题目与样例。'),
      });
    }
    if (url.pathname === '/api/v0/chat/stop_stream') {
      return route.fulfill({ contentType: 'application/json', body: '{"code":0,"data":{"biz_code":0,"biz_data":{}}}' });
    }
    return route.fulfill({ contentType: 'application/json', body: '{"code":0,"data":{"biz_code":0,"biz_data":{}}}' });
  });
  await context.route('**/api/ai/proxy', (route) => {
    requests.push(route.request().postDataJSON().body.messages);
    return route.fulfill({ json: { choices: [{ message: { content: answer } }] } });
  });

  const authPage = context.pages()[0];
  await authPage.goto(`${origin}/`, { waitUntil: 'load' });
  await authPage.evaluate(() => {
    localStorage.setItem('deepseek-device-id:chat', 'device-workspace');
    localStorage.setItem('userToken', JSON.stringify({ value: 'ws-token' }));
  });
  await authPage.reload({ waitUntil: 'load' });
  await authPage.waitForTimeout(400);

  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  const panel = page.getByRole('dialog', { name: 'AI 对话', exact: true });
  const button = (name) => panel.getByRole('button', { name, exact: true });
  const input = panel.getByLabel('向 AI 提问');
  await page.addInitScript((legacy) => {
    if (window !== window.top) return;
    localStorage.setItem('ac-seen-version-v1', '99.99.99');
    if (!localStorage.getItem('stmt-settings-v1')) {
      localStorage.setItem('stmt-settings-v1', JSON.stringify({
        aiProviders: { activeId: 'test', list: [{ id: 'test', name: '测试', baseUrl: 'https://example.invalid/v1', apiKey: 'mock-local-only', models: ['demo'] }] },
        aiAssign: { chat: { providerId: 'test', model: 'demo', proxy: true, proxyOverride: 'proxy' } },
        chat: { source: 'inline' },
      }));
    }
    if (!localStorage.getItem('stmt-chat-group-v1-abc001_2')) {
      localStorage.setItem('stmt-chat-group-v1-abc001_2', JSON.stringify({ title: '风力', platform: 'atcoder' }));
      localStorage.setItem('stmt-chat-v1-abc001_2', JSON.stringify([{ role: 'user', content: '上一道题' }]));
      localStorage.setItem('stmt-chat-group-v1-abc007_1', JSON.stringify({
        title: 'A + B Problem',
        platform: 'atcoder',
        links: [{ path: legacy, updatedAt: 1700000000000, title: '旧版 DeepSeek 对话' }],
      }));
    }
  }, legacyPath);
  await page.goto(`${base}/problems/atcoder/abc007_1`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'AI 对话', exact: true }).click();
  await input.waitFor();

  // 1. 站内 AI 运行链路：重试、C++ 实跑与自定义样例
  await input.fill('试跑验证');
  await button('发送').click();
  await button('运行 C++').waitFor();
  assert.equal(await input.inputValue(), '');
  await button('重新生成').click();
  await page.waitForFunction(() => document.querySelector('dialog')?.textContent.includes('重新生成'));
  await button('运行 C++').click();
  assert.equal(requests.length, 2);
  assert.equal(requests[1].filter((message) => message.role === 'user').length, 1);
  await button('自定义输入').click();
  await panel.getByLabel('输入 1', { exact: true }).fill('4');
  await panel.getByLabel('期望输出 1').fill('5');
  await button('运行代码').click();
  await panel.locator('[data-verdict="AC"]').waitFor({ timeout: 90000 });
  await button('关闭代码试跑').click();

  // 2. 跨题历史与草稿隔离
  await button('新建对话').click();
  await button('给点提示').waitFor();
  await input.fill('保留草稿');
  await button('会话历史').click();
  await panel.getByLabel('搜索会话').fill('风力');
  await panel.getByText('默认会话', { exact: true }).click();
  await input.waitFor();
  assert.equal(await input.inputValue(), '');
  await panel.getByText('上一道题', { exact: true }).waitFor();
  await button('返回当前题').click();
  assert.equal(await input.inputValue(), '保留草稿');

  // 3. 旧 DeepSeek 书签：不再使用分屏，点击在新标签打开原会话
  await button('会话历史').click();
  await panel.getByLabel('搜索会话').fill('旧版 DeepSeek');
  await panel.getByText('DeepSeek 旧书签', { exact: false }).waitFor();
  const openedPages = [];
  context.on('page', (tab) => openedPages.push(tab));
  await panel.getByText('旧版 DeepSeek 对话', { exact: true }).click();
  for (let i = 0; i < 30 && !openedPages.length; i += 1) await page.waitForTimeout(100);
  assert.equal(openedPages.length, 1);
  await openedPages[0].waitForURL(`${origin}${legacyPath}`, { timeout: 6000 });
  await openedPages[0].close();

  // 4. 切换到 DeepSeek：与站内 AI 共用浮窗、上下文、试跑与消息界面
  await button('DeepSeek').click();
  await panel.getByPlaceholder('向 DeepSeek 提问…').waitFor({ timeout: 10000 });
  await button('新建对话').click();
  const modelButton = panel.getByRole('button', { name: '选择模型' });
  assert.match(await modelButton.innerText(), /DeepSeek 快速模式/);
  await modelButton.click();
  await panel.getByRole('option', { name: /DeepSeek 深度思考 \+ 联网搜索/ }).click();
  assert.match(await modelButton.innerText(), /DeepSeek 深度思考 \+ 联网搜索/);

  await input.fill('第一轮 DeepSeek');
  await button('发送').click();
  await panel.getByText('第一轮 DeepSeek 回答', { exact: true }).waitFor({ timeout: 15000 });
  assert.equal(await input.inputValue(), '');
  assert.equal(dsCompletions.length, 1);
  const firstBody = dsCompletions[0].body;
  assert.equal(firstBody.chat_session_id, 'ds-session-1');
  assert.equal(firstBody.parent_message_id, null);
  assert.equal(firstBody.thinking_enabled, true);
  assert.equal(firstBody.search_enabled, true);
  assert.match(firstBody.prompt, /\[系统指令\]/);
  assert.match(firstBody.prompt, /当前题目/);
  assert.match(firstBody.prompt, /第一轮 DeepSeek/);
  const firstAuth = dsCompletions[0].headers.authorization;
  assert.equal(firstAuth, 'Bearer ws-token');
  assert.equal(dsCompletions[0].headers['x-device-id'], 'device-workspace');
  const powHeader = dsCompletions[0].headers['x-ds-pow-response'];
  assert.ok(powHeader, '完成请求必须带 X-DS-PoW-Response');
  const pow = JSON.parse(Buffer.from(powHeader, 'base64').toString('utf8'));
  assert.equal(pow.answer, 0);
  assert.equal(pow.target_path, '/api/v0/chat/completion');
  assert.equal(pow.signature, 'sig-workspace');
  assert.ok(dsRequests.some((item) => item.path === '/api/v0/chat/create_pow_challenge'));
  assert.equal(dsRequests.filter((item) => item.path === '/api/v0/chat_session/create').length, 1);

  // 第二轮复用 DeepSeek 会话与 parent_message_id，只发送新消息正文，并保留深度思考 + 联网搜索
  await input.fill('第二轮 DeepSeek');
  await button('发送').click();
  await panel.getByText('第二轮 DeepSeek 回答', { exact: true }).waitFor({ timeout: 15000 });
  assert.equal(dsCompletions.length, 2);
  const secondBody = dsCompletions[1].body;
  assert.equal(secondBody.chat_session_id, 'ds-session-1');
  assert.equal(secondBody.parent_message_id, 11);
  assert.equal(secondBody.prompt, '第二轮 DeepSeek');
  assert.equal(secondBody.thinking_enabled, true);
  assert.equal(secondBody.search_enabled, true);
  assert.equal(dsRequests.filter((item) => item.path === '/api/v0/chat_session/create').length, 1);
  assert.equal(dsCompletions[1].headers.authorization, 'Bearer ws-token');

  // 会话与 DeepSeek 会话映射都保存在本机；刷新后仍停留在 DeepSeek 并可继续
  const saved = await page.evaluate(() => ({
    sessions: JSON.parse(localStorage.getItem('stmt-chat-sessions-v1-abc007_1')),
    mapping: JSON.parse(localStorage.getItem('ac-deepseek-conv-v1')),
    settings: JSON.parse(localStorage.getItem('stmt-settings-v1')),
  }));
  assert.ok(saved.sessions.sessions.some((item) => item.messages.some((msg) => msg.content === '第二轮 DeepSeek 回答')));
  assert.ok(saved.mapping?.conversations && Object.keys(saved.mapping.conversations).length >= 1);
  assert.equal(saved.settings.chat.source, 'deepseek');
  assert.equal(saved.settings.chat.deepseekModel, 'deepseek-reasoner-search');

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'AI 对话', exact: true }).click();
  await panel.getByPlaceholder('向 DeepSeek 提问…').waitFor({ timeout: 10000 });
  await panel.getByText('第二轮 DeepSeek 回答', { exact: true }).waitFor();
  assert.equal(await panel.getByRole('button', { name: 'DeepSeek', exact: true }).getAttribute('aria-pressed'), 'true');

  // 切到站内 AI 再切回 DeepSeek：消息与会话不变，输入框仍可用
  await button('站内 AI').click();
  await panel.getByPlaceholder('向 AI 提问…').waitFor();
  await panel.getByText('第二轮 DeepSeek 回答', { exact: true }).waitFor();
  await button('DeepSeek').click();
  await panel.getByPlaceholder('向 DeepSeek 提问…').waitFor();
  assert.equal(await input.isDisabled(), false);

  // 设置页可看到并调整默认对话来源与 DeepSeek 模型
  await page.goto(`${base}/settings#ai`, { waitUntil: 'domcontentloaded' });
  const sourceGroup = page.getByRole('radiogroup', { name: '默认对话来源' });
  await sourceGroup.waitFor();
  assert.equal(await sourceGroup.getByRole('radio', { name: 'DeepSeek' }).getAttribute('aria-checked'), 'true');
  const modelGroup = page.getByRole('radiogroup', { name: 'DeepSeek 模型' });
  assert.equal(await modelGroup.getByRole('radio', { name: '深度思考 + 搜索' }).getAttribute('aria-checked'), 'true');
  await page.getByText(/DeepSeek 网页版就绪/).waitFor();

  assert.deepEqual(errors, []);
  console.log('移动浮窗、重试、C++ 实跑、跨题续聊、草稿隔离、旧书签新标签、DeepSeek 扩展代理、模型切换、多轮会话与设置同步通过');
} catch (error) {
  console.error(errors, (await context.pages()[1]?.getByRole('dialog', { name: 'AI 对话', exact: true }).innerText({ timeout: 800 }).catch(() => '')).slice(-500));
  throw error;
} finally {
  await context.close();
}
