/**
 * PDF 题面多模态 AI 整理（CF 标准格式 + SVG 矢量配图）的纯逻辑模块（无 DOM/网络/FS 副作用）。
 *
 * 供抓取脚本（scripts/fetch-cf-gyms.mjs）、主管道（scripts/fetch.mjs）、
 * 独立补跑脚本（scripts/format-pdf-statements.mjs）、单元测试与前端共用。
 */

/** 判断题目是否为 PDF 原生题面。 */
export function isPdfProblem(problem) {
  if (!problem || typeof problem !== 'object') return false;
  return problem.statementFormat === 'pdf' || Boolean(problem.statementPdf);
}

/** 判断 PDF 题面是否仍需执行 AI 格式整理。 */
export function needsPdfFormat(problem) {
  if (!isPdfProblem(problem) || problem.reuseOf) return false;
  if (problem.pdfFormattedAt) return false;
  return Boolean(problem.statementMd || problem.pdfRawStatementMd || problem.statementPdf);
}

/** 对基础文本做轻量控制字符与数学定界符归一化（不依赖 parse5）。 */
function normalizeBasicTextAndMath(md) {
  return String(md ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\u2044/g, '/')
    .replace(/\u00A0/g, ' ')
    .replace(/(^|[^\\])\\\[([\s\S]+?)\\\]/g, (_, pre, t) => `${pre}$$${t}$$`)
    .replace(/(^|[^\\])\\\(([\s\S]+?)\\\)/g, (_, pre, t) => `${pre}$${t}$`)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const SVG_DROP_TAG_PAIRS = [
  'script',
  'style',
  'foreignObject',
  'iframe',
  'object',
  'embed',
  'animate',
  'animateMotion',
  'animateTransform',
  'set',
  'feImage',
  'handler',
];

/**
 * 归一化并轻量清洗一段 `<svg>...</svg>`：
 *  - 剥离 XML 声明、DOCTYPE 与 HTML/XML 注释；
 *  - 剔除动态/外链/脚本文本危险标签（`script`/`style`/`foreignObject`/`image`/`animate*` 等）；
 *  - 剥离 `on*` 内联事件、危险 `href`/`xlink:href` 与内联 `style` 属性；
 *  - 压缩内部空行防止 Markdown 按空行切段时把 `<svg>` 拦腰截断；
 *  - 确保根节点包含 `xmlns="http://www.w3.org/2000/svg"` 且存在合法 `</svg>` 闭合。
 */
export function normalizeSvgBlock(rawSvg) {
  let s = String(rawSvg ?? '').trim();
  if (!s) return null;
  s = s
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();

  const openMatch = /<svg\b[^>]*>/i.exec(s);
  const closeIdx = s.toLowerCase().lastIndexOf('</svg>');
  if (!openMatch || closeIdx < openMatch.index) return null;
  s = s.slice(openMatch.index, closeIdx + 6);

  for (const tag of SVG_DROP_TAG_PAIRS) {
    const pairRe = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, 'gi');
    const selfRe = new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi');
    s = s.replace(pairRe, '').replace(selfRe, '');
  }
  s = s.replace(/<image\b[^>]*>(?:[\s\S]*?<\/image>)?/gi, '');

  // 去掉 on* 事件属性与 javascript:/data: href，去掉内联 style
  s = s
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s+style\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
    .replace(
      /\s+(?:xlink:)?href\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
      (all, dq, sq) => {
        const val = String(dq ?? sq ?? '').trim();
        return /^#[-_a-zA-Z0-9]+$/.test(val) ? all : '';
      },
    );

  // 补全 xmlns
  s = s.replace(/^<svg\b([^>]*)>/i, (m, attrs) => {
    if (/\bxmlns\s*=/i.test(attrs)) return m;
    return `<svg xmlns="http://www.w3.org/2000/svg"${attrs}>`;
  });

  // 压平内部连续空行，确保 splitBlocks 按空行切段时整个 <svg> 保持在同一块
  const lines = s
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .filter((line) => line.trim() !== '');
  s = lines.join('\n').trim();
  if (!/^<svg\b/i.test(s) || !/<\/svg>$/i.test(s)) return null;
  return s;
}

