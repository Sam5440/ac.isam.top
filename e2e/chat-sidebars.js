import assert from 'node:assert/strict';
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
  chat: {
    source: 'inline',
  },
};

const browser = await chromium.launch({ channel: 'chromium', headless: true });

try {
  // ---------- 1. 桌面端亮色主题：左右侧栏默认折叠、手动开关、HTML 自动展开渲染、双侧 + 四角缩放 ----------
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  let htmlSeq = 0;

  await context.route('**/api/ai/proxy', async (route) => {
    const body = route.request().postDataJSON()?.body;
    const lastUser = [...(body?.messages || [])].reverse().find((m) => m.role === 'user')?.content || '';
    let content = '普通文字回答。';
    if (lastUser.includes('纯代码')) {
      content = [
        '给你一段 C++ 解法：',
        '```cpp',
        '#include <iostream>',
        'int main() { std::cout << 42 << "\\n"; return 0; }',
        '```',
      ].join('\n');
    } else if (lastUser.includes('HTML')) {
      htmlSeq += 1;
      const n = htmlSeq;
      content = [
        `为你生成第 ${n} 版交互 HTML：`,
        '```html',
        `<div id="app"><h2 id="heading">HTML卡片${n}</h2><button id="inc" onclick="document.getElementById('cnt').textContent=String(Number(document.getElementById('cnt').textContent)+1)">加一</button><span id="cnt">0</span></div>`,
        '```',
      ].join('\n');
    }
    return route.fulfill({ json: { choices: [{ message: { content } }] } });
  });

  await context.addInitScript(
    ([settingsKey, settingsJson]) => {
      try {
        localStorage.setItem('ac-seen-version-v1', '99.99.99');
        if (!localStorage.getItem(settingsKey)) {
          localStorage.setItem(settingsKey, settingsJson);
        }
        if (!localStorage.getItem('stmt-chat-group-v1-abc001_2')) {
          localStorage.setItem('stmt-chat-group-v1-abc001_2', JSON.stringify({ title: '风力', platform: 'atcoder' }));
          localStorage.setItem(
            'stmt-chat-v1-abc001_2',
            JSON.stringify([{ role: 'user', content: '上一道题的历史提问' }]),
          );
        }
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

  const leftSidebar = panel.locator('[data-chat-sidebar="left"]');
  const rightSidebar = panel.locator('[data-chat-sidebar="right"]');
  const leftToggle = panel.locator('[data-sidebar-toggle="left"]');
  const rightToggle = panel.locator('[data-sidebar-toggle="right"]');
  const input = panel.getByLabel('向 AI 提问');
  const sendBtn = panel.getByRole('button', { name: '发送', exact: true });

  // 1) 默认左右侧栏均折叠
  assert.equal(await leftSidebar.count(), 0);
  assert.equal(await rightSidebar.count(), 0);
  assert.equal(await leftToggle.getAttribute('aria-pressed'), 'false');
  assert.equal(await rightToggle.getAttribute('aria-pressed'), 'false');
  const initBox = await panel.boundingBox();

  // 2) 手动展开左侧栏：窗口自动拓宽，可搜索并切换历史对话，再折叠后恢复原宽
  await leftToggle.click();
  await leftSidebar.waitFor({ state: 'visible' });
  assert.equal(await leftToggle.getAttribute('aria-pressed'), 'true');
  const leftOpenBox = await panel.boundingBox();
  assert.ok(leftOpenBox.width >= initBox.width + 200, `左侧栏展开应加宽窗口: ${initBox.width} -> ${leftOpenBox.width}`);

  await leftSidebar.getByLabel('搜索会话').fill('风力');
  await leftSidebar.getByText('默认会话', { exact: true }).click();
  await panel.getByText('上一道题的历史提问', { exact: true }).waitFor();
  await panel.getByRole('button', { name: '返回当前题', exact: true }).click();

  await leftSidebar.getByRole('button', { name: '折叠左侧栏', exact: true }).click();
  assert.equal(await leftSidebar.count(), 0);
  const leftClosedBox = await panel.boundingBox();
  assert.ok(Math.abs(leftClosedBox.width - initBox.width) <= 2, `折叠左侧栏应恢复宽度: ${leftClosedBox.width}`);

  // 3) 发送返回纯 C++ 代码的对话：右侧栏保持默认折叠，手动展开可看代码与试跑
  await input.fill('请给我纯代码实现');
  await sendBtn.click();
  await panel.getByRole('button', { name: '运行 C++', exact: true }).waitFor({ timeout: 15_000 });
  assert.equal(await rightSidebar.count(), 0, '纯代码对话不应自动展开右侧栏');

  await rightToggle.click();
  await rightSidebar.waitFor({ state: 'visible' });
  assert.equal(await rightSidebar.locator('iframe').count(), 0);
  await rightSidebar.getByText('#include <iostream>', { exact: false }).waitFor();
  await rightSidebar.getByRole('button', { name: '复制代码', exact: true }).waitFor();
  await rightSidebar.getByRole('button', { name: '试跑', exact: true }).waitFor();
  await rightSidebar.getByRole('button', { name: '折叠右侧栏', exact: true }).click();
  assert.equal(await rightSidebar.count(), 0);

  // 4) 发送返回可交互 HTML 的对话：自动展开右侧栏并沙盒渲染 iframe
  await input.fill('请给我一个 HTML 页面');
  await sendBtn.click();
  await rightSidebar.waitFor({ state: 'visible', timeout: 15_000 });
  assert.equal(await rightToggle.getAttribute('aria-pressed'), 'true');

  const iframe = rightSidebar.locator('iframe[title="HTML 渲染预览"]');
  await iframe.waitFor({ state: 'visible' });
  assert.equal(await iframe.getAttribute('sandbox'), 'allow-scripts');
  assert.equal(await iframe.getAttribute('referrerpolicy'), 'no-referrer');

  const frame = rightSidebar.frameLocator('iframe[title="HTML 渲染预览"]');
  await frame.locator('#heading').waitFor({ state: 'visible' });
  assert.equal(await frame.locator('#heading').innerText(), 'HTML卡片1');
  assert.equal(await frame.locator('#cnt').innerText(), '0');
  await frame.locator('#inc').click();
  assert.equal(await frame.locator('#cnt').innerText(), '1');

  // 源码 / 预览切换
  await rightSidebar.getByRole('button', { name: '源码', exact: true }).click();
  assert.equal(await iframe.count(), 0);
  await rightSidebar.getByText('HTML卡片1', { exact: false }).waitFor();
  await rightSidebar.getByRole('button', { name: '预览', exact: true }).click();
  await iframe.waitFor({ state: 'visible' });

  // 手动折叠右侧栏后，重新输入字符不会反复把面板顶开
  await rightSidebar.getByRole('button', { name: '折叠右侧栏', exact: true }).click();
  assert.equal(await rightSidebar.count(), 0);
  await input.fill('测试打字不重开');
  assert.equal(await rightSidebar.count(), 0, '手动折叠后输入打字不应把同一 HTML 面板再次顶开');

  // 发送新一轮 HTML 对话时右侧栏再次自动展开并更新为新渲染结果
  await input.fill('请给我新版 HTML 页面');
  await sendBtn.click();
  await rightSidebar.waitFor({ state: 'visible', timeout: 15_000 });
  await rightSidebar.locator('iframe[title="HTML 渲染预览"]').waitFor({ state: 'visible' });
  assert.equal(
    await rightSidebar.frameLocator('iframe[title="HTML 渲染预览"]').locator('#heading').innerText(),
    'HTML卡片2',
  );

  // 5) 双侧同时展开 + 四角拖拽缩放，无横向溢出
  await leftToggle.click();
  await leftSidebar.waitFor({ state: 'visible' });
  await rightSidebar.waitFor({ state: 'visible' });

  const seCorner = panel.locator('[data-resize-corner="se"]');
  const seBox = await seCorner.boundingBox();
  assert.ok(seBox);
  await page.mouse.move(seBox.x + seBox.width / 2, seBox.y + seBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(seBox.x - 60, seBox.y - 40, { steps: 5 });
  await page.mouse.up();
  assert.equal(await leftSidebar.isVisible(), true);
  assert.equal(await rightSidebar.isVisible(), true);
  const dialogOverflow = await panel.evaluate((el) => el.scrollWidth - el.clientWidth);
  assert.ok(dialogOverflow <= 1, `双侧展开时浮窗不应横向溢出: ${dialogOverflow}`);

  // 6) 暗色主题下 HTML 片段预览自动匹配暗色背景与配色
  await page.evaluate((k) => {
    const raw = JSON.parse(localStorage.getItem(k) || '{}');
    raw.theme = 'dark';
    localStorage.setItem(k, JSON.stringify(raw));
  }, SETTINGS_KEY);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await fab.waitFor({ state: 'visible', timeout: 60_000 });
  await page.waitForFunction(() => document.documentElement.classList.contains('dark'));
  await fab.click();
  await panel.waitFor({ state: 'visible', timeout: 30_000 });

  // 注意：当前会话刷新后最后一条就是第 2 版 HTML，因此在桌面打开浮窗时右侧自动展开且 iframe 携带暗色主题样式
  await rightSidebar.waitFor({ state: 'visible', timeout: 15_000 });
  const srcdoc = await rightSidebar.locator('iframe[title="HTML 渲染预览"]').getAttribute('srcdoc');
  assert.match(srcdoc || '', /color-scheme:\s*dark/);
  assert.match(srcdoc || '', /#0f1117/);

  assert.deepEqual(pageErrors, []);
  await context.close();

  // ---------- 2. 移动端 390x780：不渲染左右侧边栏，保留「会话历史」弹窗入口 ----------
  const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, serviceWorkers: 'block' });
  await mobileCtx.route('**/api/ai/proxy', async (route) => {
    const content = '```html\n<div id="m">mobile</div>\n```';
    return route.fulfill({ json: { choices: [{ message: { content } }] } });
  });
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
  await mPanel.getByLabel('向 AI 提问').fill('生成 HTML');
  await mPanel.getByRole('button', { name: '发送', exact: true }).click();
  await mPanel.getByRole('button', { name: '复制回复', exact: true }).waitFor({ timeout: 15_000 });
  assert.equal(await mPanel.locator('[data-chat-sidebar]').count(), 0);
  assert.equal(await mPanel.locator('[data-sidebar-toggle]').count(), 0);
  await mPanel.getByRole('button', { name: '会话历史', exact: true }).click();
  await mPanel.getByLabel('搜索会话').waitFor();
  assert.equal(await mPanel.evaluate((el) => el.scrollWidth - el.clientWidth), 0);
  assert.deepEqual(mobileErrors, []);
  await mobileCtx.close();

  console.log('✅ AI 对话左右侧边栏（默认折叠、历史切换、代码/HTML 自动展开沙盒渲染、双侧缩放、亮暗主题与移动端兼容）验证通过');
} finally {
  await browser.close();
}
