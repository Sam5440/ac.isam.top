/**
 * 牛客（ac.nowcoder.com）匿名浏览器层。
 *
 * 为什么需要浏览器：牛客历史比赛没有稳定的公开列表接口，题面页也偶发 Cloudflare /
 * 风控质询；用真实 Chromium 匿名上下文（**不加载任何用户 profile、不导入 cookie**）
 * 既能让页面自己带齐匿名 cookie，又能在同源上下文里用 fetch 批量抓 HTML。
 *
 * 约束（任务硬规则）：
 *  - 只使用全新匿名 context：不读取用户浏览器数据、不设置任何牛客账号凭据；
 *  - 串行导航 + 就绪条件轮询，超时/重试有上限，验证码/登录墙直接放弃该 URL；
 *  - 同一 page 对象复用；页面内 fetch 并发有上限且带间隔，避免把站点打爆。
 */

import { chromium } from 'playwright';

import { NC_UA } from './nowcoder.mjs';
import { rnd, sleep } from './util.mjs';

export const NC_ORIGIN = 'https://ac.nowcoder.com';
export const NC_VIEWPORT = { width: 1366, height: 900 };

/** 验证码 / 登录墙 / 风控页：只看 <title> 与风控专用 DOM，不扫正文——
 *  题面正文里出现「验证码」这类词（例如讲验证码的题目）不能误判成拦截页。 */
const BLOCK_TITLE_RE =
  /安全验证|验证码|访问受限|人机验证|访问过于频繁|请先登录|登录后查看|just a moment|checking your browser|attention required/i;
const BLOCK_MARKUP_RE =
  /id="nc_1_wrapper"|class="[^"]*geetest|cf-browser-verification|captcha-container|class="[^"]*(?:slider|verify)-/i;

export function isBlockedHtml(html) {
  const text = String(html || '');
  if (!text) return false;
  // 页面里已经有真实内容（题面容器 / 比赛卡片）就不是拦截页
  if (/question-module|platform-item[^>]*data-id=/.test(text)) return false;
  const title = (/<title>([^<]*)<\/title>/i.exec(text) || [])[1] || '';
  if (title && BLOCK_TITLE_RE.test(title)) return true;
  return BLOCK_MARKUP_RE.test(text);
}

/** 登录墙/验证码异常：调用方据此记录并跳过，不再重试。 */
export class NowcoderBlockedError extends Error {
  constructor(url, reason) {
    super(`blocked (${reason}): ${url}`);
    this.name = 'NowcoderBlockedError';
    this.blocked = true;
    this.url = url;
  }
}

/**
 * 创建一个匿名浏览器会话并执行 fn，结束时确保关闭。
 * 回调入参：{ browser, context, page, goto, fetchInPage, close }
 *  - goto(url, opts) → { status, html, url }
 *  - fetchInPage(urls, opts) → [{ url, status, text, error? }]
 */
