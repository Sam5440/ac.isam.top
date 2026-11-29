#!/usr/bin/env node
/**
 * 截取用户使用教程（docs/GUIDE.md）所需的全部功能细节图，输出至 docs/images/guide/。
 * 用法：
 *   npm run dev   # 或 npm run start
 *   node scripts/capture-guide.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const OUT_DIR = path.resolve('docs/images/guide');
const PUBLIC_DIR = path.resolve('public/images/guide');
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(PUBLIC_DIR, { recursive: true });

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });

async function shot(page, name, opts = {}) {
  const filePath = path.join(OUT_DIR, name);
  await page.waitForTimeout(opts.wait ?? 600);
  await page.screenshot({ path: filePath, fullPage: opts.fullPage ?? false });
  fs.copyFileSync(filePath, path.join(PUBLIC_DIR, name));
  console.log('Captured:', name);
}

try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    serviceWorkers: 'block',
  });
  const page = await context.newPage();

  const goto = async (route, waitMs = 900) => {
    await page.goto(new URL(route, BASE).href, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(waitMs);
  };

  // 1. 首页
  await goto('/', 1100);
  await shot(page, '01-home.png');

  // 2. 题库列表
  await goto('/problems', 900);
  await shot(page, '02-problems-list.png');

  // 3. 比赛列表
  await goto('/contests', 900);
  await shot(page, '03-contests-list.png');

  // 4. 单场比赛详情
  await goto('/contests/atcoder/arc233', 900);
  await shot(page, '04-contest-detail.png');

  // 5. 题目详情页（纯题面逐段对照模式：收起右侧内嵌 IDE）
  await goto('/problems/atcoder/arc233_a', 1200);
  const closeIdeBtn = page.locator('button[title*="收起"], button[aria-label*="收起"], button[title*="关闭"]').first();
  if (await closeIdeBtn.isVisible().catch(() => false)) {
    await closeIdeBtn.click().catch(() => {});
    await page.waitForTimeout(500);
  } else {
    await page.keyboard.press('Meta+j').catch(() => {});
    await page.waitForTimeout(500);
  }
  await shot(page, '05-problem-bilingual.png');

  // 6. 题目样例与样例说明
  await page.evaluate(() => {
    const headings = Array.from(document.querySelectorAll('h2, h3'));
    const sampleH = headings.find((h) => /样例|Sample/i.test(h.textContent || ''));
    if (sampleH) sampleH.scrollIntoView({ behavior: 'instant', block: 'start' });
    else window.scrollTo(0, 900);
  });
  await shot(page, '06-problem-samples.png');

  // 7. 题目页内嵌 IDE / 编译器分栏
  await page.evaluate(() => window.scrollTo(0, 0));
  const headerIdeBtn = page.locator('header button[title*="IDE"], header button[title*="编译器"], header button:has-text("IDE"), header button:has-text("编译器")').first();
  if (await headerIdeBtn.isVisible().catch(() => false)) {
    await headerIdeBtn.click();
    await page.waitForTimeout(1400);
  }
  await shot(page, '07-problem-compiler.png');

  // 8. 题目页 AI 对话助手（点击右侧面板的「AI 对话」标签或悬浮按钮）
  const aiTab = page.getByRole('button', { name: 'AI 对话' }).first();
  if (await aiTab.isVisible().catch(() => false)) {
    await aiTab.click();
    await page.waitForTimeout(1000);
  } else {
    const aiFab = page.locator('button[title*="AI"], button[aria-label*="AI"]').last();
    if (await aiFab.isVisible().catch(() => false)) {
      await aiFab.click();
      await page.waitForTimeout(1000);
    }
  }
  await shot(page, '08-problem-ai-chat.png');

  // 9. 比赛日历
  await goto('/calendar', 1000);
  await shot(page, '09-calendar.png');

  // 10. 模拟赛管理页 + 11. 模拟赛详情页
  await goto('/simulator', 700);
  await page.evaluate(() => {
    const contest = {
      id: 'guide-demo-sim',
      name: '周末训练模拟赛 #1',
      minutes: 120,
      problems: [
        { platform: 'atcoder', id: 'arc233_a', points: 300, alias: '签到题 A' },
        { platform: 'codeforces', id: '1000A', points: 500, alias: '' },
        { platform: 'atcoder', id: 'abc034_b', points: 400, alias: '构造题 C' },
      ],
      sort: { by: 'original', dir: 'asc' },
      createdAt: Date.now() - 3600_000,
      elapsedMs: 1245_000,
      runningSince: Date.now() - 15_000,
      activeProblem: 'atcoder:arc233_a',
      activeProblemSince: Date.now() - 15_000,
      problemTimes: { 'atcoder:arc233_a#0': 620_000 },
      completed: { 'codeforces:1000A#0': true },
    };
    localStorage.setItem('ac-simulator-contests-v1', JSON.stringify([contest]));
  });
  await goto('/simulator', 900);
  await shot(page, '10-simulator-list.png');

  await goto('/contests/sim/guide-demo-sim', 1100);
  await shot(page, '11-simulator-contest.png');

  // 12. IDE 工作台
  await goto('/ide', 1600);
  await shot(page, '12-ide.png');

  // 13. 私有化平台
  await goto('/contests/private', 900);
  await shot(page, '13-private-hub.png');

  // 14. 浏览历史（写入两条演示记录到 IndexedDB ac-ide/view-history）
  await goto('/history', 700);
  await page.evaluate(async () => {
    await new Promise((resolve) => {
      const req = indexedDB.open('ac-ide', 2);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'path' });
        if (!db.objectStoreNames.contains('view-history')) db.createObjectStore('view-history', { keyPath: ['platform', 'problemId'] });
      };
      req.onsuccess = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('view-history')) { resolve(); return; }
        const tx = db.transaction('view-history', 'readwrite');
        const store = tx.objectStore('view-history');
        const now = Date.now();
        store.put({
          platform: 'atcoder',
          problemId: 'arc233_a',
          title: 'Strange Subset Sum',
          titleZh: '奇怪的子集和',
          contestId: 'arc233',
          firstVisitedAt: now - 3600_000,
          lastVisitedAt: now - 1800_000,
          totalDurationMs: 420_000,
          lastVerdict: 'AC',
          passedSamples: 3,
          totalSamples: 3,
        });
        store.put({
          platform: 'codeforces',
          problemId: '1000A',
          title: 'Codehorses T-shirts',
          titleZh: 'Codehorses T 恤',
          contestId: '1000',
          firstVisitedAt: now - 7200_000,
          lastVisitedAt: now - 5400_000,
          totalDurationMs: 255_000,
          lastVerdict: 'WA',
          passedSamples: 1,
          totalSamples: 2,
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      };
      req.onerror = () => resolve();
    });
  });
  await goto('/history', 900);
  await shot(page, '14-history.png');

  // 15. 抓取日志 /ci
  await goto('/ci', 1200);
  await shot(page, '15-ci-dashboard.png');

  // 16-21. 设置页六个分区
  const sections = [
    ['reading', '16-settings-reading.png'],
    ['home', '17-settings-home.png'],
    ['appearance', '18-settings-appearance.png'],
    ['coding', '19-settings-coding.png'],
    ['ai', '20-settings-ai.png'],
    ['data', '21-settings-data.png'],
  ];
  for (const [hash, filename] of sections) {
    await goto(`/settings#${hash}`, 900);
    await shot(page, filename);
  }

  // 22. 移动端首页 (390x844)
  const mobileCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
    serviceWorkers: 'block',
  });
  const mPage = await mobileCtx.newPage();
  await mPage.goto(new URL('/', BASE).href, { waitUntil: 'domcontentloaded' });
  await mPage.evaluate(() => document.fonts.ready);
  await mPage.waitForTimeout(1000);
  await shot(mPage, '22-mobile-home.png');
  await mobileCtx.close();

  await context.close();
} finally {
  await browser.close();
}
