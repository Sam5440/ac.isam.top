/**
 * 题面「原文是否已经是中文」的判定（纯函数，Node / 浏览器通用）。
 *
 * 背景（2026-12-07）：翻译管线只看 `statementMd && !statementZhMd` 就送 LLM，
 * 于是「原文本来就是中文、只是抓取时没标成 zh」的题会被 AI 再翻一遍 —— 最糟的
 * 结果不是重复劳动，而是模型把中文原样抄回来（`statementZhMd === statementMd`），
 * 页面上挂着「AI 翻译」的来源芯片却没发生任何翻译。cf-gyms 110 题、牛客若干题
 * 都是这么来的。
 *
 * 判定口径（三处必须一致：抓取端 nowcoder.mjs、翻译管线 fetch.mjs、数据修复脚本）：
 *
 *  1. **整行剥掉 Markdown 标题**（`## 题目描述` / `## 输入格式` …）。牛客解析器
 *     自己加的中文章节标题会把短英文题抬过阈值（2017–2018 ICPC 系列曾整批误判）。
 *  2. **保留围栏代码块**。牛客很多题面整段正文都包在 ``` 里（不是代码），剥掉
 *     会把中文正文丢掉；反过来「因为围栏里是英文所以不算正文」也一样错 —— 那 9
 *     道围栏英文散文题正是靠「留下围栏」才判成英文的。代码围栏 dilute 占比的问题
 *     用「按词算」消化（见 3）。
 *  3. **占比分母是「汉字 + 英文词」而不是字母**。C++ 代码块里 `#include`/`std::`
 *     这类字母极多，按字母算会把「中文正文 + 大段代码」判成英文（实测
 *     nowcoder/nc370pa：按字母 0.152 → 误判；按词 0.471 → 正确）。
 *  4. **假名（ひらがな/カタカナ）出现即排除**。AtCoder 的日文题汉字占比很高
 *     （arc015_2 按词 0.974），但那是日文不是中文。
 *  5. **没有正文的页面**（纯图片、纯公式、纯二进制串）：`cjk === 0 && words === 0`。
 *     这时看章节标题语言 —— 标题本地化成中文的（牛客的图片题）算官方中文；
 *     否则算「语言中立」，标记为无需翻译，别再送 LLM。
 */

const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g;
const KANA_RE = /[\u3040-\u309f\u30a0-\u30ff\u31f0-\u31ff]/g;
const LATIN_WORD_RE = /[A-Za-z]{2,}/g;

/** `## 题目描述` / `### Input` 这类整行标题（不含代码块内以 # 开头的行由调用方语境保证）。 */
const HEADING_LINE_RE = /^\s{0,3}#{1,6}(?:\s|$)/;

/** 中文章节标题（牛客解析器本地化后的形态）。 */
const ZH_HEADING_RE = /^\s{0,3}#{1,6}\s*(?:题目描述|输入格式|输入|输出格式|输出|说明|提示|样例|数据范围|约束条件|评分|交互|题目背景)/m;

/** 剥掉「不是正文」的东西：图片/链接（连 alt 一起）、裸 URL、公式、行内代码、HTML 标签。 */
const NON_PROSE = [
  [/!?\[[^\]]*\]\([^)]*\)/g, ' '],
  [/https?:\/\/[^\s<>()]+/g, ' '],
  [/\$\$[\s\S]*?\$\$/g, ' '],
  [/\\\[[\s\S]*?\\\]/g, ' '],
  [/\\\([\s\S]*?\\\)/g, ' '],
  [/\$[^$\n]*\$/g, ' '],
  [/`[^`\n]*`/g, ' '],
  [/<[^>\n]{1,200}>/g, ' '],
];

/** 去掉 Markdown 标题行（逐行；围栏内的 `#include` 不以 `# ` 开头，不受影响）。 */
export function stripHeadingLines(md) {
  if (!md) return '';
  return String(md)
    .split('\n')
    .filter((line) => !HEADING_LINE_RE.test(line))
    .join('\n');
}

/** 取「可判定语言的正文」：去标题行后剥掉图片/链接/公式/行内代码/HTML 标签。 */
export function proseOf(md) {
  let text = stripHeadingLines(md);
  for (const [re, rep] of NON_PROSE) text = text.replace(re, rep);
  return text;
}

/**
 * 统计题面正文的语言特征。
 * @returns {{ cjk: number, kana: number, words: number, ratio: number|null, hasChineseHeading: boolean }}
 *   ratio = cjk / (cjk + words)；没有任何正文（cjk 与 words 均为 0）时为 null。
 */
export function measureStatementSource(md) {
  const source = String(md ?? '');
  const prose = proseOf(source);
  const cjk = (prose.match(CJK_RE) || []).length;
  const kana = (prose.match(KANA_RE) || []).length;
  const words = (prose.match(LATIN_WORD_RE) || []).length;
  const total = cjk + words;
  return {
    cjk,
    kana,
    words,
    ratio: total ? cjk / total : null,
    hasChineseHeading: ZH_HEADING_RE.test(source),
  };
}

/** 判定阈值：汉字 / (汉字 + 英文词) ≥ 0.2（官方中文题实测最低 0.44，英文/日文题 < 0.2）。 */
export const ZH_RATIO_THRESHOLD = 0.2;
/** 低于这个汉字数不按占比判中文（极小样本会让 1 个汉字/0 个词算成 100%）。 */
export const ZH_MIN_CJK = 4;

/**
 * 题面语言判定。
 *
 * @param {string} md 题面原文（statementMd）
 * @param {{ language?: string|null, minRatio?: number }} [opts]
 *   language：抓取端已记录的语言（`'zh'` 直接认官方中文，不再猜）
 * @returns {{
 *   kind: 'zh'|'neutral'|'other',
 *   reason: 'language'|'cjk-ratio'|'no-prose-chinese-heading'|'no-prose'|'kana'|'latin',
 *   cjk: number, kana: number, words: number, ratio: number|null, hasChineseHeading: boolean
 * }}
 *   - `zh`：原文即中文，`statementZhMd = statementMd`，不送 LLM；
 *   - `neutral`：没有可翻译的正文（纯图片/公式/数字），记「无需翻译」，不送 LLM；
 *   - `other`：英文/日文等，正常走翻译。
 */
export function detectSourceLanguage(md, { language = null, minRatio = ZH_RATIO_THRESHOLD } = {}) {
  const measured = measureStatementSource(md);
  const base = { ...measured, ratio: measured.ratio === null ? null : Number(measured.ratio.toFixed(4)) };
  if (String(language ?? '').toLowerCase() === 'zh') return { kind: 'zh', reason: 'language', ...base };
  if (measured.kana > 0) return { kind: 'other', reason: 'kana', ...base };
  if (measured.cjk >= ZH_MIN_CJK && (measured.ratio ?? 0) >= minRatio) {
    return { kind: 'zh', reason: 'cjk-ratio', ...base };
  }
  if (measured.cjk === 0 && measured.words === 0) {
    return measured.hasChineseHeading
      ? { kind: 'zh', reason: 'no-prose-chinese-heading', ...base }
      : { kind: 'neutral', reason: 'no-prose', ...base };
  }
  return { kind: 'other', reason: 'latin', ...base };
}

/** 官方中文题在数据里的稳定标记（与既有 110 道 cf-gyms / 牛客中文题一致）。 */
export const OFFICIAL_SOURCE_MODEL = '官方原文';
/** 语言中立题（纯图片/公式）的稳定标记：有它就不会再进翻译队列。 */
export const NO_TRANSLATION_MODEL = '无需翻译';
