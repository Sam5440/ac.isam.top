/**
 * AI 对话 HTML 预览的独立窗口与本地下载（纯逻辑，Node 与浏览器通用）。
 *
 * 预览页面本身已在 `sandbox="allow-scripts"` 且禁止 `allow-same-origin` 的
 * iframe 里渲染；这里只负责「把同一份文档交给独立窗口 / 存成本地文件」，
 * 不引入新的信任边界：新窗口用 `noopener,noreferrer` 打开，内容仍是同一段
 * 已净化的 HTML 文档。
 */

const DOC_HEAD_RE = /<head\b[^>]*>/i;
const DOC_HTML_RE = /<html\b[^>]*>/i;
const DOC_TITLE_RE = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i;

const PREVIEW_BASE_STYLE = `<style data-ac-chat-preview="1">
  :root { color-scheme: __AC_SCHEME__; }
  *, *::before, *::after { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 16px;
    background: __AC_BG__;
    color: __AC_FG__;
    font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    line-height: 1.5;
  }
</style>`;

/** 把任意标题转成安全的文件名主干（保留中文，去掉路径与保留字符）。 */
export function sanitizeArtifactFileName(input, fallback = 'ai-preview') {
  const raw = String(input ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/^[.\-\s]+|[.\-\s]+$/g, '');
  const trimmed = raw.slice(0, 60).replace(/^[.\-\s]+|[.\-\s]+$/g, '');
  return trimmed || fallback;
}

/** 从 HTML 文档里取 `<title>` 作为下载名与独立窗口标题。 */
export function htmlDocumentTitle(html, fallback = 'AI 生成的网页') {
  const match = String(html ?? '').match(DOC_TITLE_RE);
  const title = match?.[1]?.replace(/\s+/g, ' ').trim();
  return title || fallback;
}

/**
 * 生成供独立窗口 / 下载使用的自包含 HTML 文档。
 * 片段会补上 `<!doctype html>`、`<meta charset>` 与亮暗主题基础样式；
 * 完整文档原样返回（保留作者自己的 head 与样式）。
 */
export function buildStandaloneHtmlDoc(html, { dark = false, title = '' } = {}) {
  const source = String(html ?? '');
  const scheme = dark ? 'dark' : 'light';
  const bg = dark ? '#0f1117' : '#ffffff';
  const fg = dark ? '#e5e7eb' : '#18181b';
  const style = PREVIEW_BASE_STYLE.replace(/__AC_SCHEME__/g, scheme)
    .replace(/__AC_BG__/g, bg)
    .replace(/__AC_FG__/g, fg);

  if (/<(?:!doctype\s+html|html)(?:\s|>)/i.test(source)) {
    // 完整文档：尽量把主题基础样式注入 head，避免新窗口里亮暗主题与站内不一致
    if (DOC_HEAD_RE.test(source)) {
      return source.replace(DOC_HEAD_RE, (tag) => `${tag}\n${style}`);
    }
    if (DOC_HTML_RE.test(source)) {
      return source.replace(DOC_HTML_RE, (tag) => `${tag}\n<head>\n<meta charset="utf-8">\n${style}\n</head>`);
    }
    return `${style}\n${source}`;
  }

  const safeTitle = String(title || '').replace(/[<>&]/g, '');
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${safeTitle ? `<title>${safeTitle}</title>\n` : ''}${style}
</head>
<body>
${source}
</body>
</html>`;
}

/** 下载文件名：`<标题>.html`，标题缺失时用「ai-preview」。 */
export function artifactDownloadName(html, fallback = 'ai-preview') {
  const title = htmlDocumentTitle(html, '');
  return `${sanitizeArtifactFileName(title, fallback)}.html`;
}