function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 在整场多页 PDF（每页按 `\f` 切分）中定位目标题目的起止页码（1-based，含边界）。
 * 典型场景：整场题册 PDF 共 18 页，Problem M 位于第 18 页。
 */
export function locateProblemPages(pagesText, { index = '', title = '', maxPages = 6 } = {}) {
  const pages = Array.isArray(pagesText) ? pagesText.map((p) => String(p ?? '')) : [];
  const total = pages.length;
  if (total === 0) return { firstPage: 1, lastPage: 1 };
  const cap = Math.max(1, Number(maxPages) || 6);
  if (total <= cap) return { firstPage: 1, lastPage: total };

  const idx = String(index ?? '').trim();
  const cleanTitle = String(title ?? '')
    .replace(/\s+/g, ' ')
    .trim();

  // 1) 优先按 `Problem <index>` 标题行定位
  let startIdx = -1;
  if (idx) {
    const idxRe = new RegExp(
      `(?:^|\\n)\\s*(?:Problem|Task)\\s+${escapeRegex(idx)}(?:\\s*[.:\\-—\\s]|$)`,
      'im',
    );
    startIdx = pages.findIndex((p) => idxRe.test(p));
    if (startIdx < 0 && cleanTitle.length >= 3) {
      const titleHead = new RegExp(
        `(?:^|\\n)\\s*${escapeRegex(idx)}\\.\\s+${escapeRegex(cleanTitle.slice(0, 32))}`,
        'im',
      );
      startIdx = pages.findIndex((p) => titleHead.test(p));
    }
  }
  // 2) 退化按题名精确匹配（至少 4 个字符，避免误匹配单词）
  if (startIdx < 0 && cleanTitle.length >= 4) {
    const titleRe = new RegExp(escapeRegex(cleanTitle), 'i');
    startIdx = pages.findIndex((p) => titleRe.test(p.replace(/\s+/g, ' ')));
  }

  if (startIdx < 0) {
    return { firstPage: 1, lastPage: Math.min(total, cap) };
  }

  // 找后续页面中下一道题的标题作为边界
  const nextHeadingRe = /(?:^|\n)\s*(?:Problem|Task)\s+([A-Z][0-9]?)(?:\s*[.:\-—]|\s+[A-Z])/im;
  let endIdx = Math.min(total - 1, startIdx + cap - 1);
  for (let i = startIdx + 1; i <= endIdx; i++) {
    const m = nextHeadingRe.exec(pages[i]);
    if (m && (!idx || m[1].toUpperCase() !== idx.toUpperCase())) {
      // 如果新题头出现在页面靠前（前 400 字符），说明上一题已在上页结束
      if (m.index < 400) {
        endIdx = i - 1;
      } else {
        endIdx = i;
      }
      break;
    }
  }
  endIdx = Math.max(startIdx, endIdx);
  return { firstPage: startIdx + 1, lastPage: endIdx + 1 };
}

