/**
 * 「整场 PDF 附件型」gym 的题面拆页纯逻辑（无 FS / 网络 / DOM 副作用）。
 *
 * 背景：ICPC/CCPC 场次常把整本题册作为一个 PDF 附件挂在 /gym/<id>/attachments 上，
 * /gym/<id>/problem/X 会 302 到附件页，普通抓取拿不到题面。这里只负责两件事：
 *   1) 从附件列表里挑出「题面 PDF」（排除题解 / slide / 答案）；
 *   2) 在 `pdftotext -layout` 的逐页文本里，按题号标题定位「题号 → 起止页」。
 *
 * 版面差异（已用 8 份真实题册实测覆盖）：
 *   - `Problem A. Toxel 与独一无二的序列`（2025 郑州、东北四省赛、福州、辽宁）
 *   - `A . 乘积，欧拉函数，求和`（2024 重庆：字母与点之间有空格）
 *   - `A. Once In My Life`（2024 郑州、2024 东北、2023 河南）
 *   - 首页是「题目概况 / Problem List」目录页（一次列出全部题号），必须排除，
 *     否则每题都会被定位到第 1 页。
 *
 * 纯函数 + 固定输入 → 固定输出，拆页边界可复现（回归测试见 test/gym-pdf-split.test.mjs）。
 */

/** 目录页判定：一页里出现这么多个不同题号就当作题目清单页。 */
const TOC_MIN_INDICES = 3;
/** 题号标题只可能出现在页首（页眉/页码之后），正文中间的同形文本不算新题。 */
const HEAD_LINES = 12;
/** 标题行最长长度（PDF 提取的正文段落不会被当成标题）。 */
const MAX_HEADING_LEN = 120;

/** 带显式前缀的题号标题：`Problem A.` / `Task B —`。前缀本身是强信号。
 *
 *  题号允许「赛区前缀 + 题号」两个**紧邻**的大写字母（2023 ICPC Asia Taoyuan
 *  的题册写成 `Problem PA` / `Problem PB`，P = 赛区前缀、A–M 才是题号）。
 *  必须紧邻：`Problem K Asia Nakhon Pathom` 是「题号 K + 页眉赛区名」，
 *  K 与 Asia 之间有空格，不会被当成两字母题号。 */
const PREFIXED_HEADING = /^\s*(?:Problem|Task|問題|题目)\s+([A-Z]{1,2}[0-9]?)\s*(?:[.:：、．\-—]\s*|\s+)(\S.*)$/;
/** 前缀题号单独占一行、题名在下一行（NWERC 2022：`Problem A` ⏎ `Alternating Algorithm`）。 */
const PREFIXED_LONE = /^\s*(?:Problem|Task|問題|题目)\s+([A-Z]{1,2}[0-9]?)\s*[.、．：:—\-]?\s*$/;

/**
 * 把页首的题号 token 归一成真实题号。
 *
 * - 单字母（`A`）：原样返回；
 * - 双字母（`PA`）：若本场题号集合里就有 `PA`（极少数赛事真的用双字母题号），
 *   按原样；否则剥掉赛区前缀取第二个字母（`PA` → `A`）；
 * - 剥完仍不在本场题号集合里 → `null`（这不是本场的标题，别当边界）。
 *
 * @param {string} token 页首匹配到的题号 token
 * @param {Set<string>|null} wanted 本场题号集合（null = 不限）
 * @returns {string|null}
 */
function resolveIndex(token, wanted) {
  const raw = String(token ?? '').trim().toUpperCase();
  if (!raw) return null;
  if (wanted?.has(raw)) return raw;
  if (/^[A-Z]{2}$/.test(raw)) {
    const letter = raw[1];
    return !wanted || wanted.has(letter) ? letter : null;
  }
  return raw;
}
/**
 * 赛区前缀题号：`Problem PA`（P = 赛区/组别前缀，A = 题号），题名在下一行。
 * 台湾赛区题册常用（105544 的 `2023-taiwan.pdf`：31 页全是 `Problem PA`…`Problem PM`）。
 * 两个字母连写不是合法题号，所以「两字母 token」= 前缀 + 单字母题号。
 * 只在第二段确实属于本场题号集合时才认，避免把正文里的 `Problem PI` 之类当标题。
 */
