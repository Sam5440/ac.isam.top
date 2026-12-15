import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';

const extension = path.resolve(process.env.EXT_DIR || 'extensions/ac-bridge');
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium', headless: true,
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
});
const session = crypto.randomUUID();
const chat = `/a/chat/s/${crypto.randomUUID()}`;
const site = 'https://ac.yslsy.top';
const deepseek = 'https://chat.deepseek.com';
const sample = `<div><textarea id="chat-input"></textarea><input type="file" accept=".txt"><button aria-label="发送">发送</button></div>
<script>
  const file = document.querySelector('input');
  const send = document.querySelector('button');
  const text = document.querySelector('textarea');
  window.sends = 0;
  window.uploads = [];
  file.onchange = async () => {
    send.disabled = true;
    const label = document.createElement('span');
    label.textContent = file.files[0].name;
    send.parentElement.append(label);
    uploads.push(await file.files[0].text());
    file.value = '';
    setTimeout(() => send.disabled = false, 250);
  };
  send.onclick = () => {
    window.sends++;
    text.value = '';
    history.replaceState(null, '', '${chat}');
  };
</script>`;
try {
  context.setDefaultTimeout(6000);
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === site) return route.fulfill({
      contentType: 'text/html; charset=utf-8',
      headers: { 'Cross-Origin-Opener-Policy': 'same-origin' },
      body: `<button data-ac-deepseek-popup="${session}">打开</button><script>
      window.log = [];
      window.listener = ({ data }) => {
        if (data.ns !== 'ac-bridge') return;
        log.push(data);
        if (data.type === 'DEEPSEEK_REQUEST') {
          window.postMessage({ ...data, type:'DEEPSEEK_CONTEXT', payload:{ session:data.payload.session, text:'样例上下文', label:'测试 A' } }, location.origin);
        }
      };
      window.addEventListener('message', listener);
      </script>`,
    });
    if (url.origin === deepseek) return route.fulfill({ contentType: 'text/html; charset=utf-8', body: sample });
    return route.abort();
  });
  const parent = context.pages()[0];
  await parent.goto(site);
  await parent.waitForFunction(() => log.some(({ payload }) => payload.caps?.includes('DEEPSEEK_TXT')));
  for (const mode of ['popup', 'iframe']) {
    let target;
    const key = mode === 'popup' ? session : crypto.randomUUID();
    if (mode === 'popup') {
      const opened = context.waitForEvent('page');
      await parent.locator('button').click();
      target = await opened;
      await target.waitForURL(`${deepseek}/#ac-bridge=${key}`);
      await target.bringToFront();
    } else {
      await parent.bringToFront();
      await parent.evaluate((url) => {
        const frame = document.createElement('iframe');
        frame.src = url;
        document.body.append(frame);
      }, `${deepseek}/#ac-bridge=${key}`);
    }
    await parent.waitForFunction((key) => log.some(({payload}) => payload.session === key && payload.state === 'ready'), key);
    if (mode === 'iframe') target = parent.frames().find((frame) => frame.url().includes(key));
    const input = target.locator('textarea');
    await input.fill('我的问题');
    await target.evaluate(() => document.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    assert.equal(await target.locator('dialog').count(), 0);
    await target.getByText('发送', { exact: true }).click();
    await target.getByText('取消', { exact: true }).click();
    await target.locator('dialog').waitFor({ state: 'detached' });
    assert.equal(await target.evaluate(() => sends), 0);
    assert.deepEqual(await target.evaluate(() => uploads), []);
    await input.press('Enter');
    await target.getByText('附加并发送').click();
    await parent.waitForFunction(([key, chat]) => log.some(({payload}) => payload.session === key && payload.state === 'linked' && payload.path === chat), [key, chat]);
    assert.deepEqual(await target.evaluate(() => uploads), ['样例上下文']);
    assert.equal(await target.evaluate(() => sends), 1);
    await input.fill('切换对话测试');
    await input.press('Enter');
    await target.getByText('附加并发送').waitFor();
    if (mode === 'popup') {
      await parent.evaluate((session) => window.postMessage({ ns: 'ac-bridge', v:1, type:'DEEPSEEK_CLOSE', payload:{session} }, location.origin), key);
      await target.locator('dialog').waitFor({ state: 'detached' });
    } else {
      await target.evaluate(() => history.pushState(null, '', '/'));
      await target.getByText('附加并发送').click();
      await target.getByRole('alert').waitFor();
      await target.getByRole('button', { name: '关闭提示' }).click();
    }
    assert.equal(await target.evaluate(() => sends), 1);
    assert.deepEqual(await target.evaluate(() => uploads), ['样例上下文']);
    await input.fill('普通发送');
    await target.getByText('发送', { exact: true }).click();
    assert.equal(await target.evaluate(() => sends), 2);
    assert.deepEqual(await target.evaluate(() => uploads), ['样例上下文']);
    if (mode === 'popup') await target.close();
    console.log(`DeepSeek ${mode}：真实点击、取消、回车确认、TXT 上传、发送、书签、解绑或切换通过`);
  }
} finally {
  await context.close();
}
