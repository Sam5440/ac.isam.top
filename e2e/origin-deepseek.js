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
      body: `<button data-ac-deepseek-split="${session}">打开</button><script>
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
    if (url.origin === deepseek) return route.fulfill({ headers: { 'Content-Security-Policy': "frame-ancestors 'none'" }, contentType: 'text/html; charset=utf-8', body: sample });
    return route.abort();
  });
  const parent = context.pages()[0];
  await parent.goto(site);
  await parent.waitForFunction(() => log.some(({ payload }) => payload.caps?.includes('DEEPSEEK_TXT') && payload.caps.includes('DEEPSEEK_SPLIT')));
  const worker = context.serviceWorkers()[0];
  await parent.evaluate(() => document.querySelector('button').click());
  assert.equal(context.pages().length, 1);
  const opened = context.waitForEvent('page');
  await parent.locator('button').click();
  const target = await opened;
  for (const mode of ['cancel', 'switch', 'close']) {
    const key = mode === 'cancel' ? session : crypto.randomUUID();
    if (key !== session) {
      await parent.bringToFront();
      await parent.locator('button').evaluate((button, key) => button.dataset.acDeepseekSplit = key, key);
      await parent.locator('button').click();
    }
    await target.waitForURL(`${deepseek}/#ac-bridge=${key}`);
    await parent.waitForFunction((key) => log.some(({payload}) => payload.session === key && payload.mode === 'split' && payload.state === 'ready'), key);
    const tabs = await worker.evaluate(async () => (await chrome.tabs.query({})).map(({ windowId, splitViewId }) => ({ windowId, splitViewId })));
    assert.equal(tabs.length, 2);
    assert.ok(tabs[0].splitViewId >= 0);
    assert.deepEqual(tabs[0], tabs[1]);
    await target.bringToFront();
    const input = target.locator('textarea');
    const bar = target.locator('[data-ac-deepseek-bar]');
    const confirm = target.locator('[data-ac-deepseek-bar][data-state="confirm"]');
    await bar.waitFor();
    await bar.locator('[data-ac-deepseek-file]').waitFor();
    if (mode === 'switch') {
      await target.evaluate(() => {
        const file = document.querySelector('input[type="file"]');
        file.remove();
        document.querySelector('textarea').addEventListener('paste', (event) => {
          event.preventDefault();
          file.files = event.clipboardData.files;
          file.dispatchEvent(new Event('change'));
        });
      });
    }
    await input.fill('我的问题');
    await target.evaluate(() => document.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    await target.locator('[data-ac-deepseek-send]').evaluate((button) => button.click());
    assert.equal(await bar.getAttribute('data-state'), 'idle');
    assert.equal(await target.locator('dialog').count(), 0);
    if (mode === 'close') {
      await target.close();
      await parent.waitForFunction((key) => log.some(({payload}) => payload.session === key && payload.state === 'closed'), key);
      break;
    }
    await target.getByText('发送', { exact: true }).click();
    await confirm.waitFor();
    await target.locator('[data-ac-deepseek-cancel]').click();
    await target.locator('[data-ac-deepseek-bar][data-state="idle"]').waitFor();
    assert.equal(await target.evaluate(() => sends), 0);
    assert.deepEqual(await target.evaluate(() => uploads), []);
    await input.press('Enter');
    await confirm.getByText('附加并发送').click();
    await parent.waitForFunction(([key, chat]) => log.some(({payload}) => payload.session === key && payload.state === 'linked' && payload.path === chat), [key, chat]);
    assert.deepEqual(await target.evaluate(() => uploads), ['样例上下文']);
    assert.equal(await target.evaluate(() => sends), 1);
    await input.fill('切换对话测试');
    await input.press('Enter');
    await confirm.waitFor();
    if (mode === 'cancel') {
      await parent.evaluate((session) => window.postMessage({ ns: 'ac-bridge', v:1, type:'DEEPSEEK_CLOSE', payload:{session} }, location.origin), key);
      await bar.waitFor({ state: 'detached' });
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
  }
  console.log('DeepSeek 同窗分屏、真实点击、行内确认、取消、自动 TXT、发送、书签、解绑、切换和关闭通过');
} finally {
  await context.close();
}
