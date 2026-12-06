import { httpGet } from './http.mjs';
import { loadHtml, nodesToMd, preText } from './html2md.mjs';

/**
 * 牛客竞赛（ac.nowcoder.com）抓取。
 *
 * 接口（2026-10 实测）：
 *  - 比赛列表：/acm/contest/vip-index?topCategoryFilter=13&page=N&pageSize=20
 *    （服务端渲染 HTML，每张卡片 data-json 内嵌比赛元数据；topCategoryFilter=13
 *    即「牛客竞赛」官方专辑：周赛 / 练习赛 / 小白月赛 / 挑战赛 / 集训派对等）
 *  - 题目清单：/acm/contest/problem-list?token=&id={cid}（JSON，无需登录）
 *  - 题面：/acm/contest/{cid}/{index}（服务端渲染 HTML；公式为
 *    nowcoder.com/equation?tex= 服务端 SVG 图，alt 属性即原始 TeX，
 *    由 html2md 还原为 $…$ 行内公式）
 *
 * 牛客题面为中文，抓取时 statementZhMd 直接取原文（translateModel='官方原文'），
 * AI 翻译管线自动跳过。
 */

const NC = 'https://ac.nowcoder.com';
/** 统一 UA（浏览器层 nowcoder-browser.mjs 复用同一个值，避免两处漂移）。 */
export const NC_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/** 官方专辑 id（vip-index 的 topCategoryFilter），当前为 13（牛客竞赛）。 */
export const NC_OFFICIAL_CATEGORY = 13;

/** 标题是否中文：牛客不少题标题是英文（如小白月赛），英文标题交给翻译/MT。 */
export const isZhTitle = (t) => /[\u4e00-\u9fff]/.test(String(t || ''));

/**
 * 牛客官方赛事名模式。匿名前端没有历史列表接口（vip-index 纯 SSR 只出最新
 * 一页且忽略 page 参数），历史比赛只能按 contest id 倒序探测：problem-list
 * 返回 code=0 即有效比赛，再取页面标题按这些模式判定官方赛事。
 */
export const NC_SERIES_RE =
  /牛客\s*(?:\d{4}\s*年?)?\s*(周赛|练习赛|小白月赛|月赛|挑战赛|集训派对|集训营|多校|百校|原创赛|娱乐赛|女生赛|binary|寒假|暑假|暑期)/i;

export function isOfficialNowcoderTitle(title) {
  return NC_SERIES_RE.test(String(title));
}

/** 比赛页 <title>（"牛客练习赛158_ACM/NOI/..._牛客竞赛OJ"）→ 比赛名。 */
export function contestNameFromPageTitle(html) {
  const m = /<title>([^<]+)<\/title>/.exec(html);
  if (!m) return null;
  return m[1].split('_')[0].trim();
}

/** HTML 实体反转义（最多两轮，容纳多层编码）。 */
export function decodeHtmlEntities(raw) {
  let text = String(raw ?? '');
  for (let round = 0; round < 2; round++) {
    const next = text
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&');
    if (next === text) break;
    text = next;
  }
  return text;
}

/** 属性里的多层实体编码 JSON（cheerio 已解一层，这里再解 &quot; 等）。 */
function parseDataJsonAttr(raw) {
  if (!raw) return null;
  try {
    return JSON.parse(decodeHtmlEntities(raw));
  } catch {
    return null;
  }
}

/**
 * 宽松解析接口响应。正常情况就是纯 JSON；但浏览器 goto 回退时拿到的是 Chrome
 * 内置 JSON 查看器页面（`<html><head><meta name="color-scheme"…><body><pre>{…}</pre>`），
 * 纯 `JSON.parse` 必然失败，会被误记成「problem-list failed」（2026-12-06 事故）。
 * 这里把 `<pre>` 内容取出来、反转义后再解析一遍。解析不出来返回 null。
 */
