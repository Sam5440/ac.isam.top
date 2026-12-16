import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:3000');
assert.ok(['localhost', '127.0.0.1'].includes(base.hostname), '仅允许本地开发服务');
const extension = path.resolve('extensions/ac-bridge');
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium', headless: true, viewport: { width: 1280, height: 800 },
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
});
const website = 'https://chat.deepseek.com/';
const live = process.env.DEEPSEEK_LIVE === '1';
const mockComposer = `<section id="composer"><div><textarea id="chat-input"></textarea>
<button aria-label="发送">发送</button></div><input type="file" accept=".txt"></section>
<script>
  const file = document.querySelector('input');
  const send = document.querySelector('[aria-label="发送"]');
  window.uploads = [];
  file.onchange = async () => {
    const txt = file.files[0];
    uploads.push(await txt.text());
    const chip = document.createElement('span');
    chip.append(document.createTextNode(txt.name.slice(0, -4)), document.createElement('span'));
    chip.lastChild.textContent = '.txt';
    chip.dataset.uploadStatus = 'success';
    file.after(chip);
  };
  send.onclick = () => {
    window.submitted = document.querySelector('textarea').value;
    document.querySelector('textarea').value = '';
  };
</script>`;
try {
  const page = context.pages()[0];
  const visits = [];
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.url().startsWith(website)) visits.push(request);
  });
  let fixture = false;
  if (!live) await context.route(website + '**', (route) => route.fulfill({
    headers: { 'Content-Security-Policy': 'frame-ancestors ' + (fixture ? base.origin : "'none'") },
    contentType: 'text/html; charset=utf-8', body: fixture ? mockComposer : 'Frame policy test',
  }));
  await page.goto(base.origin + '/problems/atcoder/arc234_b', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'AI 对话', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'AI 对话', exact: true });
  const button = (name) => panel.getByRole('button', { name, exact: true });
  assert.equal(visits.length, 0);
  const refused = page.waitForEvent('requestfailed', {
    predicate: (request) => request.url() === website && request.isNavigationRequest(), timeout: 15000,
  }).catch(() => null);
  const response = page.waitForResponse((response) => response.url() === website && response.request().isNavigationRequest());
  await button('DeepSeek').click();
  const frame = panel.locator('iframe[title="DeepSeek 官网内嵌测试"]');
  await frame.waitFor({ timeout: 10000 });
  const result = await response;
  const policy = result.headers()['content-security-policy']?.match(/frame-ancestors[^;]+/i)?.[0];
  console.log(live ? '官网实测' : '模拟响应', result.status(), policy);
  if (!live) assert.equal(policy, "frame-ancestors 'none'");
  const initial = new URL(await frame.getAttribute('src'));
  assert.equal(initial.origin + initial.pathname, website);
  assert.match(initial.hash, /^#ac-bridge=[a-f0-9-]{36}$/);
  assert.equal(await panel.locator('[data-ac-deepseek-split]').count(), 0);
  await panel.locator('summary').filter({ hasText: 'AC-arc234_b.txt' }).waitFor();
  assert.equal(await panel.getByText('自动附加上下文').count(), 0);
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForFunction(() => {
      const dialog = document.querySelector('dialog[aria-label="AI 对话"]');
      const preview = dialog?.querySelector('iframe');
      return dialog && preview && dialog.offsetWidth <= innerWidth && dialog.scrollWidth <= dialog.clientWidth &&
        preview.offsetWidth === dialog.clientWidth && preview.offsetHeight > dialog.clientHeight * 0.75;
    });
  }
  if (policy?.includes("'none'")) {
    const failed = await refused;
    assert.equal(failed?.failure()?.errorText, 'net::ERR_BLOCKED_BY_RESPONSE');
    console.log('浏览器拒绝内嵌', failed.failure().errorText);
  }
  if (!live || policy?.includes("'none'")) {
    await panel.getByText('未连接到 DeepSeek 输入框').waitFor({ timeout: 8000 });
    await button('改用同窗分屏').waitFor();
  }
  if (live) await panel.screenshot({ path: '/tmp/ac-deepseek-embed-mobile.png' });
  assert.equal(visits.length, 1);
  assert.equal(visits[0].method(), 'GET');
  assert.equal(visits[0].headers().referer, undefined);
  assert.equal(context.pages().length, 1);
  if (!live) {
    fixture = true;
    const next = page.waitForRequest((request) => request.url() === website && request.isNavigationRequest());
    await button('新建对话').click();
    await next;
    assert.equal(context.pages().length, 1);
    assert.equal(await panel.locator('iframe').count(), 1);
    assert.notEqual(new URL(await frame.getAttribute('src')).hash, initial.hash);
    const child = frame.contentFrame();
    const file = child.locator('#composer [data-ac-deepseek-file]');
    await file.waitFor({ timeout: 6000 });
    assert.match(await file.innerText(), /AC-arc234_b.txt/);
    const input = child.locator('#chat-input');
    await input.fill('帮我看本题');
    await input.press('Enter');
    await child.locator('[data-ac-deepseek-bar][data-state="confirm"]').waitFor();
    await panel.locator('summary').click();
    const before = Number(await file.getAttribute('data-bytes'));
    await button('样例').click();
    await panel.locator('summary').click();
    const childPage = page.frames().find((item) => item.url().startsWith(website));
    await childPage.waitForFunction((before) => Number(document.querySelector('[data-ac-deepseek-file]')?.dataset.bytes) < before, before);
    await child.locator('[data-ac-deepseek-bar][data-state="idle"]').waitFor();
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForFunction(() => window.__ysMonaco?.editor?.getModel(), null, { timeout: 15000 });
    const revision = await file.getAttribute('data-revision');
    await page.evaluate(() => window.__ysMonaco.editor.setValue('int main(){return 234;}'));
    await childPage.waitForFunction((revision) => Number(document.querySelector('[data-ac-deepseek-file]')?.dataset.revision) > revision, Number(revision));
    await panel.locator('summary').click();
    await panel.locator('pre').filter({ hasText: 'int main(){return 234;}' }).waitFor();
    const preview = await panel.locator('pre').textContent();
    await panel.locator('summary').click();
    assert.equal(await file.count(), 1);
    assert.deepEqual(await childPage.evaluate(() => uploads), []);
    assert.equal(await input.inputValue(), '帮我看本题');
    await child.getByRole('button', { name: '附加并发送' }).click();
    await childPage.waitForFunction(() => window.submitted === '帮我看本题', null, { timeout: 5000 });
    const texts = await childPage.evaluate(() => uploads);
    assert.equal(texts.length, 1);
    assert.equal(texts[0], preview);
    assert.match(texts[0], /arc234_b/);
    assert.doesNotMatch(texts[0], /### 样例 1/);
    console.log('允许内嵌的模拟输入区：预打包、取消旧确认、调整样例与代码、保留草稿、上传内容与预览一致');
    fixture = false;
    await button('新建对话').click();
    await button('改用同窗分屏').waitFor({ timeout: 8000 });
    fixture = true;
    const opening = context.waitForEvent('page');
    await button('改用同窗分屏').click();
    const split = await opening;
    await panel.getByText('已关联 DeepSeek 分屏').waitFor({ timeout: 8000 });
    await split.locator('[data-ac-deepseek-file]').waitFor();
    assert.equal(await panel.locator('pre').textContent(), preview);
    assert.deepEqual(await split.evaluate(() => window.uploads), []);
    console.log('拒绝内嵌后手动切换同窗分屏，保留当前题目与调整后的 TXT');
  }
  await button('站内 AI').click();
  await frame.waitFor({ state: 'detached' });
  console.log('本地内嵌入口、桌面和手机尺寸、单页与切换清理通过');
} finally {
  await context.close();
}
