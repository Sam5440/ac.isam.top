import { sleep } from './util.mjs';

/**
 * 洛谷（www.luogu.com.cn）抓取模块。
 *
 * 关键事实（2026-12 实测）：
 *  - 题面页 / 比赛页对普通 curl 返回 302 反爬 cookie 挑战（ws-action: cc），
 *    必须用真实 Chromium（playwright, headless）匿名访问一次让挑战 cookie 落地。
 *  - 页面的**结构化数据**不是从 DOM 里抠，而是 SSR 注入在
 *    `<script id="lentille-context">{…}</script>` 里（洛谷 Lentille 框架）：
 *    题目正文 `data.problem.contenu` 就是原始 Markdown（含 $…$ 公式、``` 代码块、
 *    相对图片/链接），样例在 `data.problem.samples`（[input, output] 数组），
 *    时限/空间在 `data.problem.limits`（time 毫秒数组 / memory KB 数组）。
 *    直接从 DOM 解析 KaTeX 既慢又容易丢公式，所以一律读 lentille-context。
 *  - `?_contentOnly=1` 只返回约 13–50KB 的 SSR 片段（不含整站 JS），
 *    可在页面上下文里 fetch 复用已落地 cookie，比整页导航快得多。
 *  - 比赛列表 `/_contentOnly` 的 `data.contests.result` 带 startTime / endTime /
 *    problemCount 等；比赛详情 `data.contestProblems` 带 [{no, problem:{pid,name,…}}]。
 *
 * 站点题面默认中文，因此中文题把 statementZhMd 直接写成原文（translateModel
 * 记为「官方原文」），AI 翻译管线自动跳过；英文原题（CJK 比例很低）才置空译文。
 */

export const LUOGU_BASE = 'https://www.luogu.com.cn';
const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export function luoguProblemUrl(pid) {
  return `${LUOGU_BASE}/problem/${encodeURIComponent(String(pid))}`;
}

export function luoguContestUrl(contestId) {
  return `${LUOGU_BASE}/contest/${encodeURIComponent(String(contestId))}`;
}

/* ============================== 纯函数：解析 ============================== */

