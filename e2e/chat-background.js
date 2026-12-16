import assert from 'node:assert/strict';
import { chromium } from 'playwright';

/**
 * AI 对话「切页不中断」回归（方案 C：引擎跑在 Web Worker）。
 *
 * 场景：在 A 题发出提问 → 流式回复还没回来时切到首页 → 回复应当继续在后台
 * 生成 → 回到 A 题，消息完整、没有「已停止生成」。
 *
 * AI 接口用 Playwright 拦截 /api/ai/proxy 模拟：延迟 4s 再返回一段 SSE，
 * 这样「切页」正好发生在请求在途期间。设置用 addInitScript 直接写
 * localStorage（stmt-settings-v1），不依赖真实 Key。
 *
 * 运行：node e2e/chat-background.js（可设 BASE_URL，默认 127.0.0.1:3096）
 */

const base = process.env.BASE_URL || 'http://127.0.0.1:3096';
const PROBLEM = 'abc001_1';
const SCOPE_KEY = `stmt-chat-sessions-v1-${PROBLEM}`;
const ANSWER = '这是后台生成的完整回复，切页不会中断。';

const SETTINGS = {
  aiProviders: {
    list: [
      {
        id: 'p1',
        name: '测试服务商',
        apiFormat: 'openai',
        baseUrl: 'https://ai.example.com/v1',
        apiKey: 'sk-test',
        models: ['test-model'],
      },
    ],
    activeId: 'p1',
  },
  aiAssign: {
    chat: { providerId: 'p1', model: 'test-model', thinking: 'off', proxy: true, proxyOverride: 'proxy' },
  },
  chat: {
    source: 'inline',
    floatingButton: true,
    displayMode: 'float',
    mode: 'chat',
    includeStatement: true,
    includeSamples: true,
    includeCode: true,
    includeRunErrors: true,
  },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });

await context.addInitScript(
  ([key, value]) => {
    try {
      window.localStorage.setItem(key, value);
      // 固定一个「已看过」版本，避免版本更新弹窗挡住页面（1.13.0 起会有）
      window.localStorage.setItem('ac-seen-version-v1', '99.99.99');
    } catch {}
  },
  ['stmt-settings-v1', JSON.stringify(SETTINGS)],
);

const sseBody = [
  `data: ${JSON.stringify({ choices: [{ delta: { content: ANSWER.slice(0, 8) } }] })}\n\n`,
  `data: ${JSON.stringify({ choices: [{ delta: { content: ANSWER.slice(8) } }] })}\n\n`,
  'data: [DONE]\n\n',
].join('');

let requested = 0;
await context.route('**/api/ai/proxy', async (route) => {
  requested += 1;
  // 故意晚 4 秒才回应：让「切页」发生在请求在途期间
  await sleep(4000);
  await route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream; charset=utf-8' }, body: sseBody });
});

const page = await context.newPage();
const issues = [];
page.on('pageerror', (e) => issues.push(e.message));

const fab = () => page.getByRole('button', { name: /AI 对话/ });
const dialog = () => page.locator('[role="dialog"][aria-label="AI 对话"]');
const textarea = () => page.locator('textarea[placeholder^="向 AI 提问"]');

const openChat = async () => {
  await fab().first().click();
  await dialog().waitFor({ state: 'visible', timeout: 30_000 });
  await textarea().waitFor({ state: 'visible', timeout: 30_000 });
};

