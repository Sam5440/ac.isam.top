import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = process.env.BASE_URL || 'http://127.0.0.1:3108';
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });

const SAMPLE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 260 90">' +
  '<rect x="10" y="15" width="70" height="45" rx="6" fill="none" stroke="currentColor" stroke-width="2"/>' +
  '<line x1="80" y1="37" x2="170" y2="37" stroke="#2563eb" stroke-width="2"/>' +
  '<circle cx="205" cy="37" r="22" fill="#16a34a" fill-opacity="0.18" stroke="#16a34a" stroke-width="2"/>' +
  '<text x="45" y="42" text-anchor="middle" fill="currentColor" font-size="13">Node</text>' +
  '</svg>';

try {
  // 1) 真实已整理 PDF 题目页面（104076m 与 104076d）亮色 & 暗色双主题验证
  for (const theme of ['light', 'dark']) {
    for (const pid of ['104076m', '104076d']) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
      await context.addInitScript(({ t, origin }) => {
        if (window.location.origin !== origin) return;
        localStorage.setItem('ac-seen-version-v1', '999.0.0');
        localStorage.setItem('stmt-settings-v1', JSON.stringify({ theme: t, langMode: 'both' }));
      }, { t: theme, origin: new URL(base).origin });
      const page = await context.newPage();
      const issues = [];
      page.on('pageerror', (e) => issues.push(e.message));

      await page.goto(`${base}/problems/cf-gyms/${pid}`, { waitUntil: 'domcontentloaded' });
      const alert = page.locator('[data-pdf-disclaimer]');
      await alert.waitFor({ state: 'visible', timeout: 10000 });
      const alertText = await alert.innerText();
      assert.match(alertText, /识别与翻译不一定准确，请务必以原题 PDF 题面为准/);
      assert.match(await page.content(), /AI 整理/);

      // 已整理 PDF 题默认收起 iframe，点击可展开并再次收起
      assert.equal(await page.locator('iframe[title="PDF 题面"]').count(), 0);
      await page.getByRole('button', { name: '查看 PDF 原件' }).click();
      assert.equal(await page.locator('iframe[title="PDF 题面"]').count(), 1);
      await page.getByRole('button', { name: '收起 PDF 原件' }).click();
      assert.equal(await page.locator('iframe[title="PDF 题面"]').count(), 0);

      // SVG 配图渲染可见：104076m 译文把图注 carry 译为「进位」，中英各保留 1 张；104076d 纯符号图指纹相同，自动去重为 1 张
      const expectedSvgs = pid === '104076m' ? 2 : 1;
      const svgCount = await page.locator('.stmt-svg svg').count();
      assert.equal(svgCount, expectedSvgs, `${theme} ${pid} expected ${expectedSvgs} .stmt-svg svg, got ${svgCount}`);
      const box = await page.locator('.stmt-svg svg').first().boundingBox();
      assert.ok(box && box.width > 100 && box.height > 30, `${theme} ${pid} SVG bounding box should be visible`);

      const isDark = await page.locator('html').evaluate((el) => el.classList.contains('dark'));
      assert.equal(isDark, theme === 'dark');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(overflow <= 1, `${theme} ${pid} horizontal overflow ${overflow}px`);
      assert.deepEqual(issues, []);
      await context.close();
    }
  }

  // 2) 模拟赛题目页（同指纹 SVG 对照去重 + 未整理态回退检查）
  const simPayload = {
    id: 'e2e-pdf-svg-sim',
    name: 'PDF SVG 测试赛',
    minutes: 120,
    problems: [{ platform: 'cf-gyms', id: '104076m', points: 100 }],
    sort: { by: 'original', dir: 'asc' },
    createdAt: Date.now(),
  };

  for (const theme of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
    await context.addInitScript(({ t, sim, origin }) => {
      if (window.location.origin !== origin) return;
      localStorage.setItem('ac-seen-version-v1', '999.0.0');
      localStorage.setItem('stmt-settings-v1', JSON.stringify({ theme: t, langMode: 'both' }));
      localStorage.setItem('ac-simulator-contests-v1', JSON.stringify([sim]));
    }, { t: theme, sim: simPayload, origin: new URL(base).origin });

    const page = await context.newPage();
    const issues = [];
    page.on('pageerror', (e) => issues.push(e.message));

    await page.route('**/api/problems/cf-gyms/104076m', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: '104076m',
          platform: 'cf-gyms',
          contestId: 104076,
          index: 'M',
          title: 'Best Carry Player',
          titleZh: '最佳进位选手',
          url: 'https://codeforces.com/gym/104076/problem/M',
          timeLimitMs: 1000,
          memoryLimitMb: 512,
          statementPdf: 'https://codeforces.com/gym/104076/attachments',
          statementFormat: 'pdf',
          pdfFormattedAt: '2026-12-01T12:00:00.000Z',
          pdfFormatModel: 'gpt-6.1-sol',
          statementMd: `Prof. Pang is given $n$ numbers.\n\n${SAMPLE_SVG}\n\n## Input\n\nOne integer $T$ ($1 \\le T \\le 10^5$).`,
          statementZhMd: `Pang 教授得到了 $n$ 个数。\n\n${SAMPLE_SVG}\n\n## 输入格式\n\n一个整数 $T$（$1 \\le T \\le 10^5$）。`,
          samples: [{ input: '2\n3\n9 99 999\n1\n12345\n', output: '5\n0\n' }],
          translateModel: 'gpt-6.1-sol',
        }),
      });
    });

    await page.goto(`${base}/contests/sim/e2e-pdf-svg-sim/problems/1`, { waitUntil: 'networkidle' });
    const alert = page.locator('[data-pdf-disclaimer]');
    await alert.waitFor({ state: 'visible', timeout: 10000 });
    assert.match(await alert.innerText(), /识别与翻译不一定准确，请务必以原题 PDF 题面为准/);

    // 相同指纹 SVG 在对照模式下自动去重只保留 1 份
    const svgCount = await page.locator('.stmt-svg svg').count();
    assert.equal(svgCount, 1, `expected deduplicated SVG count=1, got ${svgCount}`);
    assert.match(await page.locator('body').innerText(), /9 99 999/);
    assert.deepEqual(issues, []);
    await context.close();
  }

  console.log('pdf-statement-svg e2e: ok');
} finally {
  await browser.close();
}