export async function withNowcoderBrowser(fn, { headless = true, onBlocked, warmup = true } = {}) {
  const browser = await chromium.launch({ headless });
  try {
    // 全新匿名 context：无 storageState、无持久化 profile、无扩展。
    const context = await browser.newContext({
      userAgent: NC_UA,
      viewport: NC_VIEWPORT,
      locale: 'zh-CN',
      timezoneId: 'Asia/Shanghai',
      serviceWorkers: 'block',
      acceptDownloads: false,
    });
    // 图片/字体/媒体一律中止：题面文字与 HTML 结构不需要它们，省带宽也更快。
    await context.route('**/*', (route) => {
      const type = route.request().resourceType();
      if (type === 'image' || type === 'font' || type === 'media') return route.abort();
      return route.continue();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(30000);

    // 先导航到站点源站，再交给回调。
    //
    // 为什么必须做（2026-12-06 事故根因）：新建的 page 停在 about:blank，文档源是
    // opaque origin，`fetch('https://ac.nowcoder.com/...')` 会因为跨源直接抛
    // "Failed to fetch"，于是 fetchInPage 的每一项都退化成串行 goto；而 problem-list
    // 是 JSON，goto 打开的是 Chrome 内置 JSON 查看器页面（`<pre>` 包着 JSON），
    // JSON.parse 必然失败 → 一路写 "list: problem-list failed"，看起来像「上下文坏了」。
    // 落到源站后同源 fetch 才真正可用（一次导航，代价可忽略）。
    if (warmup) {
      try {
        await gotoReady(page, `${NC_ORIGIN}/`, { timeout: 30000, retries: 1, onBlocked });
      } catch (e) {
        // 预热失败不致命：fetchInPage 仍有 goto 回退，只是慢
        if (e?.blocked) throw e;
      }
    }

    const api = {
      browser,
      context,
      page,
      goto: (url, opts) => gotoReady(page, url, opts),
      fetchInPage: (urls, opts) => fetchInPage(page, urls, opts),
    };

    return await fn({ ...api, onBlocked });
  } finally {
    await browser.close().catch(() => {});
  }
}

/** 等待页面达到可用状态：默认 readyState=complete，可指定选择器。 */
async function waitForReady(page, { readySelector, timeout = 30000 } = {}) {
  if (readySelector) {
    await page.waitForSelector(readySelector, { timeout, state: 'attached' });
    return;
  }
  await page.waitForFunction(() => document.readyState === 'complete', null, { timeout });
}

/**
 * 串行导航：domcontentloaded + 就绪轮询，超时 30s、重试 2 次、退避 800–2000ms。
 * 复用同一个 page；验证码/登录墙直接抛 NowcoderBlockedError。
 */
export async function gotoReady(
  page,
  url,
  { timeout = 30000, retries = 2, readySelector, onBlocked } = {},
) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout });
      const status = res ? res.status() : 0;
      await waitForReady(page, { readySelector, timeout });
      const html = await page.content();
      if (isBlockedHtml(html)) {
        const err = new NowcoderBlockedError(url, 'captcha-or-login');
        onBlocked?.(url, 'captcha-or-login');
        throw err;
      }
      return { status, html, url: page.url() };
    } catch (e) {
      if (e?.blocked) throw e;
      lastErr = e;
      if (attempt < retries) await sleep(rnd(800, 2000));
    }
  }
  throw lastErr;
}

/**
 * 同源批量取文本：在浏览器上下文里用 fetch（自动带匿名 cookie），
 * 返回 `{ url, status, text }`。失败项回退为单页 goto。
 *
 * @param {import('playwright').Page} page
 * @param {string[]} urls 绝对或同源相对 URL
 * @param {{concurrency?:number, gapMs?:number, onBlocked?:Function}} opts
 */
export async function fetchInPage(page, urls, { concurrency = 5, gapMs = 250, onBlocked } = {}) {
  const list = urls.map((u) => (u.startsWith('http') ? u : `${NC_ORIGIN}${u.startsWith('/') ? '' : '/'}${u}`));
  if (!list.length) return [];

  const raw = await page.evaluate(
    async ({ urls: targets, concurrency: n, gapMs: gap }) => {
      const out = new Array(targets.length);
      let cursor = 0;
      const nap = (ms) => new Promise((r) => setTimeout(r, ms));
      const worker = async () => {
        for (;;) {
          const i = cursor++;
          if (i >= targets.length) return;
          const url = targets[i];
          const ctl = new AbortController();
          const timer = setTimeout(() => ctl.abort(), 25000);
          try {
            const res = await fetch(url, {
              credentials: 'same-origin',
              headers: { Accept: 'text/html,application/json;q=0.9,*/*;q=0.8' },
              signal: ctl.signal,
            });
            const text = await res.text();
            out[i] = { url, status: res.status, text };
          } catch (e) {
            out[i] = { url, status: 0, text: '', error: String((e && e.message) || e) };
          } finally {
            clearTimeout(timer);
          }
          if (gap) await nap(gap);
        }
      };
      await Promise.all(Array.from({ length: Math.max(1, Math.min(n, targets.length)) }, worker));
      return out;
    },
    { urls: list, concurrency, gapMs },
  );

  // 失败 / 风控页回退单页导航（串行、带退避）。
  const results = [];
  for (const r of raw) {
    const blocked = r.status >= 400 || !r.text || isBlockedHtml(r.text);
    if (!blocked) {
      results.push(r);
      continue;
    }
    try {
      const nav = await gotoReady(page, r.url, { onBlocked });
      results.push({ url: r.url, status: nav.status, text: nav.html, via: 'goto' });
    } catch (e) {
      if (e?.blocked) onBlocked?.(r.url, 'captcha-or-login');
      results.push({ url: r.url, status: r.status, text: r.text || '', error: e?.message || String(e) });
    }
  }
  return results;
}
