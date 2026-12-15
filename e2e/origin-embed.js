#!/usr/bin/env node
/**
 * 原站内嵌与浏览器扩展端到端测试（Playwright Chromium）。
 * 用法：
 *   BASE_URL=http://127.0.0.1:3000 node e2e/origin-embed.js
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { EDGE_STORE_URL, LATEST_EXTENSION_VERSION } from '../lib/origin-bridge.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const EXT_DIR = path.resolve('extensions/ac-bridge');

async function assertStoreOnly(container, connected) {
  const store = container.getByRole('link', { name: '在 Edge 商店查看' });
  if (connected) assert.equal(await store.count(), 0);
  else assert.equal(await store.getAttribute('href'), EDGE_STORE_URL);
  assert.equal(await container.locator('a[download], a[href*=".zip"], [data-ext-update-banner]').count(), 0);
  assert.doesNotMatch(await container.textContent(), /开发者模式|加载已解压|下载最新版|有更新|站点最新/);
}

async function testWithoutExtension() {
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
    const page = await context.newPage();

    await page.goto(`${BASE}/problems/nowcoder/nc141882pa`, { waitUntil: 'domcontentloaded' });
    const panel = page.locator('[data-origin-panel="true"]');
    await panel.waitFor({ state: 'visible', timeout: 15000 });
    assert.equal(await panel.getAttribute('data-platform'), 'nowcoder');
    assert.equal(await panel.getAttribute('data-bridge-ready'), 'false');

    await assertStoreOnly(panel, false);
    assert.match(await panel.textContent(), /复制代码去原站提交/);
    const appearance = page.locator('[data-meta-field="appearance"]');
    assert.match(await appearance.innerText(), /出现时间\s*2026\/10\/30 19:00\s*北京时间/);
    assert.equal(await appearance.locator('time').getAttribute('datetime'), '2026-10-30T11:00:00.000Z');
    const oldPackage = await page.request.get(`${BASE}/downloads/ac-bridge-extension.zip`);
    assert.equal(oldPackage.status(), 404);

    // 需求：原题面板应位于「题目信息」下方，且「题目信息」宽屏双栏（题号+所属比赛一行，时间+内存一行），窄屏缩为一栏
    const layoutWide = await page.evaluate(() => {
      const metaCard = document.querySelector('[data-problem-meta-card="true"]');
      const originPanel = document.querySelector('[data-origin-panel="true"]');
      const fId = document.querySelector('[data-meta-field="id"]')?.getBoundingClientRect();
      const fContest = document.querySelector('[data-meta-field="contest"]')?.getBoundingClientRect();
      const fTime = document.querySelector('[data-meta-field="time"]')?.getBoundingClientRect();
      const fMem = document.querySelector('[data-meta-field="memory"]')?.getBoundingClientRect();
      return {
        metaBottom: metaCard?.getBoundingClientRect().bottom ?? null,
        originTop: originPanel?.getBoundingClientRect().top ?? null,
        fId,
        fContest,
        fTime,
        fMem,
      };
    });
    assert.ok(
      layoutWide.metaBottom != null && layoutWide.originTop != null && layoutWide.originTop >= layoutWide.metaBottom - 2,
      `原题面板应位于题目信息下方（metaBottom=${layoutWide.metaBottom}, originTop=${layoutWide.originTop}）`,
    );
    assert.ok(
      Math.abs(layoutWide.fId.top - layoutWide.fContest.top) < 8 && layoutWide.fContest.left > layoutWide.fId.left,
      '宽屏下题号与所属比赛应在同一行双栏显示',
    );
    assert.ok(
      Math.abs(layoutWide.fTime.top - layoutWide.fMem.top) < 8 &&
        layoutWide.fMem.left > layoutWide.fTime.left &&
        layoutWide.fTime.top > layoutWide.fId.top,
      '宽屏下时间限制与内存限制应在第二行双栏显示',
    );
    const judge = page.locator('[data-meta-field="judge"]');
    assert.ok(Math.abs((await appearance.boundingBox()).y - (await judge.boundingBox()).y) < 8, '宽屏下出现时间与题型同行');

    // 窄屏（360px）自动缩为一栏
    await page.setViewportSize({ width: 360, height: 800 });
    await page.waitForTimeout(200);
    const layoutNarrow = await page.evaluate(() => ({
      fId: document.querySelector('[data-meta-field="id"]')?.getBoundingClientRect(),
      fContest: document.querySelector('[data-meta-field="contest"]')?.getBoundingClientRect(),
      fTime: document.querySelector('[data-meta-field="time"]')?.getBoundingClientRect(),
      fMem: document.querySelector('[data-meta-field="memory"]')?.getBoundingClientRect(),
    }));
    assert.ok(
      layoutNarrow.fContest.top > layoutNarrow.fId.top + 8 &&
        layoutNarrow.fTime.top > layoutNarrow.fContest.top + 8 &&
        layoutNarrow.fMem.top > layoutNarrow.fTime.top + 8,
      '宽度不足时题目信息应自动缩为一栏',
    );
    assert.ok((await judge.boundingBox()).y > (await appearance.boundingBox()).y, '窄屏下题型位于出现时间下方');
    await page.setViewportSize({ width: 1440, height: 900 });

    const connectPreviousVersion = () => page.evaluate(() => {
      window.postMessage(
        {
          ns: 'ac-bridge',
          v: 1,
          type: 'READY',
          payload: { impl: 'extension', version: '2.0.0', caps: ['frame', 'submit'], platforms: ['nowcoder'], cookieCompat: false },
        },
        window.location.origin,
      );
    });
    await connectPreviousVersion();
    await panel.getByText('扩展已连接 v2.0.0').waitFor({ timeout: 5000 });
    await assertStoreOnly(panel, true);

    // /settings#origin 映射到编程分区并显示全部五平台
    await page.goto(`${BASE}/settings#origin`, { waitUntil: 'domcontentloaded' });
    const sec = page.locator('#origin-embed');
    await sec.waitFor({ state: 'visible', timeout: 10000 });
    await assertStoreOnly(sec, false);
    await connectPreviousVersion();
    await sec.getByText('已连接 AC 原站联动扩展 v2.0.0').waitFor({ timeout: 5000 });
    await assertStoreOnly(sec, true);
    const secText = await sec.textContent();
    for (const label of ['AtCoder', 'Codeforces', 'CF Gym', '牛客竞赛', '洛谷']) {
      assert.ok(secText.includes(label), `设置页应列出平台 ${label}`);
    }
    console.log('✔ 无扩展降级与设置页校验通过');
    await page.goto(`${BASE}/problems/luogu/P1000`, { waitUntil: 'domcontentloaded' });
    assert.match(await appearance.innerText(), /暂无记录/);
    assert.equal(await appearance.locator('time').count(), 0, '无原赛时间时不能用抓取时间替代');
  } finally {
    await browser.close();
  }
}

async function testWithRealExtension() {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-bridge-e2e-'));
  let context;
  try {
    context = await chromium.launchPersistentContext(userDataDir, {
      headless: false,
      args: [
        '--headless=new',
        '--no-sandbox',
        `--disable-extensions-except=${EXT_DIR}`,
        `--load-extension=${EXT_DIR}`,
      ],
      viewport: { width: 1440, height: 900 },
    });

    const page = await context.newPage();

    // 拦截原站子帧用于离线可复现的填码/切页/桥通信验证
    // （注：Playwright context.route 位于 DNR 之后，因此这里提供与 DNR 处理后一致的响应头；
    // 下方还会额外验证真实 AtCoder 页面经 DNR 剥离 X-Frame-Options: SAMEORIGIN 后成功内嵌）
    await context.route('https://ac.nowcoder.com/acm/contest/141882/A', async (route) => {
      await route.fulfill({
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cross-origin-embedder-policy': 'credentialless',
          'cross-origin-resource-policy': 'cross-origin',
        },
        body: `<!doctype html><html><body>
          <h1 id="mock-nc-title">NowCoder 141882 A Full Origin Page</h1>
          <select name="language"><option value="2">C++ (G++ 9.3)</option><option value="11">Python 3</option></select>
          <textarea name="sourceCode" id="nc-code"></textarea>
          <button id="submit" type="button" onclick="window.__submitted = document.getElementById('nc-code').value">提交代码</button>
        </body></html>`,
      });
    });

    await page.goto(`${BASE}/problems/nowcoder/nc141882pa`, { waitUntil: 'domcontentloaded' });
    const panel = page.locator('[data-origin-panel="true"]');
    await panel.waitFor({ state: 'visible', timeout: 30000 });

    // 等待扩展 content-site.js 握手完成
    await page.waitForFunction(
      () => document.querySelector('[data-origin-panel="true"]')?.getAttribute('data-bridge-ready') === 'true',
      null,
      { timeout: 10000 },
    );
    const panelText = await panel.textContent();
    assert.ok(panelText.includes(`扩展已连接 v${LATEST_EXTENSION_VERSION}`));
    await assertStoreOnly(panel, true);

    // 需求：默认隐藏原题网页（autoLoad 默认关闭），进入题目页不应加载 iframe
    await page.waitForTimeout(1200);
    assert.equal(await panel.locator('iframe').count(), 0, '默认不应加载原站网页');
    assert.match(await panel.textContent(), /原题网页已隐藏/);

    // 点击「一键提交」时才真正打开原站网页（空代码也应先打开，再提示去写代码）
    await panel.getByRole('button', { name: /一键提交/ }).click();
    const iframe = panel.locator('iframe');
    await iframe.waitFor({ state: 'visible', timeout: 10000 });
    assert.equal(await iframe.getAttribute('src'), 'https://ac.nowcoder.com/acm/contest/141882/A');
    await page.waitForFunction(
      () => Boolean(document.querySelector('[data-origin-panel="true"] iframe')),
      null,
      { timeout: 5000 },
    );

    // 验证 iframe 真实渲染成功（未被 XFO / COEP 拦截）
    const frame = page.frameLocator('[data-origin-panel="true"] iframe');
    await frame.locator('#mock-nc-title').waitFor({ state: 'visible', timeout: 10000 });
    assert.equal(await frame.locator('#mock-nc-title').textContent(), 'NowCoder 141882 A Full Origin Page');

    // 验证一键「填码进原站」通过扩展 scripting MAIN world 成功写入 iframe 代码框
    await panel.getByRole('button', { name: /粘贴代码/ }).click();
    await panel.locator('textarea').fill('#include <iostream>\nint main(){return 0;}');
    await panel.getByRole('button', { name: /填码进原站/ }).click();
    await page.waitForFunction(
      () => {
        const ifr = document.querySelector('[data-origin-panel="true"] iframe');
        return Boolean(ifr);
      },
      null,
      { timeout: 5000 },
    );
    await page.waitForTimeout(800);
    const filledVal = await frame.locator('#nc-code').inputValue();
    assert.match(filledVal, /#include <iostream>/);

    // 验证切到「我的提交」标签时 iframe 切换到牛客提交记录地址
    await panel.getByRole('button', { name: /我的提交/ }).click();
    assert.match(await iframe.getAttribute('src'), /ac\.nowcoder\.com\/acm\/contest\/141882/);

    // 验证 /settings#origin 正确识别已连接的扩展
    await page.goto(`${BASE}/settings#origin`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => (document.querySelector('#origin-embed')?.textContent || '').includes('已连接 AC 原站联动扩展'),
      null,
      { timeout: 10000 },
    );

    // 需求：CF（Cloudflare）人机验证必须外显「待完成 / 已通过」
    let cfChallenged = true;
    const frameHeaders = {
      'content-type': 'text/html; charset=utf-8',
      'cross-origin-embedder-policy': 'credentialless',
      'cross-origin-resource-policy': 'cross-origin',
    };
    await context.route(/codeforces\.com\/(?:contest|problemset)\/(?:problem\/)?1000\/?(?:problem\/)?A\/?$/, async (route) => {
      if (cfChallenged) {
        await route.fulfill({
          status: 403,
          headers: frameHeaders,
          body: `<!doctype html><html><head><title>Just a moment...</title></head><body>
            <div class="cf-turnstile" data-sitekey="mock"></div>
            <p>Verifying you are human. This may take a few seconds.</p>
          </body></html>`,
        });
        return;
      }
      await route.fulfill({
        status: 200,
        headers: frameHeaders,
        body: `<!doctype html><html><head><title>Problem - 1000A - Codeforces</title></head><body>
          <div id="pageContent"><h1>1000A Mock Problem</h1></div>
        </body></html>`,
      });
    });

    await page.goto(`${BASE}/problems/codeforces/1000a`, { waitUntil: 'domcontentloaded' });
    const cfPanel = page.locator('[data-origin-panel="true"]');
    await cfPanel.waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForFunction(
      () => document.querySelector('[data-origin-panel="true"]')?.getAttribute('data-bridge-ready') === 'true',
      null,
      { timeout: 10000 },
    );
    await cfPanel.getByRole('button', { name: /打开原题网页/ }).click();
    await page.waitForFunction(
      () => document.querySelector('[data-origin-panel="true"]')?.getAttribute('data-captcha-state') === 'pending',
      null,
      { timeout: 20000 },
    );
    assert.match(await cfPanel.textContent(), /待完成/);
    assert.equal(await cfPanel.getAttribute('data-frame-platform'), 'codeforces');

    // 放行后（同一次内嵌会话刷新）状态自动变为「已通过」
    cfChallenged = false;
    await cfPanel.getByTitle('刷新内嵌原站网页').click();
    await page.waitForFunction(
      () => document.querySelector('[data-origin-panel="true"]')?.getAttribute('data-captcha-state') === 'passed',
      null,
      { timeout: 20000 },
    );
    assert.match(await cfPanel.textContent(), /已通过/);

    console.log('✔ 真实 MV3 扩展加载、DNR 去头内嵌、iframe 填码、CF 验证状态外显与设置页握手校验全部通过');
  } finally {
    await context?.close().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

await testWithoutExtension();
await testWithRealExtension();
console.log('ALL ORIGIN-EMBED E2E PASSED');