export const PDF_FORMAT_SYSTEM = `你是顶级算法竞赛命题组编辑与技术排版专家。你的任务是将从 PDF 题面提取的粗糙文本（pdftotext 输出）与 PDF 页面截图，严格整理为标准 Codeforces 风格的 Markdown 题面结构。

输出协议（硬性要求）：
1. 必须输出严格的 JSON 对象，不要输出任何 JSON 之外的解释或 Markdown 代码围栏：
{
  "title": "<原语言纯净题名，去掉 Problem X. 前缀>",
  "timeLimitMs": <正整数毫秒，未知填 null>,
  "memoryLimitMb": <正整数 MB，未知填 null>,
  "statementMd": "<整理后的原语言完整 Markdown 题面>",
  "samples": [
    {"input": "<样例输入原样>", "output": "<样例输出原样>", "note": "<可选：仅当样例盒内或紧随的局部说明无法并入 Note 节时填写，一般省略或留空>"}
  ],
  "hasFigures": <boolean，原题面是否包含示意图/几何图/图论图/表格图片/竖式图等非纯文字图形>
}

整理与格式规范：
2. 保持原题语言（英文题保留英文，中文/俄文题保留原语言），不要在此步骤翻译成其它语言。
3. 剔除 PDF 页眉、页脚、页码（如 "Page 18 of 18"）、标题行（"Problem M. ..."）以及头部元信息栏（Input file / Output file / Time limit / Memory limit 等），把时限与内存换算填入 timeLimitMs / memoryLimitMb。
4. 正文从题面第一段直接开始（不要加 "# Problem Statement" 标题）。小节严格使用 Codeforces 二级标题：
   - \`## Input\`
   - \`## Output\`
   - \`## Interaction\`（仅交互题）
   - \`## Note\`（如有说明/提示/样例解释/脚注）
   - \`## Scoring\`（如有子任务评分）
5. 恢复所有被 pdftotext 丢失的 LaTeX 数学公式与符号：
   - 行内公式用 \`$...$\`，块级公式用 \`$$...$$\`；
   - 修复丢失的上下标与指数：例如 \`105\` → \`$10^5$\`、\`a1 , . . . , an\` → \`$a_1, \\dots, a_n$\`、\`ai\` → \`$a_i$\`、\`109\` → \`$10^9$\`；
   - 修复 PDF 连字乱码（\`ﬁ\` → \`fi\`、\`ﬂ\` → \`fl\`、\`−\` → \`-\`）；
   - 伪代码或算法块用 \`\`\`text ... \`\`\` 围栏保留缩进与行号。
6. 所有样例（Examples / Sample Input / Sample Output）必须完整、逐字符准确地提取到 \`samples\` 数组中（不要把样例表格留在 \`statementMd\` 里；若原题有 \`Note\` 解释，保留在 \`## Note\` 小节中）。特别注意对照 PDF 截图检查双栏并排样例不要把左右两栏混串。

图形转 SVG 矢量图规范（极其重要）：
7. 只要 PDF 截图中出现任何配图（几何图形、树/图论结构、网格棋盘、坐标系、流程图、竖式计算示例、记分榜截图、交互示意图等），必须在 \`statementMd\` 对应原始位置单独成段输出一个清晰、准确、自包含的静态 \`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 W H">...</svg>\`：
   - 每个 \`<svg>...</svg>\` 块前后必须各有一行空行，且 \`<svg>\` 内部**绝不能包含空行**；
   - 只允许静态 SVG 元素：\`svg, g, defs, marker, clipPath, path, rect, circle, ellipse, line, polyline, polygon, text, tspan, linearGradient, radialGradient, stop\`；
   - **禁止**使用 \`<script>\`、\`<style>\`、\`<foreignObject>\`、\`<image>\`、动画标签、\`on*\` 事件或 \`style="..."\` 属性；
   - **必须同时适配网页亮色与暗色双主题**：主线、边框与普通文字统一使用 \`currentColor\`（次要辅助线或浅注释可设 \`opacity="0.65"\`），**绝不要画整张不透明白色矩形背景**；高亮线条/节点使用亮暗背景都清晰的颜色（如 \`#2563eb\`、\`#16a34a\`、\`#dc2626\`、\`#d97706\`、\`#7c3aed\`）及适度 \`fill-opacity="0.16"\`；
   - 文本标注清晰、有留白、坐标不重叠；SVG \`<text>\` 内不要写 Markdown \`$...$\` 或裸 \`a_1\`，请使用 \`<tspan dy="3" font-size="11">1</tspan>\` 或 Unicode 下标，确保直接浏览器渲染美观。`;

/**
 * 构造发送给多模态 LLM 的 messages 数组。
 */
