/**
 * AI 对话里代码块的默认折叠口径（纯逻辑，Node 与浏览器通用）。
 *
 * 规则（用户 2026-12-17 指定）：HTML 代码超过 10 行、C++ 代码超过 100 行时，
 * 消息正文里默认折叠成「预览 5 行 + 展开按钮」，点击后展开完整代码。
 * 折叠只影响消息正文的展示，右侧「代码与 HTML 预览」侧边栏仍显示完整内容。
 */

/** 触发折叠的行数阈值（严格大于）与折叠时的预览行数。 */
export const CHAT_CODE_FOLD = Object.freeze({ html: 10, cpp: 100, preview: 5 });

/** 折叠判定覆盖的语言分组。 */
export const CHAT_FOLD_LANGS = Object.freeze(['html', 'cpp']);

const LANG_LABELS = Object.freeze({ html: 'HTML', cpp: 'C++' });

/** 把围栏语言名归一化成折叠口径里的 `html` / `cpp`，其余返回 null。 */
export function foldLanguageOf(lang) {
  const raw = String(lang || '').trim().toLowerCase().replace(/[.\s]+$/, '');
  if (!raw) return null;
  if (/^(?:html?|xhtml)$/.test(raw)) return 'html';
  if (/^(?:c\+\+|cpp|cc|cxx)(?:\d+)?$/.test(raw)) return 'cpp';
  return null;
}

/** 代码块的语言展示名（用于折叠框标题与无障碍文案）。 */
export function foldLanguageLabel(lang) {
  return LANG_LABELS[foldLanguageOf(lang)] || '';
}

/** 按换行切行：忽略末尾换行产生的空行，保留中间空行。 */
function splitLines(code) {
  const lines = String(code ?? '').replace(/\r\n?/g, '\n').split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** 统计代码行数。 */
export function countCodeLines(code) {
  if (!String(code ?? '')) return 0;
  return splitLines(code).length;
}

/**
 * 计算某个代码块的折叠方案。
 * 返回 null 表示该语言不参与折叠；`foldable: false` 表示行数未超过阈值。
 */
export function codeFoldPlan(lang, code) {
  const group = foldLanguageOf(lang);
  if (!group) return null;
  const total = countCodeLines(code);
  const threshold = CHAT_CODE_FOLD[group];
  const visible = CHAT_CODE_FOLD.preview;
  const foldable = total > threshold && total > visible;
  return {
    group,
    label: LANG_LABELS[group],
    total,
    threshold,
    visible,
    hidden: foldable ? total - visible : 0,
    foldable,
  };
}

/** 折叠按钮文案：展开全部 133 行（已折叠 128 行）。 */
export function foldExpandLabel(plan) {
  if (!plan?.foldable) return '';
  return `展开全部 ${plan.total} 行（已折叠 ${plan.hidden} 行）`;
}

const CODE_PRE_RE = /<pre class="code-block"(?: data-lang="([^"]*)")?><code>([\s\S]*?)<\/code><\/pre>/g;

function escapeAttr(value) {
  return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

/** 反转 `renderRich` 对代码文本做的实体转义，用于统计行数与识别语言。 */
export function decodeCodeEntities(text) {
  return String(text ?? '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
}

/**
 * 给 `renderRich` 渲染出的消息 HTML 加上「默认折叠 + 点击展开」的代码块。
 *
 * - 只处理 `renderRich` 生成的 `<pre class="code-block" data-lang>` 结构，
 *   其它 HTML（表格、公式、图片）原样返回；
 * - 折叠键形如 `<keyPrefix><序号>`（序号按可折叠块顺序递增），由调用方传入
 *   `expanded` 列表决定哪些块当前是展开状态；
 * - 预览行直接从已转义的代码文本里切，避免二次转义出错。
 */
export function foldCodeBlocksInHtml(html, { expanded = [], keyPrefix = '' } = {}) {
  const open = new Set(expanded);
  let foldIndex = 0;
  return String(html ?? '').replace(CODE_PRE_RE, (match, rawLang, codeHtml) => {
    const lang = rawLang || '';
    const plan = codeFoldPlan(lang, decodeCodeEntities(codeHtml));
    if (!plan?.foldable) return match;

    const key = `${keyPrefix}${foldIndex}`;
    foldIndex += 1;
    const isOpen = open.has(key);
    const shown = isOpen ? codeHtml : splitLines(codeHtml).slice(0, plan.visible).join('\n');
    const label = isOpen ? `收起，仅显示前 ${plan.visible} 行` : foldExpandLabel(plan);
    return [
      `<div class="chat-code-fold" data-fold-key="${key}">`,
      `<pre class="code-block"${lang ? ` data-lang="${escapeAttr(lang)}"` : ''}><code>${shown}</code></pre>`,
      `<button type="button" class="chat-code-fold-toggle" data-fold-key="${key}" aria-expanded="${isOpen}">${label}</button>`,
      '</div>',
    ].join('');
  });
}