/** 从 SSR HTML 里取出 lentille-context 的 JSON；不存在/解析失败返回 null。 */
export function parseLentilleContext(html) {
  const m = /<script id="lentille-context"[^>]*>([\s\S]*?)<\/script>/.exec(String(html ?? ''));
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

/** `/_lfe/tags` 的 JSON → Map<tagId, { name, type }>（解析失败返回空 Map）。 */
export function buildLuoguTagMap(raw) {
  const map = new Map();
  let data = raw;
  if (typeof raw === 'string') {
    try {
      data = JSON.parse(raw);
    } catch {
      return map;
    }
  }
  for (const tag of data?.tags ?? []) {
    if (tag && Number.isFinite(Number(tag.id))) map.set(Number(tag.id), { name: String(tag.name ?? ''), type: Number(tag.type) });
  }
  return map;
}

/** 题目的算法标签名：只取 type=2（算法分类）的标签。 */
export function luoguTagNames(tagIds, tagMap) {
  if (!(tagMap instanceof Map)) return [];
  const out = [];
  for (const id of Array.isArray(tagIds) ? tagIds : []) {
    const tag = tagMap.get(Number(id));
    if (!tag || tag.type !== 2 || !tag.name) continue;
    if (!out.includes(tag.name)) out.push(tag.name);
  }
  return out;
}

/**
 * 把洛谷 Markdown 里的站内相对链接/图片补成绝对 URL。
 * 例：`[P1001](/problem/P1001)` → `https://www.luogu.com.cn/problem/P1001`；
 *     `//cdn.luogu.com.cn/...` → `https://cdn.luogu.com.cn/...`。
 * 只处理明确以 `/` 开头的协议相对/根相对地址，不动 http(s)、锚点与 mailto。
 */
export function absolutizeLuoguMarkdown(md, base = LUOGU_BASE) {
  const root = String(base).replace(/\/+$/, '');
  return String(md ?? '')
    .replace(/(\]\()(\/\/[^)\s]+)/g, (_, p, url) => `${p}https:${url}`)
    .replace(/(\]\()(\/[^)\s]+)/g, (_, p, url) => `${p}${root}${url}`)
    .replace(/\b(src|href)=("|')(\/\/[^"']+)\2/gi, (_, attr, q, url) => `${attr}=${q}https:${url}${q}`)
    .replace(/\b(src|href)=("|')(\/[^"']+)\2/gi, (_, attr, q, url) => `${attr}=${q}${root}${url}${q}`);
}

/**
 * 中英文粗判：剥掉公式/代码/链接/图片后按 CJK 字符占比。
 * 与 nowcoder 同口径（阈值 0.2），官方中文题普遍 >0.9，英文原题 <0.02。
 */
export function detectLuoguLanguage(md) {
  const t = String(md ?? '')
    .replace(/\$\$[\s\S]*?\$\$/g, ' ')
    .replace(/\$[^$\n]+?\$/g, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]\([^)]*\)/g, ' ');
  const cjk = (t.match(/[\u4e00-\u9fff]/g) || []).length;
  const latin = (t.match(/[A-Za-z]/g) || []).length;
  return cjk / Math.max(1, cjk + latin) >= 0.2 ? 'zh' : 'en';
}

/** 把 contenu 的若干小节拼成 Markdown 题面（保留原始公式与代码块）。 */
export function buildLuoguStatement(contenu) {
  const c = contenu && typeof contenu === 'object' ? contenu : {};
  const section = (title, body) => {
    const text = typeof body === 'string' ? body.replace(/\r\n?/g, '\n').trim() : '';
    return text ? `## ${title}\n\n${text}` : '';
  };
  return [
    section('题目背景', c.background),
    section('题目描述', c.description),
    section('输入格式', c.formatI),
    section('输出格式', c.formatO),
    section('说明/提示', c.hint),
  ]
    .filter(Boolean)
    .join('\n\n')
    .trim();
}

/** `data.problem.samples`（[input, output, note?] 数组）→ [{input,output,note?}]。 */
export function parseLuoguSamples(samples) {
  const out = [];
  for (const item of Array.isArray(samples) ? samples : []) {
    if (!Array.isArray(item)) continue;
    const input = String(item[0] ?? '').replace(/\r\n?/g, '\n');
    const output = String(item[1] ?? '').replace(/\r\n?/g, '\n');
    const sample = { input, output };
    if (item.length > 2 && typeof item[2] === 'string' && item[2].trim()) {
      sample.note = item[2].replace(/\r\n?/g, '\n');
    }
    out.push(sample);
  }
  return out;
}

/** `data.problem.limits`（time 毫秒数组 / memory KB 数组）→ 首个有效值。 */
export function parseLuoguLimits(limits) {
  const firstFinite = (arr) => {
    for (const v of Array.isArray(arr) ? arr : []) {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) return n;
    }
    return null;
  };
  const timeMs = firstFinite(limits?.time);
  const memKb = firstFinite(limits?.memory);
  return {
    timeLimitMs: timeMs,
    memoryLimitMb: memKb != null ? Math.round(memKb / 1024) : null,
  };
}

/**
 * 从 lentille-context 里挑出「默认展示」的题面内容。
 * 洛谷默认中文：contenu.locale 多为 zh-CN；英文原题 conŧenu.locale 为 en。
 * 若 contenu 缺失标题/正文，则回退到 translations 里的 zh-CN / en。
 */
function pickLuoguContent(ctx) {
  const p = ctx?.data?.problem;
  if (!p) return null;
  const base = p.contenu && typeof p.contenu === 'object' ? p.contenu : {};
  const tr = ctx?.data?.translations && typeof ctx.data.translations === 'object' ? ctx.data.translations : {};
  const locale = String(base.locale || '').toLowerCase();
  const hasBody = (c) => Boolean(c && (c.description || c.formatI || c.formatO || c.hint));
  let primary = base;
  if (!hasBody(primary)) {
    if (hasBody(tr['zh-CN'])) primary = tr['zh-CN'];
    else if (hasBody(tr.en)) primary = tr.en;
  }
  // 默认内容缺失时用 translations 兜底（多数题都有）
  if (locale.startsWith('en') && hasBody(tr.en)) primary = tr.en;
  else if (locale.startsWith('zh') && hasBody(tr['zh-CN']) && !hasBody(base)) primary = tr['zh-CN'];
  return { problem: p, base, translations: tr, primary };
}

/** 题目是否「有正文」（有题面即可收录；只有名称无正文视为空题号）。 */
export function isLuoguProblemUsable(problem) {
  if (!problem || typeof problem !== 'object') return false;
  const md = buildLuoguStatement(problem.contenu);
  return md.length > 0;
}