const PREFIXED_REGION_LONE = /^\s*(?:Problem|Task|問題|题目)\s+([A-Z])([A-Z][0-9]?)\s*[.、．：:—\-]?\s*$/;
/** 赛区前缀 + 同行题名：`Problem PA — Counterfeit Money`。 */
const PREFIXED_REGION_HEADING = /^\s*(?:Problem|Task|問題|题目)\s+([A-Z])([A-Z][0-9]?)\s*(?:[.:：、．\-—]\s*|\s+)(\S.*)$/;
/** 裸题号标题：`A.` / `A .` / `A、` / `A：` / `A – 题名`（CERC 用 en/em dash 分隔）。
 *  PDF 正文里同形文本很多，需要守卫。 */
const BARE_HEADING = /^\s*([A-Z][0-9]?)\s*[.、．：:–—]\s*(\S.*)$/;

/** 裸题号后面跟着英文虚词/动词的，是正文而不是题名（"A. Note that ..."）。 */
const BARE_NON_TITLE =
  /^(?:is|are|was|were|in|of|the|and|for|to|with|has|have|can|will|we|you|it|this|that|note|see|let|suppose)\b/i;

/** 题面页的结构标记：页内有这些才算「这一页是某道题的正文」。 */
const PROBLEM_PAGE_MARKER =
  /standard input|Input file|Output file|【题目描述】|题目描述|输入格式|输出格式|时间限制|空间限制|Time limit|Memory limit|样例|Examples?/i;

/** 题册收尾页（"题面内容到此结束 / 祝大家取得好成绩"）：没有题面结构标记，只有一句话。 */
const CLOSING_PAGE =
  /题面(内容)?到此结束|祝(大家|各位)|Good luck|Happy Coding|The End|—\s*完\s*—/i;

/** 出题人名单页（102091 尾页 `Problem Setters ⏎ 姓名, 单位…`）：不可能含题面结构标记。 */
const CREDITS_PAGE = /^\s*(?:Problem\s+Setters|出题(?:人|组)|题目?(?:作者|来源)|Credits?)\b/im;

/**
 * 「整页只有页眉 + 页码」的印刷留白页（CERC 的偶数页常常如此：页眉加上
 * `Page 6 of 26`，没有正文）。删页前必须确认：确实有页码行，且去掉页码行后
 * 只剩一行（页眉）——避免把整页插图的页面当成留白删掉（插图页通常还有图注文字）。
 */
