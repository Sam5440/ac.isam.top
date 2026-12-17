import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const SETTINGS_KEY = 'stmt-settings-v1';

const INITIAL_SETTINGS = {
  theme: 'light',
  aiProviders: {
    activeId: 'p1',
    list: [
      {
        id: 'p1',
        name: '测试',
        apiFormat: 'openai',
        baseUrl: 'https://example.invalid/v1',
        apiKey: 'sk-local-mock',
        models: ['demo'],
      },
    ],
  },
  aiAssign: {
    chat: { providerId: 'p1', model: 'demo', thinking: 'off', proxy: true, proxyOverride: 'proxy' },
  },
  chat: { source: 'inline' },
};

const cppBody = Array.from({ length: 120 }, (_, i) => `int value${i} = ${i};`).join('\n');
const htmlBody = [
  '<div id="app">',
  '  <h2 id="heading">独立窗口演示</h2>',
  '  <button id="inc">加一</button>',
  '  <span id="cnt">0</span>',
  '  <script>',
  "    document.getElementById('inc').onclick = () => {",
  "      const el = document.getElementById('cnt');",
  '      el.textContent = String(Number(el.textContent) + 1);',
  '    };',
  '  </script>',
  '</div>',
].join('\n');

async function mockChat(route) {
  const lastUser =
    [...(route.request().postDataJSON()?.body?.messages || [])].reverse().find((m) => m.role === 'user')
      ?.content || '';
  let content = '普通文字回答。';
  if (lastUser.includes('长代码')) content = ['这里是 120 行 C++：', '```cpp', cppBody, '```'].join('\n');
  else if (lastUser.includes('短代码')) content = ['简短示例：', '```cpp', 'int main() { return 0; }', '```'].join('\n');
  else if (lastUser.includes('网页')) content = ['为你生成的网页：', '```html', htmlBody, '```'].join('\n');
  return route.fulfill({ json: { choices: [{ message: { content } }] } });
}

const browser = await chromium.launch({ channel: 'chromium', headless: true });

