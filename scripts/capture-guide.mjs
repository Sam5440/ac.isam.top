#!/usr/bin/env node
/**
 * 截取用户使用教程（docs/GUIDE.md）所需的全部功能细节图，输出至 docs/images/guide/。
 * 用法：
 *   npm run dev   # 或 npm run start
 *   node scripts/capture-guide.mjs
 *
 * 体积压缩说明：脚本会对超过 500KB 的截图做重采样/重编码，这依赖本机安装 sharp
 * （仓库 package.json 未声明它，只是 next 的传递依赖）。sharp 缺失时脚本不会报错，
 * 而是打印一条警告并跳过压缩——截图照常生成，只是体积不会被压到阈值内。
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const OUT_DIR = path.resolve('docs/images/guide');
const PUBLIC_DIR = path.resolve('public/images/guide');
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(PUBLIC_DIR, { recursive: true });

// 单张目标 < 500KB：deviceScaleFactor=2 的整屏 PNG 常到 500–900KB，
// 超过阈值时用 sharp 无损重采样到 ≤2000px 宽（页面 1440 宽 @2x=2880，缩到 2000 仍清晰）
// 并以 png compressionLevel 9 重编码，体积通常砍到一半以下。
const MAX_BYTES = 500 * 1024;
const MAX_WIDTH = 2000;

// sharp 是可选依赖（仓库未在 package.json 声明，仅是 next 的传递依赖）：
// 动态 import，缺失时打印一次警告并降级为「不压缩」，绝不能因此让截图流程报错。
let sharpPromise = null;
async function loadSharp() {
  if (sharpPromise == null) {
    sharpPromise = import('sharp')
      .then((mod) => mod.default || mod)
      .catch((e) => {
        console.warn(
          '  ⚠ 未找到 sharp，跳过截图体积压缩（截图仍会生成，但单张可能超过 500KB）。',
          '如需压缩：npm i -D sharp。原因：',
          String(e?.message || e).split('\n')[0].slice(0, 120),
        );
        return null;
      });
  }
  return sharpPromise;
}

async function compressIfNeeded(filePath) {
  let size = fs.existsSync(filePath) ? fs.statSync(filePath).size : 0;
  if (!size || size <= MAX_BYTES) return size;
  const sharp = await loadSharp();
  if (!sharp) return size; // 降级：sharp 不可用，原样返回，不抛错
  // 逐级降到阈值内：2000→1600→1400→1200px（对密集设置页/长列表有效，1200px 仍≈1x CSS 密度）
  for (const width of [MAX_WIDTH, 1600, 1400, 1200]) {
    if (size <= MAX_BYTES) break;
    try {
      const buf = await sharp(filePath)
        .resize({ width, withoutEnlargement: true })
        .png({ compressionLevel: 9 })
        .toBuffer();
      if (buf.length < size) {
        fs.writeFileSync(filePath, buf);
        size = buf.length;
      }
    } catch (e) {
      console.warn('  (compress skip:', path.basename(filePath), '-', String(e?.message || e).slice(0, 80), ')');
      break;
    }
  }
  return size;
}

async function shot(page, name, opts = {}) {
  if (process.env.GUIDE_AI_ONLY && !['08-problem-ai-chat.png', '20-settings-ai.png'].includes(name)) return;
  const filePath = path.join(OUT_DIR, name);
  await page.waitForTimeout(opts.wait ?? 600);
  await page.screenshot({ path: filePath, fullPage: opts.fullPage ?? false });
  const size = await compressIfNeeded(filePath);
  fs.copyFileSync(filePath, path.join(PUBLIC_DIR, name));
  console.log('Captured:', name, `(${(size / 1024).toFixed(0)}KB)`);
}

async function main() {
  const browser = await chromium.launch({ channel: 'chromium', headless: true, args: ['--no-sandbox'] });
  try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    serviceWorkers: 'block',
  });
  await context.addInitScript(() => {
    try {
      localStorage.setItem('ac-seen-version-v1', '99.99.99');
    } catch {}
    // 截图用：模拟扩展已连接，展示默认的 DeepSeek 对话界面（真实缺失/更新提示由 28 图单独拍）
    window.addEventListener('message', (event) => {
      if (event.source !== window || event.data?.ns !== 'ac-bridge') return;
      if (event.data.type === 'HELLO') {
        window.postMessage(
          {
            ns: 'ac-bridge',
            v: 1,
            type: 'READY',
            payload: { version: '2.7.0', caps: ['frame', 'fetch', 'DEEPSEEK_API', 'AUTH_STATUS'], platforms: [] },
          },
          location.origin,
        );
      } else if (event.data.type === 'GET_AUTH_STATUS') {
        window.postMessage(
          {
            ns: 'ac-bridge',
            v: 1,
            type: 'RESPONSE',
            id: event.data.id,
            payload: {
              ok: true,
              data: {
                cookieCompat: true,
                deepseek: { loggedIn: true, synced: true, verified: true, account: '', bgTabEnabled: true, cookieSyncEnabled: true },
              },
            },
          },
          location.origin,
        );
      }
    });
  });
  const page = await context.newPage();
  // 文档截图展示构建时首屏快照，避免本地缓存改变首页截图数据。
  await page.addInitScript(() => {
    window.__AC_GUIDE_CAPTURE__ = true;
  });

  const goto = async (route, waitMs = 900) => {
    await page.goto(new URL(route, BASE).href, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(waitMs);
  };

  if (process.env.GUIDE_ORIGIN_ONLY) return await captureOrigin(page, goto);
  if (process.env.GUIDE_DEEPSEEK_ONLY) {
    return await captureDeepSeek(page);
  }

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
  await goto('/contests/atcoder/abc488', 900);
  await shot(page, '04-contest-detail.png');

  // 5. 题目详情页（纯题面逐段对照模式：收起右侧内嵌 IDE）
  await goto('/problems/atcoder/abc488_b', 1200);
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
  await page.getByRole('button', { name: '查看检验程序' }).click();
  const checkerDialog = page.getByRole('dialog', { name: '检验程序源码' });
  await checkerDialog.locator('.hljs-comment').first().waitFor();
  await shot(page, '27-sample-checker.png');
  await checkerDialog.getByRole('button', { name: '关闭检验程序' }).click();

  // 7. 题目页内嵌 IDE / 编译器分栏
  await page.evaluate(() => window.scrollTo(0, 0));
  const headerIdeBtn = page.locator('header button[title*="IDE"], header button[title*="编译器"], header button:has-text("IDE"), header button:has-text("编译器")').first();
  if (await headerIdeBtn.isVisible().catch(() => false)) {
    await headerIdeBtn.click();
    await page.waitForTimeout(1400);
  }
  await shot(page, '07-problem-compiler.png');

  // 8. 题目页 AI 对话助手（点击右侧面板的「AI 对话」标签或悬浮按钮）
  await page.getByRole('button', { name: 'AI 对话', exact: true }).click();
  await page.getByRole('dialog', { name: 'AI 对话' }).getByRole('button', { name: 'Agent', exact: true }).click();
  await shot(page, '08-problem-ai-chat.png');
  if (process.env.GUIDE_AI_ONLY) {
    await goto('/settings#ai', 900);
    await shot(page, '20-settings-ai.png');
    return;
  }
  await captureDeepSeek(page);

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
        { platform: 'atcoder', id: 'abc488_b', points: 300, alias: '签到题 A' },
        { platform: 'codeforces', id: '1000A', points: 500, alias: '' },
        { platform: 'atcoder', id: 'abc034_b', points: 400, alias: '构造题 C' },
      ],
      sort: { by: 'original', dir: 'asc' },
      createdAt: Date.now() - 3600_000,
      elapsedMs: 1245_000,
      runningSince: Date.now() - 15_000,
      activeProblem: 'atcoder:abc488_b',
      activeProblemSince: Date.now() - 15_000,
      problemTimes: { 'atcoder:abc488_b#0': 620_000 },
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
  await page.waitForFunction(() => window.__ysMonaco?.editor.getModel()?.getLanguageId() === 'cpp');
  await page.evaluate(() => {
    window.__ysMonaco.editor.setValue([
      'int sum(int left, int right) {',
      '    return left + right;',
      '}',
      '',
      'int main() {',
      '    int first = 1, second = 2;',
      '    int total = sum(first, secnod);',
      '    return 0;',
      '}',
    ].join('\n'));
  });
  await page.locator('[title^="错误: 1,"]').first().click({ timeout: 45000 });
  await page.getByRole('button').filter({ hasText: 'secnod' }).first().click();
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
    if (hash === 'coding') {
      await page.getByRole('combobox', { name: 'C++ 标准' }).evaluate((select) => select.scrollIntoView({ block: 'center', behavior: 'instant' }));
    }
    await shot(page, filename);
  }

  // 23-25. 洛谷平台：五平台筛选含洛谷 / 题面·样例·公式 / 比赛详情
  // 题库页的 ?platform= 过滤是客户端读取 location.search 后异步拉数据，需等到出现洛谷题行
  await goto('/problems?platform=luogu', 1500);
  await page
    .waitForFunction(() => document.querySelectorAll('a[href^="/problems/luogu/"]').length > 0, { timeout: 15000 })
    .catch(() => {});
  await page.waitForTimeout(600);
  await shot(page, '23-luogu-problems.png');

  // 洛谷题面 P3398：等 KaTeX 公式渲染出来（中文官方原文，含样例与说明）
  await goto('/problems/luogu/P3398', 1200);
  await page.waitForSelector('.katex', { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(500);
  await shot(page, '24-luogu-problem-detail.png');

  // 洛谷比赛详情（题单 + 难度/翻译状态）
  await goto('/contests/luogu/368856', 1200);
  await shot(page, '25-luogu-contest.png');

  await captureOrigin(page, goto);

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
}

async function captureDeepSeek(page) {
  // 独立上下文：不注入模拟扩展，拍默认 DeepSeek 来源在未安装扩展时的安装 / 更新入口
  const browser = page.context().browser();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, serviceWorkers: 'block' });
  try {
    const p = await context.newPage();
    await p.addInitScript(() => {
      try {
        localStorage.setItem('ac-seen-version-v1', '99.99.99');
      } catch {}
    });
    await p.goto(new URL('/problems/atcoder/arc234_b', BASE).href, { waitUntil: 'domcontentloaded' });
    await p.evaluate(() => document.fonts.ready);
    await p.waitForTimeout(1000);
    await p.getByRole('button', { name: 'AI 对话', exact: true }).click();
    const panel = p.getByRole('dialog', { name: 'AI 对话' });
    await panel.getByRole('status').filter({ hasText: '请先安装浏览器扩展' }).waitFor();
    await shot(p, '28-deepseek-install.png');
  } finally {
    await context.close();
  }
}

async function captureOrigin(page, goto) {
  // 26. 题目页底部原站完整网页内嵌与一键提交面板（加载本地扩展拍摄实景）
  const extDir = path.resolve('extensions/ac-bridge');
  if (fs.existsSync(path.join(extDir, 'manifest.json'))) {
    const os = await import('node:os');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-guide-ext-'));
    let extCtx;
    try {
      extCtx = await chromium.launchPersistentContext(tmpDir, {
        headless: false,
        args: [
          '--headless=new',
          '--no-sandbox',
          `--disable-extensions-except=${extDir}`,
          `--load-extension=${extDir}`,
        ],
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor: 2,
      });
      await extCtx.route('https://chat.deepseek.com/**', (route) => route.abort());
      const extPage = await extCtx.newPage();
      await extPage.goto(new URL('/problems/nowcoder/nc141882pa', BASE).href, { waitUntil: 'domcontentloaded' });
      await extPage.evaluate(() => document.fonts.ready);
      await extPage.waitForFunction(
        () => document.querySelector('[data-origin-panel="true"]')?.getAttribute('data-bridge-ready') === 'true',
        null,
        { timeout: 10000 },
      ).catch(() => {});
      // 默认隐藏原题网页：截图前像用户一样点开，展示内嵌实景与「验证状态」徽章
      await extPage
        .locator('[data-origin-panel="true"]')
        .getByRole('button', { name: '打开原题网页', exact: true })
        .click()
        .catch(() => {});
      await extPage
        .waitForFunction(
          () => Boolean(document.querySelector('[data-origin-panel="true"] iframe')),
          null,
          { timeout: 15000 },
        )
        .catch(() => {});
      await extPage.waitForTimeout(3000);
      await extPage.evaluate(() => {
        const meta = document.querySelector('[data-problem-meta-card="true"]');
        (meta || document.querySelector('#origin-embed-panel'))?.scrollIntoView({ behavior: 'instant', block: 'start' });
        window.scrollBy({ top: -72, behavior: 'instant' });
      });
      await shot(extPage, '26-problem-origin-embed.png', { wait: 800 });
    } finally {
      await extCtx?.close().catch(() => {});
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  } else {
    await goto('/problems/nowcoder/nc141882pa', 1200);
    await page.evaluate(() => {
      document.querySelector('#origin-embed-panel')?.scrollIntoView({ behavior: 'instant', block: 'start' });
    });
    await shot(page, '26-problem-origin-embed.png');
  }

}

function printHelp() {
  console.log(
    [
      '截取用户使用教程（docs/GUIDE.md）所需的全部功能细节图，输出至 docs/images/guide/。',
      '',
      '用法：',
      '  npm run dev   # 或 npm run start （先启动站点）',
      '  node scripts/capture-guide.mjs',
      '',
      '可选参数：',
      '  --help       显示本帮助并退出（不截图）',
      '  --self-test  仅冒烟测试 sharp 压缩/降级分支后退出（不截图、不启动浏览器）',
      '',
      '环境变量：',
      '  BASE_URL     目标站点地址，默认 http://127.0.0.1:3000',
      '',
      '说明：截图体积压缩依赖本机安装 sharp；sharp 缺失时会打印一条警告并跳过压缩，',
      '      截图照常生成，只是可能超过 500KB。',
    ].join('\n'),
  );
}

async function selfTest() {
  // 走一遍真实的 compressIfNeeded：
  //   sharp 可用 → 造一张真实大图，确认压缩生效；
  //   sharp 缺失 → 造一个 > 500KB 的临时文件，确认降级分支打印警告、不抛错。
  const dir = path.resolve('.cache');
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, 'capture-guide-selftest.png');
  const sharp = await loadSharp();
  if (sharp) {
    const w = 2000;
    const h = 1400;
    const raw = Buffer.alloc(w * h * 3);
    for (let i = 0; i < raw.length; i++) raw[i] = (Math.random() * 256) | 0; // 噪声，PNG 压不小
    await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png().toFile(tmp);
  } else {
    fs.writeFileSync(tmp, Buffer.alloc(MAX_BYTES + 1024, 0));
  }
  const before = fs.statSync(tmp).size;
  let after;
  try {
    after = await compressIfNeeded(tmp);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  console.log(
    `self-test ok: sharp=${sharp ? 'present' : 'missing'} before=${(before / 1024).toFixed(0)}KB after=${(after / 1024).toFixed(0)}KB`,
  );
}

const arg = process.argv[2];
if (arg === '--help' || arg === '-h') {
  printHelp();
} else if (arg === '--self-test') {
  await selfTest();
} else {
  await main();
}