const PAGE_NUMBER_LINE = /^(?:Page\s+\d+\s+of\s+\d+|\d+\s*\/\s*\d+|\d+)$/i;
function isPageNumberOnly(text) {
  const lines = String(text ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
  if (!lines.some((l) => PAGE_NUMBER_LINE.test(l))) return false;
  return lines.filter((l) => !PAGE_NUMBER_LINE.test(l)).length <= 1;
}

/**
 * 页眉里的赛区名被排到题号右边（102091 的
 *   `Problem K        Asia Nakhon Pathom` ⏎ `Regional Contest` ⏎ 真题名）。
 * 这类行不是题名，遇到就往下找第一行不像赛区名的短行。
 */
const REGION_HEADER = /(?:^|\s)(?:ICPC|ACM|Regional Contest|Asia|Contest\b)/i;

/** 去掉 PDF 里中文标题常见的「字 间 空 格」（只在两个中文/全角字符之间折叠），
 *  并剥离赛区拼在题名后面的队伍归属（`题名 | 2025sch#3_厦门大学_队名`）。
 *  导出给存量数据清理脚本复用（口径只此一份）。 */
export function normalizeTitle(s) {
  return String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    // 部分赛区把「队伍/学校」直接拼在题名后面：`题名 | 2025sch#3_厦门大学_队名`
    .replace(/\s*\|\s*\d{4}[a-z]*#\d+_.*$/i, '')
    .trim()
    .replace(/([\u3000-\u303f\u4e00-\u9fff\uff00-\uffef])\s+(?=[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef])/g, '$1')
    // 中文标点前的空格（英文题名 + 中文副标题时 pdftotext 会留空格）
    .replace(/\s+(?=[，。、：；？！）】」』])/g, '')
    .trim();
}

/** 裸题号标题的题名要短、且不像样例/列表项。
 *  `strictWordGuard=false` 用于「有 Problem 前缀」的强信号场景：此时英文虚词开头
 *  的真题名（102091 K「The Stream of Corning 2」）不该被当成正文拒掉。 */
function looksLikeBareTitle(title, { strictWordGuard = true } = {}) {
  if (!title) return false;
  // 英文虚词开头多半是正文（"A. Note that ..."），但中英混排的题名很常见
  // （106565C「Of course，宁宁」），含中文时不做这条拦截。
  if (strictWordGuard && !/[\u3400-\u9fff]/.test(title) && BARE_NON_TITLE.test(title)) return false;
  if (title.length > 60) return false;
  if (/^[\d\s.,;:()[\]{}]/.test(title)) return false;
  return true;
}

/**
 * 解析单页里所有「页首题号标题」。
 * @returns {Array<{index:string,title:string,lineNo:number,strong:boolean}>}
 */
export function pageHeadings(pageText, { indices = null } = {}) {
  const text = String(pageText ?? '');
  const hasMarker = PROBLEM_PAGE_MARKER.test(text);
  const wanted = indices ? new Set(indices.map((i) => String(i).toUpperCase())) : null;
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const out = [];
  let prevLine = '';
  for (let i = 0; i < lines.length && i < HEAD_LINES; i++) {
    const line = lines[i];
    const nonEmpty = i + 1;
    if (line.length > MAX_HEADING_LEN) {
      prevLine = line;
      continue;
    }
    // 赛区前缀题号：`Problem PA`（P = 赛区前缀，A = 题号）。台湾赛区题册常用。
    // 先于普通 `Problem A` 判定：两字母连写本来就不会被 PREFIXED_* 命中，
    // 这里显式识别，并且只在第二段属于本场题号集合时才认。
    const regionHeading = PREFIXED_REGION_HEADING.exec(line) || PREFIXED_REGION_LONE.exec(line);
    if (regionHeading) {
      const full = `${regionHeading[1]}${regionHeading[2]}`.toUpperCase();
      const letter = regionHeading[2].toUpperCase();
      // 题号集合里若同时有 "AB" 这种双字母题号，优先按完整 token；否则剥掉赛区前缀。
      const index = wanted && wanted.has(full) ? full : letter;
      if (!wanted || wanted.has(index)) {
        const sameLine = regionHeading[3] ? normalizeTitle(regionHeading[3]) : '';
        let title = sameLine;
        if (!title) {
          const nextLine = lines[i + 1] ?? '';
          const cand = normalizeTitle(nextLine);
          if (cand && looksLikeBareTitle(cand, { strictWordGuard: false }) && !PROBLEM_PAGE_MARKER.test(nextLine)) {
            title = cand;
          }
        }
        out.push({ index, title, lineNo: nonEmpty, strong: true });
        prevLine = line;
        continue;
      }
    }
    const prefixed = PREFIXED_HEADING.exec(line);
    if (prefixed) {
      let title = normalizeTitle(prefixed[2]);
      // 页眉赛区名被排到题号右边时（`Problem K   Asia Nakhon Pathom` ⏎ `Regional Contest`
      // ⏎ 真题名），跳过 1-3 行赛区名续行，取第一行真正的短题名。
      if (REGION_HEADER.test(title)) {
        for (let j = i + 1; j < Math.min(lines.length, i + 4); j++) {
          const cand = normalizeTitle(lines[j]);
          if (!cand) continue;
          if (REGION_HEADER.test(cand)) continue;
          if (cand.length <= MAX_HEADING_LEN && looksLikeBareTitle(cand, { strictWordGuard: false }) && !PROBLEM_PAGE_MARKER.test(cand)) {
            title = cand;
          }
          break;
        }
      }
      if (title) out.push({ index: prefixed[1].toUpperCase(), title, lineNo: nonEmpty, strong: true });
      prevLine = line;
      continue;
    }
    // 前缀题号单独一行、题名在下一行（NWERC 2022 的 `Problem A` ⏎ 题名）。
    // `Problem` 前缀本身够强，不要求整页有 Input/Output 结构标记。
    const lonePrefixed = PREFIXED_LONE.exec(line);
    if (lonePrefixed) {
      const nextLine = lines[i + 1] ?? '';
      const title = normalizeTitle(nextLine);
      if (title && looksLikeBareTitle(title, { strictWordGuard: false }) && !PROBLEM_PAGE_MARKER.test(nextLine)) {
        out.push({ index: lonePrefixed[1].toUpperCase(), title, lineNo: nonEmpty, strong: true });
      } else if (!title || PROBLEM_PAGE_MARKER.test(nextLine)) {
        // 103941：`Problem F.` 后面直接就是「输入文件：standard input」，题名只在
        // 目录页出现。`Problem X.` 前缀本身足够强，这里登记「有题号、题名待目录页补」。
        out.push({ index: lonePrefixed[1].toUpperCase(), title: '', lineNo: nonEmpty, strong: true });
      }
      prevLine = line;
      continue;
    }
    const bare = BARE_HEADING.exec(line);
    if (bare) {
      const title = normalizeTitle(bare[2]);
      // 裸题号没有 `Problem` 前缀那么强，要求整页确实是题面（有 Input/Output 等结构标记）
      if (looksLikeBareTitle(title) && hasMarker) {
        out.push({ index: bare[1].toUpperCase(), title, lineNo: nonEmpty, strong: false });
      }
      prevLine = line;
      continue;
    }
    // 第三种版式：题名在上一行、题号单独占一行（pdftotext 把版面错位成
    //   `限号出行 | 2025sch#9_…` 然后 `I.`）。只在页首 4 行、题号属于本次要抓的
    //   题号集合、且整页确实是题面时认——否则正文里的单个字母（A/I/P）会变成假标题。
    const lone = nonEmpty <= 4 && /^([A-Z][0-9]?)\s*[.、．：:]?$/.exec(line);
    if (lone && hasMarker && prevLine && (!wanted || wanted.has(lone[1]))) {
      if (!PREFIXED_HEADING.test(prevLine) && !PREFIXED_LONE.test(prevLine) && !BARE_HEADING.test(prevLine)) {
        const title = normalizeTitle(prevLine);
        if (looksLikeBareTitle(title) && !/[。！？；!?;]/.test(title)) {
          out.push({ index: lone[1].toUpperCase(), title, lineNo: nonEmpty, strong: false });
        }
      }
    }
    prevLine = line;
  }
  return out;
}

/**
 * 目录页的宽松扫描：一行里出现「题号 + 题名」即可（不要求结构标记）。
 * 只用来识别题目清单页，不参与题目起点判定。
 * `wanted` 给定时只认本场的题号——正文里的 `R: Raise – …` / `D: Depress – …` 这类
 * 条目也会被裸题号规则命中（104633 E 题所在页有 4 条这种），不设限就会把题面页
 * 误判成目录页、把整题从拆页结果里抹掉。
 */
function tocIndices(pageText, wanted = null) {
  const found = new Set();
  for (const rawLine of String(pageText ?? '').split('\n')) {
    const line = rawLine.trim();
    if (!line || line.length > MAX_HEADING_LEN) continue;
    // 赛区前缀版式（`Problem PA`）先试：两个紧邻字母里第二个才是题号。
    const region = PREFIXED_REGION_HEADING.exec(line) || PREFIXED_REGION_LONE.exec(line);
    if (region) {
      const full = `${region[1]}${region[2]}`.toUpperCase();
      const letter = region[2].toUpperCase();
      const index = wanted && wanted.has(full) ? full : letter;
      if (!wanted || wanted.has(index)) found.add(index);
      continue;
    }
    const m = PREFIXED_HEADING.exec(line) || BARE_HEADING.exec(line);
    if (!m) continue;
    const index = m[1].toUpperCase();
    if (wanted && !wanted.has(index)) continue;
    found.add(index);
  }
  return found;
}

/**
 * 目录表格里的「题号 + 题名」（103941 首页的「题目概况」表：
 *   `A    Mocha 上小班啦       1s   512 MB`）。
 * 这类表没有 `.`/`–` 分隔符，裸题号规则抓不到，题名只能从表里补。
 */
const TOC_TABLE_ROW = /^\s*([A-Z][0-9]?)\s{2,}(\S.*?)\s{2,}\d+(?:\.\d+)?\s*s(?:ec(?:onds?)?)?\b/i;

function tocTableTitles(pageText) {
  const out = {};
  for (const rawLine of String(pageText ?? '').split('\n')) {
    const m = TOC_TABLE_ROW.exec(rawLine.trimEnd());
    if (!m) continue;
    const index = m[1].toUpperCase();
    const title = normalizeTitle(m[2]);
    if (!title || title.length > MAX_HEADING_LEN) continue;
    if (!(index in out)) out[index] = title;
  }
  return out;
}

/**
 * 在整场 PDF 的逐页文本中定位每个题号的起止页（1-based，含边界）。
 *
 * @param {string[]} pagesText  `pdftotext -layout` 按 `\f` 切出的逐页文本
 * @param {{indices?: string[], titles?: Record<string,string>, maxPages?: number}} opts
 * @returns {{ ranges: Record<string,{firstPage:number,lastPage:number,title:string}>,
 *             tocPages: number[], totalPages: number }}
 */
export function locateProblemRanges(pagesText, { indices = [], titles = {}, maxPages = 6 } = {}) {
  const pages = Array.isArray(pagesText) ? pagesText.map((p) => String(p ?? '')) : [];
  const totalPages = pages.length;
  const cap = Math.max(1, Number(maxPages) || 6);
  const wanted = [...new Set((indices ?? []).map((i) => String(i ?? '').trim().toUpperCase()).filter(Boolean))];

  // 目录页：一页列出 >= 3 个本场题号（只看本次要抓的题号，正文里的 `R: Raise – …`
  // 这类条目不算数）。至少要看 2 个题号才判定，否则单题调用会把每道题的首屏都当目录页。
  const tocPages = [];
  const wantedSet = new Set(wanted);
  const tocThreshold = Math.max(2, Math.min(TOC_MIN_INDICES, wanted.length));
  pages.forEach((p, i) => {
    if (tocIndices(p, wantedSet).size >= tocThreshold) tocPages.push(i + 1);
  });
  const isToc = (pageNo) => tocPages.includes(pageNo);

  // 目录表格题名（103941 的「题目概况」表没有分隔符，题名只能从表里取）。
  const tableTitles = {};
  pages.forEach((p) => {
    const found = tocTableTitles(p);
    const keys = Object.keys(found);
    if (keys.length < Math.max(2, Math.min(TOC_MIN_INDICES, wanted.length))) return;
    for (const k of keys) if (!(k in tableTitles) && wantedSet.has(k)) tableTitles[k] = found[k];
  });

  // 所有「非目录页的页首题号」按页序展开，用于确定下一题边界
  const starts = [];
  pages.forEach((p, i) => {
    const pageNo = i + 1;
    if (isToc(pageNo)) return;
    const seen = new Set();
    for (const h of pageHeadings(p, { indices: wanted })) {
      if (seen.has(h.index)) continue;
      seen.add(h.index);
      starts.push({ page: pageNo, index: h.index, title: h.title, lineNo: h.lineNo });
    }
  });
  starts.sort((a, b) => a.page - b.page || a.lineNo - b.lineNo);

  const ranges = {};
  for (const index of wanted) {
    const own = starts.find((s) => s.index === index);
    if (!own) continue;
    const pos = starts.indexOf(own);
    const next = starts.slice(pos + 1).find((s) => s.page > own.page || s.lineNo > own.lineNo);
    let lastPage;
    if (next) {
      // 下一题的标题若在页首，说明上一题在该页之前就结束了
      lastPage = next.lineNo <= HEAD_LINES ? next.page - 1 : next.page;
    } else {
      lastPage = totalPages;
    }
    lastPage = Math.max(own.page, Math.min(totalPages, lastPage, own.page + cap - 1));
    // 尾页收口：只剥「题面内容到此结束 / 祝大家…」这类明确收尾页（无结构标记且极短）
    while (lastPage > own.page) {
      const tail = pages[lastPage - 1];
      if (PROBLEM_PAGE_MARKER.test(tail)) break;
      // 出题人名单页（102091 尾页）也是整页与题面无关，直接剥掉
      if (CREDITS_PAGE.test(tail)) {
        lastPage--;
        continue;
      }
      // 印刷留白页（CERC 的页眉 + `Page 6 of 26`）
      if (isPageNumberOnly(tail)) {
        lastPage--;
        continue;
      }
      if (tail.trim().length > 200) break;
      if (!CLOSING_PAGE.test(tail) && tail.trim().length > 80) break;
      lastPage--;
    }
    // 末尾若紧接「续页」示例/解释页（无题号标题但属于该题），保持到该页；
    // 反之若尾页是下一题的封面（目录页等）已经由 next 边界处理。
    // 题名优先用页首标题；但两列/跨行排版会把页首标题截断（103941 A「Mocha 上小」
    // 实际是目录表里的「Mocha 上小班啦」）——当页首标题是目录表题名的前缀时取目录表。
    const fromHeading = normalizeTitle(titles[index]) || own.title || '';
    const fromTable = tableTitles[index] || '';
    let title = fromHeading;
    if (fromTable && (!fromHeading || (fromTable.startsWith(fromHeading) && fromTable.length > fromHeading.length))) {
      title = fromTable;
    }
    ranges[index] = {
      firstPage: own.page,
      lastPage,
      title: title || fromTable,
    };
  }
  return { ranges, tocPages, totalPages };
}

const STATEMENT_HINT = /statement|problem|contest|题面|试题|题目|正式赛|problemset|final|day1|day 1/i;
const SOLUTION_HINT = /solution|tutorial|editorial|slide|题解|答案|解析|analysis|ppt|讲评/i;

/**
 * 从附件链接里挑「题面 PDF」。
 * 优先名字带 statement/题面/正式赛，其次排除题解/slide；同分取列表靠前者。
 *
 * @param {Array<{url:string,name?:string}>} links
 * @returns {{url:string,name:string}|null}
 */
export function pickStatementPdf(links) {
  const list = (Array.isArray(links) ? links : [])
    .filter((l) => l && typeof l.url === 'string')
    .filter((l) => /\.pdf(?:[?#]|$)/i.test(l.url) || /\.pdf$/i.test(String(l.name ?? '')))
    .map((l, i) => {
      const name = String(l.name || l.url.split('/').pop() || '');
      const text = `${name} ${l.url}`;
      let score = 0;
      if (STATEMENT_HINT.test(text)) score += 10;
      if (SOLUTION_HINT.test(text)) score -= 20;
      return { url: l.url, name, score, i };
    })
    .sort((a, b) => b.score - a.score || a.i - b.i);
  const best = list[0];
  if (!best || best.score < 0) return null;
  return { url: best.url, name: best.name };
}

/**
 * 把起止页拼成 PDF 打开片段（Chrome/PDF.js 均支持 `#page=N`）。
 */
export function pdfUrlWithPageRange(url, range) {
  const base = String(url ?? '');
  if (!base || !range) return base;
  const first = Math.max(1, Number(range.firstPage) || 1);
  return `${base.split('#')[0]}#page=${first}`;
}