try {
  // ---------- A 题：发问，等请求进入在途状态 ----------
  await page.goto(`${base}/problems/atcoder/${PROBLEM}`, { waitUntil: 'domcontentloaded' });
  await fab().first().waitFor({ state: 'visible', timeout: 60_000 });
  await openChat();
  const engineMode = await page.evaluate(() => window.__acChatEngine__?.mode?.() || 'none');
  assert.equal(engineMode, 'worker', '应运行在 Web Worker 引擎上（不是内联降级）');

  await textarea().fill('这道题怎么做？');
  await page.getByRole('button', { name: '发送' }).click();
  await page.getByRole('button', { name: '停止生成' }).waitFor({ state: 'visible', timeout: 15_000 });
  assert.equal(requested, 1, '应当已经发出一次 AI 请求');

  // ---------- 关掉面板并切到另一题（同一比赛的 SPA 切题，不是整页刷新） ----------
  // 关面板本身也是验证点：引擎必须继续跑
  await dialog().getByRole('button', { name: '关闭' }).click();
  await dialog().waitFor({ state: 'hidden', timeout: 15_000 });

  const switcher = page.locator('select[aria-label="切换题目"]');
  await switcher.waitFor({ state: 'visible', timeout: 30_000 });
  const currentIdx = await switcher.inputValue();
  const otherIdx = currentIdx === '0' ? '1' : '0';
  const urlBefore = page.url();
  await switcher.selectOption(otherIdx);
  await page.waitForFunction((u) => window.location.href !== u, urlBefore, { timeout: 30_000 });
  assert.notEqual(page.url(), urlBefore, '应已切到另一道题');

  // B 题页面的悬浮按钮应提示「另有 1 个对话在后台生成」
  await page.waitForFunction(
    () => {
      const btn = [...document.querySelectorAll('button[aria-label]')].find((b) =>
        (b.getAttribute('aria-label') || '').includes('AI 对话'),
      );
      return btn && /另有 1 个对话在后台生成/.test(btn.getAttribute('aria-label') || '');
    },
    { timeout: 20_000 },
  );

  // 等 AI 回复在后台到达并落盘（此时 A 题面板早已卸载）
  await page.waitForTimeout(6000);
  const persisted = await page.evaluate((k) => window.localStorage.getItem(k), SCOPE_KEY);
  assert.ok(persisted, '会话应已写入 localStorage');
  assert.ok(persisted.includes('后台生成的完整回复'), '后台回复应已完整落盘');
  assert.ok(!persisted.includes('已停止生成'), '切页不应把流中止');

  // ---------- 回到 A 题：内容仍在且未中断 ----------
  await switcher.waitFor({ state: 'visible', timeout: 30_000 });
  await switcher.selectOption(currentIdx);
  await page.waitForURL((u) => new URL(u).pathname === `/problems/atcoder/${PROBLEM}`, { timeout: 30_000 });
  await fab().first().waitFor({ state: 'visible', timeout: 30_000 });
  await openChat();

  await page.waitForFunction(
    (text) => (document.querySelector('[role="dialog"][aria-label="AI 对话"]')?.textContent || '').includes(text),
    '后台生成的完整回复',
    { timeout: 20_000 },
  );
  const panelText = await dialog().innerText();
  assert.ok(!panelText.includes('已停止生成'), '面板不应出现「已停止生成」');
  assert.ok(panelText.includes('这道题怎么做？'), '提问应保留');

  assert.deepEqual(issues, [], `页面不应有 JS 异常：${issues.join('; ')}`);

  // ---------- 降级路径：worker 不可用时内联引擎仍可正常对话 ----------
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx2.addInitScript(
    ([key, value]) => {
      try {
        window.localStorage.setItem(key, value);
        window.localStorage.setItem('ac-seen-version-v1', '99.99.99');
      } catch {}
    },
    ['stmt-settings-v1', JSON.stringify(SETTINGS)],
  );
  await ctx2.route('**/api/ai/proxy', (route) =>
    route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream; charset=utf-8' }, body: sseBody }),
  );
  const p2 = await ctx2.newPage();
  const issues2 = [];
  p2.on('pageerror', (e) => issues2.push(e.message));
  await p2.goto(`${base}/problems/atcoder/abc001_2`, { waitUntil: 'domcontentloaded' });
  await p2.getByRole('button', { name: /AI 对话/ }).first().waitFor({ state: 'visible', timeout: 60_000 });
  await p2.getByRole('button', { name: /AI 对话/ }).first().click();
  await p2.locator('textarea[placeholder^="向 AI 提问"]').waitFor({ state: 'visible', timeout: 30_000 });
  assert.equal(await p2.evaluate(() => window.__acChatEngine__?.mode?.() || 'none'), 'worker');
  await p2.evaluate(() => window.__acChatEngine__.__fallback());
  assert.equal(await p2.evaluate(() => window.__acChatEngine__?.mode?.() || 'none'), 'inline');
  await p2.locator('textarea[placeholder^="向 AI 提问"]').fill('降级模式提问');
  await p2.getByRole('button', { name: '发送' }).click();
  await p2.waitForFunction(
    (text) => (document.querySelector('[role="dialog"][aria-label="AI 对话"]')?.textContent || '').includes(text),
    '后台生成的完整回复',
    { timeout: 20_000 },
  );
  assert.deepEqual(issues2, [], `降级路径不应有 JS 异常：${issues2.join('; ')}`);
  await ctx2.close();

  console.log('✅ AI 对话切页不中断（worker + 内联降级）：通过');
} catch (err) {
  console.error('❌ AI 对话切页不中断：失败');
  console.error(err);
  for (const msg of issues) console.error('页面异常:', msg);
  process.exitCode = 1;
} finally {
  await browser.close();
}
