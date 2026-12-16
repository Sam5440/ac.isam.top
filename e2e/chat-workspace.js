import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const extension = path.resolve('extensions/ac-bridge');
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium', headless: true, viewport: { width: 390, height: 780 }, hasTouch: true,
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
});
const page = context.pages()[0];
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
const panel = page.getByRole('dialog', { name: 'AI 对话', exact: true });
const button = (name) => panel.getByRole('button', { name, exact: true });
const input = panel.getByLabel('向 AI 提问');
const requests = [];
const answer = '可以这样写：\n```cpp\n#include <cstdio>\nint main(){int a;scanf("%d",&a);printf("%d",a+1);}\n```';
const linked = `/a/chat/s/${crypto.randomUUID()}`;
try {
  await page.addInitScript(() => {
    if (window !== window.top) return;
    localStorage.setItem('ac-seen-version-v1', '99.99.99');
    localStorage.setItem('stmt-settings-v1', JSON.stringify({
      aiProviders: { activeId: 'test', list: [{ id: 'test', name: '测试', baseUrl: 'https://example.invalid/v1', apiKey: 'mock-local-only', models: ['demo'] }] },
      aiAssign: { chat: { providerId: 'test', model: 'demo', proxy: true, proxyOverride: 'proxy' } },
    }));
    localStorage.setItem('stmt-chat-group-v1-abc001_2', JSON.stringify({ title: '风力', platform: 'atcoder' }));
    localStorage.setItem('stmt-chat-v1-abc001_2', JSON.stringify([{ role: 'user', content: '上一道题' }]));
  });
  await context.route('**/api/ai/proxy', (route) => {
    requests.push(route.request().postDataJSON().body.messages);
    return route.fulfill({ json: { choices: [{ message: { content: answer } }] } });
  });
  await context.route('https://chat.deepseek.com/**', (route) => route.fulfill({
    headers: { 'Content-Security-Policy': "frame-ancestors 'none'" },
    contentType: 'text/html; charset=utf-8', body: `
    <section id="composer"><div><textarea id="chat-input"></textarea><input type="file" accept=".txt"><button aria-label="发送">发送</button></div></section>
    <script>
      const upload = document.querySelector('#composer input[type="file"]');
      const send = document.querySelector('#composer button[aria-label="发送"]');
      const draft = document.querySelector('#chat-input');
      window.uploads = 0;
      upload.onchange = async () => {
        window.uploads++;
        const file = upload.files[0];
        const chip = document.createElement('span');
        chip.dataset.uploadStatus = 'success';
        chip.textContent = file.name;
        window.uploaded = await file.text();
        upload.parentElement.append(chip);
      };
      send.onclick = () => { window.submitted = draft.value; draft.value = ''; history.replaceState(null, '', '${linked}'); };
    </script>` }));
  await page.goto(`${base}/problems/atcoder/abc007_1?deepseekEmbed=0`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'AI 对话', exact: true }).click();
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
  const opened = [];
  context.on('page', (tab) => opened.push(tab));
  await button('DeepSeek').click();
  const connected = panel.getByRole('status').filter({ hasText: '已关联 DeepSeek 分屏' });
  await connected.waitFor({ timeout: 10000 });
  assert.equal(await panel.locator('iframe').count(), 0);
  assert.equal(opened.length, 1);
  const [split] = opened;
  assert.match(split.url(), /^https:\/\/chat\.deepseek\.com\/#ac-bridge=[\da-f-]{36}$/i);
  await button('运行结果').click();
  await split.bringToFront();
  const draft = split.locator('#chat-input');
  await draft.fill('检查附件');
  const file = split.locator('[data-ac-deepseek-file]');
  const staged = async () => {
    await split.locator('#composer [data-ac-deepseek-file]').filter({ hasText: 'AC-abc007_1.txt' }).waitFor();
    assert.equal(await file.count(), 1);
    const { bytes, revision } = await file.evaluate(({ dataset }) => ({ bytes: Number(dataset.bytes), revision: dataset.revision }));
    assert.ok(Number.isInteger(bytes) && bytes > 0);
    assert.ok(revision);
    assert.equal(await draft.inputValue(), '检查附件');
    assert.equal(await split.evaluate(() => window.uploads), 0);
    assert.equal(await split.locator('#composer input[type="file"]').evaluate((control) => control.files.length), 0);
    return { bytes, revision };
  };
  const original = await staged();
  await page.bringToFront();
  await button('样例').click();
  await split.bringToFront();
  await split.waitForFunction(({ bytes, revision }) => {
    const current = document.querySelector('[data-ac-deepseek-file]')?.dataset;
    return current && current.revision !== revision && Number(current.bytes) < bytes;
  }, original);
  const updated = await staged();
  assert.notEqual(updated.revision, original.revision);
  assert.ok(updated.bytes < original.bytes);
  await split.getByRole('button', { name: '附加并发送', exact: true }).click();
  await panel.getByText('已记录本题的 DeepSeek 书签').waitFor();
  const { text, uploads, submitted } = await split.evaluate(() => ({ text: window.uploaded, uploads: window.uploads, submitted: window.submitted }));
  assert.equal(uploads, 1);
  assert.equal(submitted, '检查附件');
  assert.equal(Buffer.byteLength(text), updated.bytes);
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('stmt-chat-group-v1-abc007_1')).links.map((link) => link.path)), [linked]);
  assert.match(text, /当前题目/);
  assert.match(text, /abc007_1/);
  assert.doesNotMatch(text, /样例 1/);
  const providerKey = await page.evaluate(() => JSON.parse(localStorage.getItem('stmt-settings-v1')).aiProviders.list[0].apiKey);
  assert.ok(providerKey && !text.includes(providerKey));
  assert.doesNotMatch(text, /保留草稿|上一道题/);
  await page.bringToFront();
  await button('会话历史').click();
  const bookmark = panel.getByText(/DeepSeek 书签 ·/);
  await bookmark.waitFor();
  assert.equal(opened.length, 1);
  const reopen = async (trigger, path) => {
    const before = new URL(split.url()).hash;
    await trigger.click();
    await split.waitForURL((url) => url.origin === 'https://chat.deepseek.com' && url.pathname === path && url.hash.startsWith('#ac-bridge=') && url.hash !== before, { timeout: 6000 });
    await connected.waitFor({ timeout: 6000 });
    await split.locator('[data-ac-deepseek-bar]').waitFor();
    await page.bringToFront();
    return new URL(split.url()).hash.slice('#ac-bridge='.length);
  };
  const oldSession = await reopen(bookmark, linked);
  const reconnected = await reopen(button('重新关联'), linked);
  assert.notEqual(reconnected, oldSession);
  await page.evaluate((session) => {
    window.postMessage({ ns: 'ac-bridge', v: 1, type: 'DEEPSEEK_STATUS', payload: { session, mode: 'split', state: 'error' } }, location.origin);
  }, oldSession);
  assert.match(await panel.getByRole('status').innerText(), /已关联 DeepSeek 分屏/);
  await reopen(button('新建对话'), '/');
  assert.equal(opened.length, 1);
  await button('站内 AI').click();
  await split.locator('[data-ac-deepseek-bar]').waitFor({ state: 'detached' });
  assert.equal(await input.inputValue(), '保留草稿');
  assert.deepEqual(errors, []);
  console.log('移动浮窗、重试、C++ 实跑、跨题续聊、草稿隔离、分屏 TXT 暂存更新与确认上传、书签重开、新对话与解绑通过');
} catch (error) {
  console.error(errors, (await panel.innerText({ timeout: 800 }).catch(() => '')).slice(-500));
  throw error;
} finally {
  await context.close();
}