try {
  // ---------- 1. 桌面端：消息正文代码块默认折叠 + 独立窗口打开 + 下载 ----------
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: 'block',
    acceptDownloads: true,
  });
  await context.route('**/api/ai/proxy', mockChat);
  await context.addInitScript(
    ([settingsKey, settingsJson]) => {
      try {
        localStorage.setItem('ac-seen-version-v1', '99.99.99');
        if (!localStorage.getItem(settingsKey)) localStorage.setItem(settingsKey, settingsJson);
      } catch {}
    },
    [SETTINGS_KEY, JSON.stringify(INITIAL_SETTINGS)],
  );

  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto(`${base}/problems/atcoder/abc007_1`, { waitUntil: 'domcontentloaded' });
  const fab = page.getByRole('button', { name: 'AI 对话', exact: true });
  await fab.waitFor({ state: 'visible', timeout: 60_000 });
  await fab.click();

  const panel = page.getByRole('dialog', { name: 'AI 对话', exact: true });
  await panel.waitFor({ state: 'visible', timeout: 30_000 });
  const input = panel.getByLabel('向 AI 提问');
  const sendBtn = panel.getByRole('button', { name: '发送', exact: true });
  const rightSidebar = panel.locator('[data-chat-sidebar="right"]');

  // 0) 预设问题里的「动画讲解」一键填入 shadcn/ui 网页动画要求
  const animatePreset = panel.getByRole('button', { name: '动画讲解', exact: true });
  await animatePreset.waitFor({ state: 'visible', timeout: 15_000 });
  await animatePreset.click();
  const presetText = await input.inputValue();
  assert.match(presetText, /网页动画/);
  assert.match(presetText, /shadcn\/ui/);
  assert.match(presetText, /<!doctype html>/);
  await input.fill('');

  // 1) 120 行 C++：默认折叠成前 5 行
  await input.fill('请给我长代码');
  await sendBtn.click();
  const fold = panel.locator('.chat-code-fold').first();
  await fold.waitFor({ state: 'visible', timeout: 15_000 });
  const foldPre = fold.locator('pre.code-block');
  assert.equal(await foldPre.locator('code').innerText(), Array.from({ length: 5 }, (_, i) => `int value${i} = ${i};`).join('\n'));
  const toggle = fold.locator('button.chat-code-fold-toggle');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(await toggle.innerText(), '展开全部 120 行（已折叠 115 行）');
  assert.equal(await rightSidebar.count(), 0, '纯代码对话不应自动展开右侧栏');

  // 点击展开后可看到完整 120 行，再次点击收回到 5 行
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  assert.match(await toggle.innerText(), /收起，仅显示前 5 行/);
  assert.equal((await foldPre.locator('code').innerText()).split('\n').length, 120);
  await toggle.click();
  assert.equal((await foldPre.locator('code').innerText()).split('\n').length, 5);

  // 2) 短 C++ 代码不折叠
  await input.fill('请给我短代码');
  await sendBtn.click();
  await panel.getByText('int main() { return 0; }', { exact: false }).waitFor({ timeout: 15_000 });
  assert.equal(await panel.locator('.chat-code-fold').count(), 1, '只有超过 100 行的 C++ 才折叠');

  // 3) 网页对话：消息正文折叠，右侧栏自动展开并可打开独立窗口 / 下载
  await input.fill('请给我一个网页');
  await sendBtn.click();
  await rightSidebar.waitFor({ state: 'visible', timeout: 15_000 });
  assert.equal(await panel.locator('.chat-code-fold').count(), 2, 'HTML 代码块同样按 10 行阈值折叠');

  const [popup] = await Promise.all([
    context.waitForEvent('page', { timeout: 15_000 }),
    rightSidebar.getByRole('button', { name: '在新窗口打开网页', exact: true }).click(),
  ]);
  await popup.waitForLoadState('domcontentloaded');
  assert.match(popup.url(), /^blob:/);
  assert.equal(await popup.locator('#heading').innerText(), '独立窗口演示');
  await popup.locator('#inc').click();
  assert.equal(await popup.locator('#cnt').innerText(), '1');
  assert.match(await popup.title(), /独立窗口演示|AI 生成的网页/);
  await popup.close();

  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 15_000 }),
    rightSidebar.getByRole('button', { name: '下载网页文件', exact: true }).click(),
  ]);
  assert.match(download.suggestedFilename(), /\.html$/);
  const saved = await readFile(await download.path(), 'utf8');
  assert.match(saved, /^<!doctype html>/);
  assert.match(saved, /id="heading"/);
  assert.match(saved, /data-ac-chat-preview/);

  // 4) 源码视图下同样可以打开独立窗口与下载
  await rightSidebar.getByRole('button', { name: '源码', exact: true }).click();
  await rightSidebar.getByRole('button', { name: '在新窗口打开网页', exact: true }).waitFor();

  assert.deepEqual(pageErrors, []);
  await context.close();

  // ---------- 2. 移动端 390x780：消息正文折叠同样生效且可点击展开 ----------
  const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, serviceWorkers: 'block' });
  await mobileCtx.route('**/api/ai/proxy', mockChat);
  await mobileCtx.addInitScript(
    ([settingsKey, settingsJson]) => {
      try {
        localStorage.setItem('ac-seen-version-v1', '99.99.99');
        localStorage.setItem(settingsKey, settingsJson);
      } catch {}
    },
    [SETTINGS_KEY, JSON.stringify(INITIAL_SETTINGS)],
  );
  const mobilePage = await mobileCtx.newPage();
  const mobileErrors = [];
  mobilePage.on('pageerror', (err) => mobileErrors.push(err.message));

  await mobilePage.goto(`${base}/problems/atcoder/abc007_1`, { waitUntil: 'domcontentloaded' });
  await mobilePage.getByRole('button', { name: 'AI 对话', exact: true }).click();
  const mPanel = mobilePage.getByRole('dialog', { name: 'AI 对话', exact: true });
  await mPanel.waitFor({ state: 'visible', timeout: 30_000 });
  await mPanel.getByLabel('向 AI 提问').fill('请给我长代码');
  await mPanel.getByRole('button', { name: '发送', exact: true }).click();

  const mFold = mPanel.locator('.chat-code-fold').first();
  await mFold.waitFor({ state: 'visible', timeout: 15_000 });
  const mToggle = mFold.locator('button.chat-code-fold-toggle');
  assert.equal((await mFold.locator('pre.code-block code').innerText()).split('\n').length, 5);
  await mToggle.click();
  assert.equal((await mFold.locator('pre.code-block code').innerText()).split('\n').length, 120);
  assert.equal(await mPanel.locator('[data-chat-sidebar]').count(), 0, '移动端不渲染左右侧边栏');

  assert.deepEqual(mobileErrors, []);
  await mobileCtx.close();

  console.log('消息正文代码块折叠、独立窗口打开与下载通过');
} finally {
  await browser.close();
}