export function buildPdfFormatMessages({
  title = '',
  index = '',
  contestTitle = '',
  rawText = '',
  pageImages = [],
} = {}) {
  const headerLines = [
    contestTitle ? `所属比赛：${contestTitle}` : null,
    index ? `题号：${index}` : null,
    title ? `参考题名：${title}` : null,
    `说明：以下附上从 PDF 提取的原始文本${pageImages.length ? `，以及对应 PDF 页面截图（共 ${pageImages.length} 张）。请以页面截图的排版、公式、样例双栏与配图为第一依据，结合文本完成整理` : '（当前无 PDF 截图，请尽量修复排版、公式与样例结构）'}。`,
  ].filter(Boolean);

  const textBlock = `${headerLines.join('\n')}\n\n<pdf_text>\n${String(rawText ?? '').trim()}\n</pdf_text>`;

  if (!Array.isArray(pageImages) || pageImages.length === 0) {
    return [
      { role: 'system', content: PDF_FORMAT_SYSTEM },
      { role: 'user', content: textBlock },
    ];
  }

  const content = [{ type: 'text', text: textBlock }];
  for (const url of pageImages) {
    if (typeof url === 'string' && url.trim()) {
      content.push({ type: 'image_url', image_url: { url: url.trim() } });
    }
  }
  return [
    { role: 'system', content: PDF_FORMAT_SYSTEM },
    { role: 'user', content },
  ];
}

function toPositiveInt(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n);
}

/**
 * 校验并归一化 LLM 返回的整理结果；不合格直接抛错，避免脏数据入库。
 */
export function validateFormattedPdfResult(parsed, { fallbackTitle = '', prevStatementMd = '' } = {}) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('pdf format response is not a JSON object');
  }
  const rawMd = typeof parsed.statementMd === 'string' ? parsed.statementMd.trim() : '';
  if (!rawMd) throw new Error('pdf format response missing statementMd');

  // 检查是否存在未闭合或损坏的 <svg>
  const openCount = (rawMd.match(/<svg\b/gi) || []).length;
  const closeCount = (rawMd.match(/<\/svg>/gi) || []).length;
  if (openCount !== closeCount) {
    throw new Error(`unbalanced <svg> tags (${openCount} vs ${closeCount})`);
  }

  let statementMd = rawMd.replace(/<svg\b[\s\S]*?<\/svg>/gi, (block) => {
    const cleaned = normalizeSvgBlock(block);
    if (!cleaned) throw new Error('invalid <svg> block in formatted statement');
    return `\n\n${cleaned}\n\n`;
  });

  statementMd = normalizeBasicTextAndMath(statementMd);
  if (statementMd.length < 20) {
    throw new Error('formatted statementMd too short');
  }

  // 防截断护栏：若原提取文本很长而返回过于短小且无样例，则判异常
  const prevLen = String(prevStatementMd ?? '').trim().length;
  const samplesIn = Array.isArray(parsed.samples) ? parsed.samples : [];
  if (prevLen > 600 && statementMd.length < prevLen * 0.18 && samplesIn.length === 0) {
    throw new Error(`formatted statementMd suspiciously short (${statementMd.length} vs ${prevLen})`);
  }

  const samples = [];
  for (const s of samplesIn) {
    if (!s || typeof s !== 'object') continue;
    const input = typeof s.input === 'string' ? s.input.replace(/\r\n?/g, '\n') : '';
    const output = typeof s.output === 'string' ? s.output.replace(/\r\n?/g, '\n') : '';
    const note = typeof s.note === 'string' && s.note.trim() ? normalizeBasicTextAndMath(s.note) : '';
    if (!input && !output) continue;
    samples.push(note ? { input, output, note } : { input, output });
  }

  const title =
    typeof parsed.title === 'string' && parsed.title.trim()
      ? parsed.title.replace(/\s+/g, ' ').trim()
      : String(fallbackTitle ?? '').trim();

  return {
    title,
    timeLimitMs: toPositiveInt(parsed.timeLimitMs),
    memoryLimitMb: toPositiveInt(parsed.memoryLimitMb),
    statementMd,
    samples,
    hasFigures: Boolean(parsed.hasFigures) || /<svg\b/i.test(statementMd),
  };
}
