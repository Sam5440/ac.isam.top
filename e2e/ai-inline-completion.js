import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { CP_SETTINGS_KEY } from '../lib/compiler/cp-settings.js';
import { VERSION_SEEN_KEY } from '../lib/version-update.mjs';

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:3000');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname) && /^https?:$/.test(base.protocol), '仅允许本地服务');

const browser = await chromium.launch({ headless: true });

try {
  const page = await browser.newPage({
    baseURL: base.origin,
    viewport: { width: 1440, height: 900 },
    serviceWorkers: 'block',
  });

  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.addInitScript(({ cpKey, versionKey }) => {
    localStorage.setItem(versionKey, '99.99.99');
    localStorage.setItem(cpKey, JSON.stringify({
      problemIdeOpen: true,
      problemIdeWidth: 780,
      panelOpen: true,
      panelWidth: 780,
    }));
    localStorage.setItem('stmt-settings-v1', JSON.stringify({
      aiProviders: {
        activeId: 'prov_e2e_ds',
        list: [
          {
            id: 'prov_e2e_ds',
            name: 'DeepSeek E2E',
            apiFormat: 'openai',
            baseUrl: 'https://api.deepseek.com',
            apiKey: 'sk-e2e-mock-not-real',
            models: ['deepseek-flash'],
          },
        ],
      },
      aiAssign: {
        completion: {
          providerId: 'prov_e2e_ds',
          model: 'deepseek-flash',
          thinking: 'off',
          proxy: false,
          proxyOverride: null,
        },
      },
    }));
    localStorage.setItem('ysc-ai-settings-v1', JSON.stringify({
      enabled: true,
      name: 'DeepSeek E2E',
      apiType: 'deepseek-fim',
      fimTemplate: 'none',
      temperature: 0.2,
      maxTokens: 256,
      trigger: 'auto',
      debounceMs: 40,
      stream: true,
      m: 2,
    }));
  }, { cpKey: CP_SETTINGS_KEY, versionKey: VERSION_SEEN_KEY });

  let mode = 'sse-full';
  const reqHistory = [];
  const abortedUrls = [];
  const pendingHangRoutes = [];

  page.on('requestfailed', (req) => {
    if (req.url().includes('api.deepseek.com')) {
      abortedUrls.push({ url: req.url(), failure: req.failure()?.errorText || '' });
    }
  });

  await page.route('**/*', async (route) => {
    const url = route.request().url();
    if (url.startsWith(base.origin)) {
      await route.continue();
      return;
    }
    if (url === 'https://api.deepseek.com/beta/completions') {
      const payload = route.request().postDataJSON?.() || {};
      reqHistory.push({ mode, promptTail: String(payload.prompt || '').slice(-40) });

      if (mode === 'sse-full') {
        const sse = [
          'data: {"choices":[{"text":""}]}\n\n',
          'data: {"choices":[{"text":"cin"}]}\n\n',
          'data: {"choices":[{"text":" >> a >> b;"}]}\n\n',
          'data: {"choices":[{"text":"","finish_reason":"stop"}],"usage":{"prompt_tokens":12,"completion_tokens":6}}\n\n',
          'data: [DONE]\n\n',
        ].join('');
        await route.fulfill({
          status: 200,
          contentType: 'text/event-stream; charset=utf-8',
          body: sse,
        });
        return;
      }

      if (mode === 'sse-fast-tab') {
        const prompt = String(payload.prompt || '');
        const text = prompt.includes('fast_tab_probe') ? 'cout << "fast_tab_ok";' : '';
        const sse = [
          `data: ${JSON.stringify({ choices: [{ text, finish_reason: 'stop' }] })}\n\n`,
          'data: [DONE]\n\n',
        ].join('');
        await route.fulfill({
          status: 200,
          contentType: 'text/event-stream; charset=utf-8',
          body: sse,
        });
        return;
      }

      if (mode === 'rapid-type') {
        const prompt = String(payload.prompt || '');
        if (!/a=1;\r?\n[ \t]*$/.test(prompt)) {
          await new Promise((r) => setTimeout(r, 800));
        }
        const sse = [
          'data: {"choices":[{"text":"int sum = a + b;"}]}\n\n',
          'data: {"choices":[{"text":"","finish_reason":"stop"}]}\n\n',
          'data: [DONE]\n\n',
        ].join('');
        try {
          await route.fulfill({
            status: 200,
            contentType: 'text/event-stream; charset=utf-8',
            body: sse,
          });
        } catch {}
        return;
      }

      if (mode === 'timeout') {
        pendingHangRoutes.push(route);
        return;
      }
    }
    await route.abort();
  });

  await page.goto('/problems/atcoder/arc234_a', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__ysMonaco?.editor), undefined, { timeout: 30000 });
  // CodeEditor 异步 dynamic import 注册 AI inline completion provider，等待 chunk 加载完成
  await page.waitForTimeout(600);

  const baseCode = [
    '#include <bits/stdc++.h>',
    'using namespace std;',
    '',
    'int main() {',
    '    int a, b;',
    '    ',
    '    return 0;',
    '}',
    '',
  ].join('\n');

  const waitGhostIncludes = (expected, timeout = 10000) => page.waitForFunction((needle) => {
    const text = [...document.querySelectorAll('.ghost-text, .ghost-text-decoration')]
      .map((el) => el.innerText)
      .join('')
      .replace(/\u00a0/g, ' ');
    return text.includes(needle);
  }, expected, { timeout });

  // 1. 分片 SSE 应显示完整补全文本而非首片段 "cin"，按 Tab 完整插入
  await page.evaluate((src) => {
    const ed = window.__ysMonaco.editor;
    ed.setValue(src);
    ed.focus();
    ed.setPosition({ lineNumber: 6, column: 5 });
    ed.trigger('ai-manual', 'editor.action.inlineSuggest.trigger', null);
  }, baseCode);

  await waitGhostIncludes('cin >> a >> b;', 10000);
  await page.waitForTimeout(150);

  await page.keyboard.press('Tab');
  await page.waitForFunction(() => window.__ysMonaco.editor.getValue().includes('cin >> a >> b;'), undefined, { timeout: 5000 });

  // 2. 连续快速输入时前序在途请求被立即中止，最终渲染最新补全
  mode = 'rapid-type';
  await page.evaluate((src) => {
    const ed = window.__ysMonaco.editor;
    ed.setValue(src);
    ed.focus();
    ed.setPosition({ lineNumber: 6, column: 5 });
  }, baseCode);

  for (const ch of ['a', '=', '1', ';']) {
    await page.keyboard.type(ch);
    await page.waitForTimeout(180);
  }
  await page.keyboard.press('Enter');

  await waitGhostIncludes('int sum = a + b;', 10000);
  await page.waitForTimeout(150);

  assert.ok(abortedUrls.length >= 1, `期望前序请求被中止，实际 aborted=${abortedUrls.length}`);

  // 3. 超时后状态栏持久显示「AI 超时」并计入失败统计，再次触发成功后自动清除并渲染新补全
  mode = 'timeout';
  await page.evaluate((src) => {
    const ed = window.__ysMonaco.editor;
    ed.setValue(src.replace('int a, b;', 'int a, b, timeout_probe;'));
    ed.focus();
    ed.setPosition({ lineNumber: 6, column: 5 });
    ed.trigger('ai-manual', 'editor.action.inlineSuggest.trigger', null);
  }, baseCode);

  await page.getByText('AI 超时').first().waitFor({ timeout: 20000 });
  // 确认不会被 finally 立刻抹成 idle
  await page.waitForTimeout(300);
  assert.equal(await page.getByText('AI 超时').first().isVisible(), true);
  const statsAfterTimeout = await page.evaluate(() => JSON.parse(localStorage.getItem('ysc-ai-token-stats-v1') || 'null'));
  assert.ok((statsAfterTimeout?.profiles?.default?.errors ?? 0) >= 1, '超时应计入失败统计');

  mode = 'sse-full';
  await page.evaluate((src) => {
    const ed = window.__ysMonaco.editor;
    ed.setValue(src.replace('int a, b;', 'int a, b, recover_probe;'));
    ed.focus();
    ed.setPosition({ lineNumber: 6, column: 5 });
    ed.trigger('ai-manual', 'editor.action.inlineSuggest.trigger', null);
  }, baseCode);

  await waitGhostIncludes('cin >> a >> b;', 10000);
  await page.waitForTimeout(150);
  await page.waitForFunction(() => !document.body.innerText.includes('AI 超时'), undefined, { timeout: 5000 });

  // 4. C++ 成员触发字符（. / :: / ->）与 Ctrl+Space 在无 clang 上下文时不抛 TypeError
  await page.evaluate((src) => {
    const ed = window.__ysMonaco.editor;
    ed.setValue(src.replace('int a, b;', 'int a, b, member_probe;'));
    ed.focus();
    ed.setPosition({ lineNumber: 6, column: 5 });
  }, baseCode);
  for (const seq of ['cin.', 'ios::', 'p->']) {
    await page.keyboard.type(seq);
    await page.waitForTimeout(150);
    await page.keyboard.press('Escape');
  }
  await page.keyboard.press('Control+Space');
  await page.waitForTimeout(200);
  await page.keyboard.press('Escape');

  // 5. 幽灵文本出现 50ms 窗口内立即按 Tab，验证首帧守卫拦截 Monaco 内部 CancellationError
  mode = 'sse-fast-tab';
  await page.evaluate((src) => {
    const ed = window.__ysMonaco.editor;
    ed.setValue(src.replace('int a, b;', 'int a, b, clear_probe;'));
  }, baseCode);
  await page.waitForFunction(() => document.querySelectorAll('.ghost-text, .ghost-text-decoration').length === 0, undefined, { timeout: 5000 });
  await page.evaluate((src) => {
    const ed = window.__ysMonaco.editor;
    ed.setValue(src.replace('int a, b;', 'int a, b, fast_tab_probe;'));
    ed.focus();
    ed.setPosition({ lineNumber: 6, column: 5 });
    ed.trigger('ai-manual', 'editor.action.inlineSuggest.trigger', null);
  }, baseCode);
  await waitGhostIncludes('cout << "fast_tab_ok";', 10000);
  await page.keyboard.press('Tab');
  await page.waitForFunction(() => window.__ysMonaco.editor.getValue().includes('cout << "fast_tab_ok";'), undefined, { timeout: 5000 });
  await page.waitForTimeout(120);

  const overlayIssues = await page.evaluate(() => {
    const portals = [...document.querySelectorAll('nextjs-portal')];
    const found = [];
    for (const p of portals) {
      const badge = p.shadowRoot?.querySelector('[data-issues-open]');
      if (badge) found.push(badge.textContent?.trim() || 'Issues');
    }
    return found;
  });
  assert.deepEqual(overlayIssues, [], `Next.js Dev Overlay 出现错误徽标: ${overlayIssues.join(', ')}`);

  for (const route of pendingHangRoutes) {
    await route.abort().catch(() => {});
  }

  assert.deepEqual(pageErrors, [], `发现未捕获页面错误: ${pageErrors.join('; ')}`);
  console.log('AI FIM 内联补全 E2E 回归通过（完整行聚合 / 取消防风暴 / 超时状态提示与恢复 / C++ 成员补全守卫 / 极速 Tab 无异常）');
} finally {
  await browser.close();
}