/**
 * lentille-context → 站点题目记录（字段对齐现有平台）。
 * 返回 null 表示题目不存在 / 空题面（调用方视为「跳过」）。
 * @param {object} ctx  lentille-context
 * @param {{ tagMap?: Map, contestId?: string|null, index?: string|null, fetchedAt?: string }} [opts]
 */
export function normalizeLuoguProblem(ctx, opts = {}) {
  const picked = pickLuoguContent(ctx);
  if (!picked) return null;
  const p = picked.problem;
  const pid = String(p.pid ?? '').trim();
  if (!pid) return null;

  const statementMd = absolutizeLuoguMarkdown(buildLuoguStatement(picked.primary));
  if (!statementMd) return null;

  const language = detectLuoguLanguage(statementMd);
  const titleRaw = String(picked.primary?.name || p.name || pid).trim() || pid;
  const samples = parseLuoguSamples(p.samples);
  const { timeLimitMs, memoryLimitMb } = parseLuoguLimits(p.limits);
  const tags = luoguTagNames(p.tags, opts.tagMap);
  const provider = p.provider && typeof p.provider === 'object' ? p.provider : null;

  const record = {
    id: pid,
    platform: 'luogu',
    contestId: opts.contestId != null ? String(opts.contestId) : null,
    index: opts.index ? String(opts.index) : pid,
    title: titleRaw,
    titleZh: language === 'zh' ? titleRaw : null,
    url: luoguProblemUrl(pid),
    difficulty: null, // 洛谷难度是 1–7 色阶，刻意不塞进数值 difficulty（见 AGENTS）
    tags,
    timeLimitMs,
    memoryLimitMb,
    statementMd,
    statementZhMd: language === 'zh' ? statementMd : null,
    samples,
    language,
    fetchedAt: opts.fetchedAt || new Date().toISOString(),
  };
  if (language === 'zh') record.translateModel = '官方原文';
  if (provider?.name) record.source = String(provider.name);
  return record;
}

/** 比赛列表 lentille-context → 比赛摘要数组（已结束的由调用方再筛）。 */
export function parseLuoguContestList(ctx) {
  const rows = ctx?.data?.contests?.result;
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((c) => c && Number.isFinite(Number(c.id)))
    .map((c) => ({
      id: String(c.id),
      name: String(c.name ?? ''),
      startTime: Number(c.startTime) || null,
      endTime: Number(c.endTime) || null,
      problemCount: Number(c.problemCount) || 0,
      visibility: c.visibility ?? null,
      rated: c.rated ?? null,
      host: c.host?.name ?? null,
    }));
}

/**
 * 比赛详情 lentille-context → { meta, problems }。
 * problems：[{ pid, name, index, difficulty }]，index 为比赛内题号（A/B/C…）。
 * contestProblems 为空（未开始 / 私有 / 无权限）时 problems 返回 []。
 */
export function normalizeLuoguContest(ctx) {
  const c = ctx?.data?.contest;
  if (!c || !Number.isFinite(Number(c.id))) return null;
  const rows = Array.isArray(ctx?.data?.contestProblems) ? ctx.data.contestProblems : [];
  const problems = [];
  for (const row of rows) {
    const pid = String(row?.problem?.pid ?? '').trim();
    if (!pid) continue;
    problems.push({
      pid,
      name: String(row?.problem?.name ?? '').trim(),
      index: String(row?.no ?? '').trim().toUpperCase() || pid,
      difficulty: row?.problem?.difficulty ?? null,
      score: row?.score ?? null,
    });
  }
  const startTime = Number(c.startTime) || null;
  const endTime = Number(c.endTime) || null;
  return {
    meta: {
      id: String(c.id),
      platform: 'luogu',
      title: String(c.name ?? `contest-${c.id}`).trim(),
      titleZh: String(c.name ?? `contest-${c.id}`).trim(),
      startTime: startTime ? new Date(startTime * 1000).toISOString() : null,
      durationSeconds: startTime && endTime ? Math.max(0, endTime - startTime) : null,
      ratedRange: null,
      url: luoguContestUrl(c.id),
      problems: problems.map((p) => p.pid),
    },
    problems,
  };
}

/* ============================== 浏览器会话 ============================== */