export function parseJsonLoose(text) {
  const raw = String(text ?? '').replace(/^\uFEFF/, '').trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    /* 继续尝试从 HTML 包装里取 */
  }
  const pre = /<pre[^>]*>([\s\S]*?)<\/pre>/i.exec(raw);
  if (!pre) return null;
  try {
    return JSON.parse(decodeHtmlEntities(pre[1]));
  } catch {
    return null;
  }
}

/** 中国标准时间（无夏令时）：'2026-12-06 19:00' → ISO（+08:00）。 */
export function parseShanghaiDateTime(text) {
  const m = /(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(String(text || ''));
  if (!m) return null;
  const pad = (v) => String(v).padStart(2, '0');
  const iso = `${m[1]}-${pad(m[2])}-${pad(m[3])}T${pad(m[4])}:${m[5]}:${m[6] ?? '00'}+08:00`;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** '2小时' / '2小时30分钟' / '5天' → 秒。 */
export function parseDurationZh(text) {
  const s = String(text || '');
  let sec = 0;
  const d = /(\d+(?:\.\d+)?)\s*天/.exec(s);
  const h = /(\d+(?:\.\d+)?)\s*(?:小时|时)/.exec(s);
  const mi = /(\d+(?:\.\d+)?)\s*分/.exec(s);
  if (d) sec += parseFloat(d[1]) * 86400;
  if (h) sec += parseFloat(h[1]) * 3600;
  if (mi) sec += parseFloat(mi[1]) * 60;
  return sec > 0 ? Math.round(sec) : null;
}

/** 合理的开始时间：2010 年之后且不早于「未来 90 天」（防页面上的演示/脏数据）。 */
function plausibleStart(ms) {
  const min = Date.UTC(2010, 0, 1);
  return Number.isFinite(ms) && ms > min && ms < Date.now() + 90 * 86400000;
}

/** 合理的时长：1 分钟 ~ 30 天（内测比赛页把 endTime 写成 2031 年，必须挡掉）。 */
function plausibleDuration(sec) {
  return Number.isFinite(sec) && sec >= 60 && sec <= 30 * 86400;
}

function toContestTimes(startMs, endMs) {
  const startTime = plausibleStart(Number(startMs)) ? new Date(Number(startMs)).toISOString() : null;
  let durationSeconds = null;
  if (startTime && plausibleStart(Number(endMs))) {
    const sec = Math.round((Number(endMs) - Number(startMs)) / 1000);
    if (plausibleDuration(sec)) durationSeconds = sec;
  }
  return { startTime, durationSeconds };
}

/** 从 HTML 里截取 `marker = {…}` 的平衡 JSON（字符串内的括号不计数）。 */
function extractAssignedJson(html, marker) {
  const i = String(html).indexOf(marker);
  if (i < 0) return null;
  const start = html.indexOf('{', i + marker.length);
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let j = start; j < html.length; j++) {
    const ch = html[j];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(html.slice(start, j + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

/**
 * 已结束比赛列表页（SSR）→ 比赛数组。
 * 页面：/acm/contest/vip-end-index?...&page=N，每页 30 条，卡片
 * `<div data-id class="platform-item" data-json="{...}">`，data-json 内是
 * contestName/contestStartTime/contestEndTime/contestDuration（毫秒时间戳）。
 * 这是匿名可用的**历史比赛列表接口**（服务端渲染，不需要登录）。
 */
export function parseNowcoderContestList(html) {
  const $ = loadHtml(html);
  const out = [];
  const seen = new Set();
  $('div.platform-item[data-id]').each((_, node) => {
    const el = $(node);
    const id = String(el.attr('data-id') || '').trim();
    if (!id || seen.has(id)) return;
    const meta = parseDataJsonAttr(el.attr('data-json')) || {};
    const title = String(meta.contestName || el.find('h4 a').first().text() || '').trim();
    if (!title) return;
    seen.add(id);
    const { startTime, durationSeconds } = toContestTimes(meta.contestStartTime, meta.contestEndTime);
    out.push({ id, platform: 'nowcoder', title, startTime, durationSeconds, url: nowcoderContestUrl(id) });
  });
  return out;
}

/** 列表分页：末页号 + 当前页号（取不到时返回 null）。 */
export function parseNowcoderListPagination(html) {
  const total = /<ul[^>]*data-total="(\d+)"/.exec(String(html));
  const current = /<li class="active js-(\d+)-pager">/.exec(String(html));
  if (!total) return null;
  return { lastPage: Number(total[1]), page: current ? Number(current[1]) : 1 };
}

/**
 * 单个比赛页 → 元数据。优先用内联 `window.pageInfo`（startTime/endTime 为毫秒），
 * 缺失时退回页面上的「比赛时间：2026-12-06 19:00 至 …」（按 Asia/Shanghai 换算）。
 * 找不到标题（或标题是 404/验证页）直接返回 null（调用方视为异常页面）。
 */
export function parseNowcoderContestPage(html, contestId) {
  const text = String(html || '');
  const pageInfo = extractAssignedJson(text, 'window.pageInfo');
  const title =
    String(pageInfo?.competitionName_var || '').trim() || contestNameFromPageTitle(text) || null;
  if (!title || title.length < 2) return null;
  // 404 / 风控页的 <title> 不是比赛名，别当比赛写入
  if (/页面不存在|不存在|安全验证|验证码|访问受限|出错|错误|forbidden|not found/i.test(title)) return null;

  let startTime = null;
  let durationSeconds = null;
  if (pageInfo) ({ startTime, durationSeconds } = toContestTimes(pageInfo.startTime, pageInfo.endTime));
  if (!startTime) {
    const m = /比赛时间[：:]\s*([\d-]{8,10}[ T][\d:]{4,8})[\s\S]{0,40}?至\s*([\d-]{8,10}[ T][\d:]{4,8})(?:\s*[（(]时长[：:]?\s*([^）)]*)[）)])?/.exec(
      text,
    );
    if (m) {
      startTime = parseShanghaiDateTime(m[1]);
      const end = parseShanghaiDateTime(m[2]);
      if (startTime && end) {
        const sec = Math.round((Date.parse(end) - Date.parse(startTime)) / 1000);
        if (plausibleDuration(sec)) durationSeconds = sec;
      }
      if (!durationSeconds && m[3]) durationSeconds = parseDurationZh(m[3]);
    }
  }

  const id = String(contestId ?? pageInfo?.contestId ?? '').trim();
  const indexes = new Set();
  const linkRe = new RegExp(`/acm/contest/${id}/([A-Za-z][A-Za-z0-9]*)`, 'g');
  for (const m of text.matchAll(linkRe)) indexes.add(m[1]);
  return {
    id,
    platform: 'nowcoder',
    title,
    startTime,
    durationSeconds,
    url: nowcoderContestUrl(id),
    problemIndexes: [...indexes],
  };
}

/**
 * 从 fromId 起倒序探测至多 maxProbe 个 contest id，返回发现的官方比赛。
 * 每个候选用 problem-list（小 JSON）探测，命中才抓比赛页取名字。
 */
export async function scanNowcoderContestsById({ fromId, maxProbe = 240, onProgress } = {}) {
  const found = [];
  let probed = 0;
  let id = fromId;
  for (; probed < maxProbe && id > 1000; id--, probed++) {
    let ok = false;
    try {
      const data = await httpGet(`${NC}/acm/contest/problem-list?token=&id=${id}`, {
        json: true,
        timeout: 15000,
        retries: 1,
      });
      ok = data.code === 0 && Array.isArray(data.data?.data) && data.data.data.length > 0;
    } catch (e) {
      // 网络异常 ≠ 「不是比赛」（审查 管线-15）：游标已越过该 id,静默跳过
      // 会让它永不重试。瞬时网络错误直接中止整轮扫描 —— 下轮从头再扫
      // （调用方以游标续扫,中止时游标未推进,该 id 下轮自然重试）。
      const msg = String(e?.message || e);
      if (!/HTTP 4\d\d/.test(msg)) throw e;
      ok = false; // 4xx = 确实不存在/无权限
    }
    if (ok) {
      try {
        const html = await httpGet(`${NC}/acm/contest/${id}`, { timeout: 20000, retries: 1 });
        const name = contestNameFromPageTitle(html);
        if (name && isOfficialNowcoderTitle(name)) {
          found.push({
            id: String(id),
            platform: 'nowcoder',
            title: name,
            startTime: null, // 无接口提供时间；站点按 id 排序展示
            durationSeconds: null,
            url: nowcoderContestUrl(id),
          });
        }
      } catch {}
    }
    if (onProgress && probed % 20 === 0) onProgress(probed, maxProbe, found.length);
    await new Promise((r) => setTimeout(r, 280));
  }
  return { contests: found, scanned: probed, nextId: id + 1 };
}

export function nowcoderContestUrl(contestId) {
  return `${NC}/acm/contest/${contestId}`;
}

export function nowcoderProblemUrl(contestId, index) {
  return `${NC}/acm/contest/${contestId}/${index}`;
}

/**
 * 抓取官方比赛列表（已结束，新→旧）。
 * @param {number} pages 最多翻的页数（每页 20 条）
 */
export async function fetchNowcoderContests(pages = 5) {
  const out = [];
  const seen = new Set();
  for (let page = 1; page <= pages; page++) {
    const html = await httpGet(
      `${NC}/acm/contest/vip-index?topCategoryFilter=${NC_OFFICIAL_CATEGORY}&page=${page}&pageSize=20`,
      { timeout: 25000, retries: 2 },
    );
    const $ = loadHtml(html);
    const items = $('div.platform-item[data-id]').toArray();
    if (!items.length) break;
    const now = Date.now();
    for (const node of items) {
      const el = $(node);
      let meta;
      try {
        // data-json 为 HTML 属性里的多层实体编码 JSON（审查 管线-15:旧实现只
        // 反转义 &quot;,含 &amp;/&lt; 等的赛名会解析失败被静默 continue）
        meta = JSON.parse(
          el
            .attr('data-json')
            .replace(/&quot;/g, '"')
            .replace(/&#39;/g, "'")
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&amp;/g, '&'),
        );
      } catch {
        continue;
      }
      const id = el.attr('data-id');
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const startTime = Number(meta.contestStartTime) || 0;
      const endTime = Number(meta.contestEndTime) || 0;
      if (!endTime || endTime > now) continue; // 只要已结束
      out.push({
        id,
        platform: 'nowcoder',
        title: String(meta.contestName || `contest-${id}`).trim(),
        startTime: new Date(startTime).toISOString(),
        durationSeconds: Math.round((endTime - startTime) / 1000) || null,
        url: nowcoderContestUrl(id),
      });
    }
    await new Promise((r) => setTimeout(r, 800));
  }
  out.sort((a, b) => new Date(b.startTime) - new Date(a.startTime));
  return out;
}

/** problem-list JSON → 题目清单（纯解析，网络请求由调用方负责）。 */
export function parseNowcoderProblemList(data) {
  if (!data || data.code !== 0 || !data.data?.data) throw new Error(data?.msg || 'problem-list failed');
  return data.data.data
    .map((p) => ({
      index: String(p.index ?? '').trim(),
      problemId: p.problemId ?? null,
      title: String(p.title ?? '').trim(),
    }))
    .filter((p) => /^[A-Za-z]/.test(p.index))
    .sort((a, b) => a.index.localeCompare(b.index, undefined, { numeric: true }));
}

/** 题目清单（problemId / index / title）。 */
export async function fetchNowcoderProblemList(contestId) {
  const data = await httpGet(`${NC}/acm/contest/problem-list?token=&id=${contestId}`, {
    json: true,
    timeout: 25000,
  });
  return parseNowcoderProblemList(data);
}

/** 时限/空间：'时间限制：C/C++/Rust/Pascal 1秒，其他语言2秒' / '空间限制：C/C++/Rust/Pascal 256 M' */
function parseLimits(text) {
  let timeLimitMs = null;
  let memoryLimitMb = null;
  const tm = text.match(/时间限制[：:][^\d]*(\d+(?:\.\d+)?)\s*秒/);
  if (tm) timeLimitMs = Math.round(parseFloat(tm[1]) * 1000);
  const mm = text.match(/空间限制[：:][^\d]*(\d+)\s*M/i);
  if (mm) memoryLimitMb = parseInt(mm[1], 10);
  return { timeLimitMs, memoryLimitMb };
}

const SECTION_ZH = {
  '题目描述': '## 题目描述',
  '输入描述': '## 输入格式',
  '输出描述': '## 输出格式',
  '备注': '## 说明',
};

function headingMd(raw) {
  const t = String(raw).replace(/[::\s]+$/g, '').trim();
  return SECTION_ZH[t] ?? `## ${t}`;
}

/**
 * 中英文粗判：剥掉公式/代码/链接/图片后按 CJK 字符占比。
 * 官方中文题 >0.9，ICPC 系英文题 <0.02，实测无灰区，阈值 0.2。
 */
function detectLanguage(md) {
  const t = String(md)
    // 解析器自己加的章节标题（## 题目描述 / ## 输入格式 …）是中文，短英文题会被
    // 它们抬到中文比例阈值以上（2017–2018 ICPC 系列曾整批误判），先整行剥掉。
    // 反过来不能剥 ``` 代码块：牛客很多题面整段都包在 <pre> 里（不是代码），
    // 剥掉会把中文题判成英文。
    .replace(/^##[^\n]*$/gm, ' ')
    .replace(/\$[^$\n]+?\$/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]\([^)]*\)/g, ' ');
  const cjk = (t.match(/[\u4e00-\u9fff]/g) || []).length;
  const latin = (t.match(/[A-Za-z]/g) || []).length;
  return cjk / Math.max(1, cjk + latin) >= 0.2 ? 'zh' : 'en';
}

/**
 * 2026-12 起牛客题面把公式**服务端渲染成 KaTeX**（`<span class="katex">` 内含
 * `.katex-mathml`（MathML）+ `.katex-html`（字形树）两份渲染产物，原始 TeX 只在
 * `<annotation encoding="application/x-tex">` 里）。直接按文本抽取会得到字形重复
 * （`000 代表…`）。这里把每个 KaTeX 块还原成与旧版页面一致的
 * `<img src="equation?tex=…" alt="TeX">`，复用 html2md 既有的公式还原逻辑。
 * 旧版页面（服务端直接输出 equation 图片）没有 `.katex` 节点，函数是幂等的空操作。
 */
function cleanNowcoderTex(raw) {
  // 牛客的 TeX 常以控制空格 / 换行符结尾（`n\ `、`n\\`）：直接 trim 会留下裸反斜杠，
  // 落盘成 `$n\$`（反斜杠转义掉收尾的 $，公式就废了）。
  return (
    String(raw || '')
      .replace(/\s+$/, '')
      .replace(/\\+$/, '')
      .trim()
      // 站点偶尔在**数学模式里**再写一对 `$…$`（多校 / 迁移题：
      // `\textbf{currently no Lord …, which means no one $a_i$ will appear …}`）。
      // TeX 里数学模式的 `$` 本身就是非法字符，保留下来只会把外层 `$…$` 提前截断，
      // 渲染出裸 `$` 与 `a_i` 原文（nc12548pc 实测）。剁掉它，内容仍留在公式里，
      // 只是恢复成「数学模式里的 a_i」。`\$` 是合法的字面美元符，保留。
      .replace(/(^|[^\\])\$/g, '$1')
  );
}

/**
 * 只有空白/缩进的「公式」：牛客用它当排版缩进（`$~~~~~~$`、`$\hspace{23pt}$`）。
 * 保留下来没有信息量，而且相邻公式会拼成 `$~~~~$$x$`，渲染层配对失败后
 * 把 TeX 漏成可见源码。整块丢掉。
 */
function isSpacerTex(tex) {
  if (!tex) return true;
  return /^(?:[~\s]|\\[,;:!> ]|\\quad|\\qquad|\\hspace\*?\{[^}]*\})+$/.test(tex);
}

function normalizeNowcoderKatex($) {
  $('span.katex, span.katex-display').each((_, node) => {
    const el = $(node);
    if (el.find('span.katex').length) return; // 外层容器交给内层处理
    const tex = cleanNowcoderTex(el.find('annotation[encoding="application/x-tex"]').first().text());
    if (!tex || isSpacerTex(tex)) {
      el.remove();
      return;
    }
    const img = $('<img>')
      .attr('src', `https://www.nowcoder.com/equation?tex=${encodeURIComponent(tex)}`)
      .attr('alt', tex);
    el.replaceWith(img);
  });
}

/**
 * 公式图片 alt 的两种坑：
 *  - 降级渲染时 alt 一律是占位符 `latex`，真实 TeX 只在 `equation?tex=` 的 URL 参数里；
 *  - 正常渲染时 alt 就是 TeX，但可能以控制空格结尾（`n\ `、`\bullet\`）。
 * 两种都收敛到 cleanNowcoderTex 之后的干净 TeX，否则会落成 `$n\$` / `$latex$`。
 */
function normalizeNowcoderEquationAlt($) {
  $('img[src*="equation?tex="]').each((_, node) => {
    const el = $(node);
    const rawAlt = String(el.attr('alt') || '');
    let tex = rawAlt.trim().toLowerCase() === 'latex' ? '' : rawAlt;
    if (!tex.trim()) {
      const m = /[?&]tex=([^&]*)/.exec(String(el.attr('src') || ''));
      if (!m) return;
      try {
        tex = decodeURIComponent(m[1]);
      } catch {
        tex = '';
      }
    }
    const clean = cleanNowcoderTex(tex);
    if (isSpacerTex(clean)) {
      el.remove();
      return;
    }
    if (clean && clean !== rawAlt) el.attr('alt', clean);
  });
}

/**
 * 付费比赛（如「牛客暑期多校训练营」）的题目页不返回题面，只给
 * 「该题目为付费比赛题目，请购买后查看」。这类题不能也不应绕过，直接跳过。
 */
export function isPaidNowcoderStatement(html) {
  const t = String(html || '');
  // 有题面容器就说明是正常题面页（正文里偶尔会提到「付费比赛」），不是付费墙
  if (t.includes('question-module')) return false;
  return /付费比赛|购买后查看/.test(t);
}

/**
 * 长时间批量抓取的熔断判定（纯函数，便于单测）。
 * 连续失败 5 场 → 浏览器上下文大概率已坏，重建；连续 20 场 → 停止本轮。
 */
export function nextBreakerAction(consecutiveFailures, { rebuildAfter = 5, stopAfter = 20 } = {}) {
  const n = Number(consecutiveFailures) || 0;
  if (n >= stopAfter) return 'stop';
  if (n >= rebuildAfter) return 'rebuild';
  return 'continue';
}

/**
 * 「报名后才能查看题目」：比赛要求先报名（登录+报名）才开放题面，匿名访问只能拿到
 * 提示页（页面标题就是这几个字）。这类题不绕过，整场记账跳过，避免每轮重试。
 */
export function isSignupRequiredStatement(html) {
  const t = String(html || '');
  if (t.includes('question-module')) return false;
  // 「报名后才能查看题目」/「加密比赛，需输入邀请码报名才可提交」都是匿名不可见的提示页
  return /报名后才能查看题目|报名后查看题目|报名后可查看|邀请码|加密比赛/.test(t);
}

/**
 * 题面 HTML → 结构化题面（纯解析，网络请求由调用方负责）。
 * 结构：question-intr（时限）+ 顶级 h2 小节（题目描述 / 输入描述: / 输出描述: /
 * 示例N（内嵌 h3 输入/输出/说明）/ 备注:）。
 */
export function parseNowcoderStatementHtml(html, url) {
  const $ = loadHtml(html);
  normalizeNowcoderKatex($);
  normalizeNowcoderEquationAlt($);
  // 两个公式紧挨着时，markdown 里会拼成 `$a$$b$`，中间的 `$$` 会被当成块公式定界符，
  // 结果 TeX 漏成可见源码（牛客列表常用「缩进公式 + 内容公式」两连）。
  // 注意两点：① cheerio 的 .next() 跳过文本节点，必须看原始 nextSibling；
  // ② 两个公式之间常夹着空 `<span>`/`&nbsp;` 包装层，要穿透这些空壳再看。
  const isEqImg = (n) =>
    n && n.type === 'tag' && n.name === 'img' && /equation\?tex=/.test(n.attribs?.src || '');
  $('img[src*="equation?tex="]').each((_, node) => {
    let sib = node.nextSibling;
    while (sib) {
      if (sib.type === 'text') {
        const data = String(sib.data || '');
        // 紧跟的文本本身以 `$` 开头（站点把一段 TeX 原样写成文本）→ 也要隔开，
        // 否则 $a_i$ 与 $1\le n$ 拼成 `$a_i$$1\le n$`。
        if (data.startsWith('$')) {
          $(node).after(' ');
        }
        break;
      } else if (isEqImg(sib)) {
        $(node).after(' ');
        break;
      } else if (sib.type === 'tag') {
        const text = $(sib).text();
        if (text.replace(/[\s\u00a0]/g, '').length) break;
      }
      sib = sib.nextSibling;
    }
  });
  const opts = { base: url };

  const container = $('div.question-module').first();
  if (!container.length) throw new Error('statement container not found');

  const limits = parseLimits(container.find('.subject-item-wrap').first().text() || '');
  container.find('.question-intr').first().remove();
  // 去掉题面操作按钮等噪声
  container.find('.js-full-question, .js-small-question, .icon-fullscreen').remove();

  const sections = [];

  const walk = (title, nodes) => {
    const holder = $('<div>').append(nodes);
    const md = nodesToMd($, holder.children().toArray(), opts);
    if (md) sections.push(`${headingMd(title)}\n\n${md}`);
  };

  // 结构：.terminal-topic > h2.subject-item-title「题目描述」 + .subject-describe
  // （描述文本与后续 h2 小节平级嵌在其内：输入描述 / 输出描述 / 备注）。
  // 样例为独立的 .question-oi 区块（hd=示例N，bd 内 输入/输出/说明 三个 mod，
  // 干净样例文本存于 textarea[data-clipboard-text-id]），先摘出再走小节流。
  const samples = [];
  container.find('.question-oi').each((_, oi) => {
    const el = $(oi);
    const sample = { input: '', output: '' };
    el.find('.question-oi-mod').each((_, mod) => {
      const name = $(mod).children('h2').first().text().replace(/[:：\s]+$/g, '').trim();
      const ta = $(mod).find('textarea[data-clipboard-text-id]').first();
      const text = (ta.length ? ta.text() : preText($(mod).find('pre').first()))
        .replace(/\r/g, '')
        .replace(/\n+$/, '\n');
      if (/^输入/.test(name)) sample.input = text;
      else if (/^输出/.test(name)) sample.output = text;
      else {
        $(mod).find('a, button').remove();
        const rest = nodesToMd($, $(mod).find('.question-oi-cont').children().toArray(), opts);
        if (rest) {
          const note = rest.replace(/\$\\hspace\{\d+pt\}\$/g, '').replace(/\n{3,}/g, '\n\n').trim();
          sample.note = (sample.note ? sample.note + '\n\n' : '') + note;
        }
      }
    });
    samples.push(sample);
    el.remove();
  });

  const describe = container.find('.subject-describe').first();
  const nodes = describe.length ? describe.children().toArray() : container.find('.terminal-topic').children().toArray();
  let curTitle = container.find('h2.subject-item-title').first().text().trim() || '题目描述';
  let curNodes = [];
  for (const node of nodes) {
    if (node.tagName === 'h2') {
      if (curNodes.length || curTitle) walk(curTitle, curNodes);
      curTitle = $(node).text().trim();
      curNodes = [];
    } else {
      curNodes.push(node);
    }
  }
  if (curNodes.length || curTitle) walk(curTitle, curNodes);

  // 牛客用 $\hspace{15pt}$ 作段落缩进，展示无意义，剥离
  let statementMd = sections
    .join('\n\n')
    // 站点的「备注/说明」偶尔用 Codeforces 风格的 `$$$x$$$` 写内联公式（原样文本，
    // 没走 KaTeX）。先归一成 `$x$`，否则后面的相邻公式修复会把 `$$$` 拆坏成 `$ $ $`。
    .replace(/\$\$\$([^$\n]+?)\$\$\$/g, (_, tex) => `$${tex}$`)
    .replace(/\$\\hspace\{\d+pt\}\$/g, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  // 站点的 `<div>` 分段会让两个内联公式首尾相接，落成 `$a_i$$1\le n$`；
  // 渲染层把 `$$` 当块公式定界符，TeX 就漏成可见源码。在 `$$\{`、`$$(` 之外
  // （即紧邻的第二个 `$` 后面不是 `{`/`(` 时同样处理）统一补一个空格。
  // 牛客题面里没有合法的 `$$…$$` 块公式（全库 2400+ 题面实测为 0），
  // 这个改写只影响拼接出来的相邻公式。
  for (let guard = 0; guard < 5 && /\$[^$\n]+?\$\$/.test(statementMd); guard++) {
    statementMd = statementMd.replace(/\$([^$\n]+?)\$\$/g, (_, body) => `$${body}$ $`);
  }
  if (!statementMd && samples.length === 0) throw new Error('empty statement');

  // 站点降级渲染（高并发时偶发）会把所有公式写成占位符 `$latex$`：
  // 这种页面不能当题面保存，抛错让调用方保留旧数据、下轮重试。
  const hasPlaceholder = /\$latex\$/.test(statementMd) || samples.some((s) => /\$latex\$/.test(s.note || ''));
  if (hasPlaceholder) throw new Error('formula-placeholder');

  // 牛客多为官方中文（译文=原文），但 ICPC 系赛事题面是英文 —— 英文题
  // statementZhMd 置空，交给翻译管线（CI）与站内 MT 兜底
  const language = detectLanguage(statementMd);

  return {
    statementMd,
    statementZhMd: language === 'zh' ? statementMd : null,
    samples,
    timeLimitMs: limits.timeLimitMs,
    memoryLimitMb: limits.memoryLimitMb,
    language,
  };
}

/**
 * 抓取单个题面（中文）。返回 { statementMd, samples, timeLimitMs, memoryLimitMb, language }。
 * 网络部分走 Node http（主抓取管线用）；浏览器批量抓取请直接用
 * `parseNowcoderStatementHtml(html, url)`。
 */
export async function fetchNowcoderStatement(contestId, index) {
  const url = nowcoderProblemUrl(contestId, index);
  const html = await httpGet(url, { timeout: 25000, retries: 2 });
  return parseNowcoderStatementHtml(html, url);
}

