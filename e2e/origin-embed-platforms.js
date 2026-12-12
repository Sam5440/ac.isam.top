#!/usr/bin/env node
/**
 * 全平台原站内嵌回归（真实 MV3 扩展 + 真实原站网络）。
 *
 * 覆盖 lib/platforms.js 当前全部五个公开平台：
 *   AtCoder / Codeforces / CF Gym / 牛客竞赛 / 洛谷
 *
 * 每个平台验证三件事：
 *   1) 默认隐藏原题网页（不自动加载 iframe）；
 *   2) 点击「打开原题网页」后 iframe 指向原站正确地址；
 *   3) 内嵌原站页面里的内容脚本成功回传平台标识（data-frame-platform），
 *      证明 DNR 响应头放行 + 扩展注入在真实站点上都生效。
 *
 * 用法：
 *   BASE_URL=http://127.0.0.1:3000 node e2e/origin-embed-platforms.js
 *   BASE_URL=https://ac.yslsy.top node e2e/origin-embed-platforms.js
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

import { resolveOriginUrls } from '../lib/origin-platforms.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const EXT_DIR = path.resolve('extensions/ac-bridge');
const FRAME_TIMEOUT = Number(process.env.FRAME_TIMEOUT || 40000);

const CASES = [
  { platform: 'atcoder', problem: 'abc001_1' },
  { platform: 'codeforces', problem: '1000a' },
  { platform: 'cf-gyms', problem: '100155a' },
  { platform: 'nowcoder', problem: 'nc141882pa' },
  { platform: 'luogu', problem: 'b2175' },
].map((item) => {
  // 期望的内嵌地址直接由仓库数据 + 平台注册表推导，避免手写 URL 漂移
  const data = JSON.parse(
    fs.readFileSync(path.resolve('data', item.platform, 'problems', `${item.problem}.json`), 'utf8'),
  );
  const urls = resolveOriginUrls(item.platform, data.id || item.problem, {
    url: data.url,
    contestId: data.contestId,
    index: data.index,
  });
  return { ...item, src: urls.statementUrl };
});

const results = [];

async function runCase(context, item) {
  const page = await context.newPage();
  const startedAt = Date.now();
  try {
    await page.goto(`${BASE}/problems/${item.platform}/${item.problem}`, { waitUntil: 'domcontentloaded' });
    const panel = page.locator('[data-origin-panel="true"]');
    await panel.waitFor({ state: 'visible', timeout: 20000 });

    await page.waitForFunction(
      () => document.querySelector('[data-origin-panel="true"]')?.getAttribute('data-bridge-ready') === 'true',
      null,
      { timeout: 15000 },
    );

    // 1) 默认隐藏
    await page.waitForTimeout(600);
    assert.equal(await panel.locator('iframe').count(), 0, `${item.platform}: 默认不应自动加载原站网页`);

    // 2) 点击后才打开
    await panel.getByRole('button', { name: /打开原题网页/ }).click();
    const iframe = panel.locator('iframe');
    await iframe.waitFor({ state: 'visible', timeout: 10000 });
    assert.equal(await iframe.getAttribute('src'), item.src, `${item.platform}: iframe 地址不正确`);

    // 3) 原站内容脚本回传平台标识
    await page.waitForFunction(
      (platform) =>
        document.querySelector('[data-origin-panel="true"]')?.getAttribute('data-frame-platform') === platform,
      item.platform,
      { timeout: FRAME_TIMEOUT },
    );

    const captcha = await panel.getAttribute('data-captcha-state');
    results.push({ ...item, ok: true, captcha, ms: Date.now() - startedAt });
    console.log(`✔ ${item.platform.padEnd(10)} 内嵌成功（验证状态：${captcha}，${Date.now() - startedAt}ms）`);
  } catch (err) {
    results.push({ ...item, ok: false, error: err?.message || String(err), ms: Date.now() - startedAt });
    console.error(`✘ ${item.platform.padEnd(10)} 失败：${err?.message || err}`);
  } finally {
    await page.close().catch(() => {});
  }
}

const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-bridge-platforms-'));
const context = await chromium.launchPersistentContext(userDataDir, {
  headless: false,
  args: [
    '--headless=new',
    '--no-sandbox',
    `--disable-extensions-except=${EXT_DIR}`,
    `--load-extension=${EXT_DIR}`,
  ],
  viewport: { width: 1440, height: 960 },
});

try {
  for (const item of CASES) {
    await runCase(context, item);
  }
} finally {
  await context.close().catch(() => {});
  fs.rmSync(userDataDir, { recursive: true, force: true });
}

const failed = results.filter((r) => !r.ok);
console.log('\n==== 全平台结果 ====');
for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.platform.padEnd(10)} ${r.ok ? `captcha=${r.captcha}` : r.error}`);
}
if (failed.length) {
  console.error(`\n${failed.length} 个平台失败`);
  process.exit(1);
}
console.log('\nALL PLATFORM ORIGIN-EMBED E2E PASSED');