/**
 * 洛谷 `_contentOnly` 响应的处理分类（纯函数，便于单测锁定语义）：
 *  - 'ok'          200，正常 SSR；
 *  - 'unavailable' 404 / 401 / 403：不存在或对匿名用户不可见（未公开/审核中/无权限），
 *                  直接跳过，绝不重试；
 *  - 'retry'       其它 4xx/5xx，视为瞬时错误，可重试。
 */
export function classifyLuoguStatus(status) {
  const code = Number(status);
  if (code === 200) return 'ok';
  if (code === 404 || code === 401 || code === 403) return 'unavailable';
  return 'retry';
}

/** 启动匿名 Chromium 会话，并访问一次题面页让反爬 cookie 落地。 */
export async function createLuoguSession({ headless = true } = {}) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ headless });
  const context = await browser.newContext({
    userAgent: UA,
    locale: 'zh-CN',
    viewport: { width: 1366, height: 900 },
  });
  const page = await context.newPage();
  await page.goto(luoguProblemUrl('P1000'), { timeout: 60000, waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(600);
  return {
    browser,
    context,
    page,
    async close() {
      await browser.close().catch(() => {});
    },
  };
}

/**
 * 在页面上下文里 fetch `?_contentOnly=1`，复用已落地 cookie。
 * 返回 { status, html }；404 / 401 / 403 也正常返回（由调用方判成「不存在/不可见」）。
 * 401/403 是洛谷对「未公开 / 审核中 / 无权限」题目返回的状态（实测对匿名用户稳定
 * 复现），不能当瞬时失败无限重试——否则会永远卡在少数不可见题号上。
 * 其它 5xx / 网络错误才重试，仍失败抛错（调用方可重建会话）。
 */
export async function fetchLuoguContentOnly(session, path, { retries = 2 } = {}) {
  const url = `${path}${path.includes('?') ? '&' : '?'}_contentOnly=1`;
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await session.page.evaluate(async (u) => {
        const r = await fetch(u, { headers: { 'x-luogu-type': 'content-only' } });
        return { status: r.status, text: await r.text() };
      }, url);
      if (res.status === 404 || res.status === 401 || res.status === 403) return { status: res.status, html: res.text };
      if (classifyLuoguStatus(res.status) !== 'ok') throw new Error(`HTTP ${res.status}`);
      if (!res.text.includes('lentille-context')) throw new Error('lentille-context missing (challenge / blocked?)');
      return { status: res.status, html: res.text };
    } catch (e) {
      lastErr = e;
      if (attempt < retries) await sleep(1200 * (attempt + 1) + Math.random() * 800);
    }
  }
  throw lastErr;
}

/** 抓取并解析单个题目的 lentille-context；不存在 / 不可见 / 空返回 { found:false }。 */
export async function fetchLuoguProblemContext(session, pid) {
  const { status, html } = await fetchLuoguContentOnly(session, `/problem/${encodeURIComponent(String(pid))}`);
  if (status !== 200) return { found: false };
  const ctx = parseLentilleContext(html);
  if (!ctx?.data?.problem) return { found: false };
  return { found: true, ctx };
}

/** 抓取比赛详情 lentille-context（含 contestProblems）。 */
export async function fetchLuoguContestContext(session, contestId) {
  const { status, html } = await fetchLuoguContentOnly(session, `/contest/${encodeURIComponent(String(contestId))}`);
  if (status !== 200) return { found: false };
  const ctx = parseLentilleContext(html);
  if (!ctx?.data?.contest) return { found: false };
  return { found: true, ctx };
}

/** 抓取比赛列表某一页（page 从 1 开始），返回摘要数组。 */
export async function fetchLuoguContestListPage(session, pageNumber = 1) {
  const { status, html } = await fetchLuoguContentOnly(session, `/contest/list?page=${Math.max(1, Number(pageNumber) || 1)}`);
  if (status === 404) return [];
  const ctx = parseLentilleContext(html);
  return parseLuoguContestList(ctx);
}

/** 抓取算法标签表（用于把题目 tags 的数字 id 映射为名称）。 */
export async function fetchLuoguTags(session) {
  const text = await session.page.evaluate(async () => {
    try {
      const r = await fetch('/_lfe/tags');
      return r.ok ? await r.text() : '';
    } catch {
      return '';
    }
  });
  return buildLuoguTagMap(text);
}
