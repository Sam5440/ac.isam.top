/**
 * 围栏代码块里的「自然语言正文」解包（纯函数，Node / 浏览器通用）。
 *
 * 背景（2026-12-07）：牛客的题面解析出来常常是这种形态 ——
 *
 *     ## 题目描述
 *
 *     ```
 *     Fatigued by the endless toils of farming, Farmer John has decided ...
 *     ```
 *
 * 章节标题被本地化成中文，正文整段却包在 ``` 围栏里（页面原本就是 `<pre>`）。
 * 翻译提示词的硬性规则是「代码块原样保留」，于是模型真的一个字符都不译 ——
 * 译文与原文完全相同，白等一轮 LLM（实测 8 道牛客题如此）。
 *
 * 这里在**送翻译前**把这类围栏解包成标记块，译完再按原结构回填围栏：
 *
 *     [[FENCE_1]]
 *     Fatigued by the endless toils of farming, ...
 *     [[/FENCE_1]]
 *
 * 真正的代码围栏（带语言标记，或含 `{}`/`;`/`#include` 之类）一律不动。
 */

/** 围栏行：` ``` ` 或 `~~~`，可带语言标记。 */
const FENCE_LINE_RE = /^\s{0,3}(`{3,}|~{3,})\s*([A-Za-z0-9_+-]*)\s*$/;

/** 明显是代码的特征：花括号、行尾分号、代码关键字（命中即不当散文解包）。
 *  注意**不能**把任意 `;` 当代码信号 —— 正文里 "1; a longer one" 很常见。 */
const CODE_HINT_RE =
  /[{}]|;[ \t]*$|^\s*(?:#\s*(?:include|define|pragma)\b|using\s+\w+\s*=|import\s+[\w.*]|from\s+\w+\s+import\b|def\s+\w+\s*\(|class\s+\w+|public\s*:|private\s*:|static\s+\w+|for\s*\(|while\s*\(|if\s*\(|return\b|std::|printf\s*\(|scanf\s*\(|cout\s*<<|cin\s*>>)/m;

/** 连续三个以上英文词 = 有自然语言短语（`Two space-separated integers` 命中）。 */
const SENTENCE_RE = /[A-Za-z][A-Za-z'-]*(?:[ \t]+[A-Za-z][A-Za-z'-]*){2,}/;

/** 解包后标记的序号上限（防御：题面里本来就有 `[[FENCE_n]]` 时不要撞车）。 */
const MARKER_RE = /\[\[\s*\/?\s*FENCE_(\d+)\s*\]\]/g;

function fencesOf(md) {
  const lines = String(md ?? '').split('\n');
  const parts = [];
  let buf = [];
  let i = 0;
  while (i < lines.length) {
    const m = lines[i].match(FENCE_LINE_RE);
    if (!m) {
      buf.push(lines[i]);
      i += 1;
      continue;
    }
    const marker = m[1];
    const lang = m[2] || '';
    let j = i + 1;
    const body = [];
    let closed = false;
    while (j < lines.length) {
      const close = lines[j].match(FENCE_LINE_RE);
      if (close && close[1][0] === marker[0] && close[1].length >= marker.length && !close[2]) {
        closed = true;
        break;
      }
      body.push(lines[j]);
      j += 1;
    }
    if (!closed) {
      // 未闭合的围栏按普通文本处理（坏数据不要吞掉后续内容）
      buf.push(lines[i]);
      i += 1;
      continue;
    }
    if (buf.length) parts.push({ kind: 'text', text: buf.join('\n') });
    buf = [];
    parts.push({ kind: 'fence', marker, lang, body: body.join('\n'), raw: lines.slice(i, j + 1).join('\n') });
    i = j + 1;
  }
  if (buf.length) parts.push({ kind: 'text', text: buf.join('\n') });
  return parts;
}

/** 这个围栏里是不是「自然语言散文」（该解包送翻）。 */
export function isProseFence({ lang = '', body = '' } = {}) {
  if (lang) return false; // 带语言标记的一定是代码
  const text = String(body).trim();
  if (text.length < 20) return false;
  if (CODE_HINT_RE.test(text)) return false;
  return SENTENCE_RE.test(text);
}

/**
 * 把散文围栏替换成 `[[FENCE_n]]…[[/FENCE_n]]` 标记块。
 * @returns {{ text: string, blocks: Array<{ n: number, lang: string, body: string }> }}
 */
export function wrapProseFences(md) {
  const source = String(md ?? '');
  let next = 1;
  let maxN = 0;
  for (const m of source.matchAll(MARKER_RE)) maxN = Math.max(maxN, Number(m[1]));
  next = maxN + 1;

  const blocks = [];
  const out = fencesOf(source).map((part) => {
    if (part.kind === 'text') return part.text;
    if (!isProseFence(part)) return part.raw;
    const n = next++;
    blocks.push({ n, lang: part.lang, body: part.body.trim() });
    return `[[FENCE_${n}]]\n${part.body.trim()}\n[[/FENCE_${n}]]`;
  });
  return { text: out.join('\n'), blocks };
}

/**
 * 读出译文里各标记块的当前内容（不写回围栏）。
 * @returns {{ bodies: Map<number, string>, missing: number[] }}
 */
export function readProseFences(translated, blocks = []) {
  const text = String(translated ?? '');
  const bodies = new Map();
  const missing = [];
  for (const { n } of blocks) {
    const re = new RegExp(`\\[\\[\\s*FENCE_${n}\\s*\\]\\]([\\s\\S]*?)\\[\\[\\s*/\\s*FENCE_${n}\\s*\\]\\]`);
    const hit = text.match(re);
    if (!hit) missing.push(n);
    else bodies.set(n, hit[1].replace(/^\s*\n/, '').replace(/\n\s*$/, '').trim());
  }
  return { bodies, missing };
}

/**
 * 按 `bodies` 把标记块写回围栏（缺内容时回落到原文 body）。
 */
export function writeProseFences(translated, blocks = [], bodies = new Map()) {
  let text = String(translated ?? '');
  for (const { n, lang, body } of blocks) {
    const re = new RegExp(`\\[\\[\\s*FENCE_${n}\\s*\\]\\]([\\s\\S]*?)\\[\\[\\s*/\\s*FENCE_${n}\\s*\\]\\]`);
    const hit = text.match(re);
    const fromText = hit ? hit[1].replace(/^\s*\n/, '').replace(/\n\s*$/, '').trim() : '';
    const inner = String(bodies.get(n) ?? '').trim() || fromText || body;
    const fence = '```' + (lang || '') + '\n' + inner + '\n```';
    text = text.replace(re, fence);
  }
  return text;
}

/**
 * 把译文里的标记块按原结构回填成围栏。
 * @returns {{ text: string, missing: number[] }} missing = 模型弄丢的标记序号
 */
export function restoreProseFences(translated, blocks = []) {
  const { bodies, missing } = readProseFences(translated, blocks);
  return { text: writeProseFences(translated, blocks, bodies), missing };
}

/** 题面里需要解包的散文围栏数量（统计/日志用）。 */
export function countProseFences(md) {
  return wrapProseFences(md).blocks.length;
}
