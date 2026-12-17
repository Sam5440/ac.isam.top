const HTML_LANGS = new Set(['html', 'htm', 'xhtml']);

const LANG_LABELS = {
  html: 'HTML',
  htm: 'HTML',
  xhtml: 'HTML',
  cpp: 'C++',
  'c++': 'C++',
  cc: 'C++',
  cxx: 'C++',
  c: 'C',
  py: 'Python',
  python: 'Python',
  python3: 'Python',
  js: 'JavaScript',
  javascript: 'JavaScript',
  ts: 'TypeScript',
  typescript: 'TypeScript',
  jsx: 'JSX',
  tsx: 'TSX',
  css: 'CSS',
  json: 'JSON',
  bash: 'Bash',
  sh: 'Shell',
  shell: 'Shell',
  sql: 'SQL',
  svg: 'SVG',
  xml: 'XML',
};

const EMPTY_RESULT = Object.freeze({
  items: [],
  hasHtml: false,
  defaultIndex: -1,
  messageIndex: -1,
  htmlTriggerKey: null,
});

function normalizeRunnableLang(lang) {
  if (/^(?:c\+\+|cpp|cc|cxx)(?:\d+)?$/.test(lang)) return 'cpp';
  if (/^(?:py|python3?)$/.test(lang)) return 'python';
  return null;
}

function formatLanguageLabel(lang, isHtml) {
  if (isHtml) return 'HTML';
  if (!lang) return '代码';
  return LANG_LABELS[lang] || lang.toUpperCase();
}

function stripAgentTags(text) {
  return String(text || '').replace(
    /<(run|stdin|stdout|input|output)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,
    '',
  );
}

function extractRawHtmlSegments(text, streaming) {
  const cleaned = stripAgentTags(text);
  if (!cleaned) return [];
  const results = [];
  const docRe = /<!doctype\s+html\b[\s\S]*?(?:<\/html\s*>|$)|<html(?:\s[^>]*)?>[\s\S]*?(?:<\/html\s*>|$)/gi;
  let match;
  while ((match = docRe.exec(cleaned)) !== null) {
    const raw = match[0];
    const hasEndHtml = /<\/html\s*>/i.test(raw);
    // 非 <!doctype html> 起头的 <html> 片段，只有在非流式或已闭合时才提取，避免普通孤立标签误触发
    if (!/^<!doctype\s+html\b/i.test(raw) && !hasEndHtml && streaming) continue;
    if (!raw.trim()) continue;
    results.push({
      language: 'html',
      label: 'HTML',
      code: raw.trim(),
      isHtml: true,
      closed: hasEndHtml || !streaming,
      runnableLang: null,
    });
  }
  return results;
}

function parseMessageArtifacts(text, streaming) {
  const lines = String(text || '').split(/\r?\n/);
  const items = [];
  let plainLines = [];
  let fence = null;

  const flushPlain = () => {
    if (!plainLines.length) return;
    items.push(...extractRawHtmlSegments(plainLines.join('\n'), streaming));
    plainLines = [];
  };

  for (const line of lines) {
    if (!fence) {
      const openMatch = line.match(/^[ \t]{0,3}(`{3,}|~{3,})(.*)$/);
      if (openMatch) {
        const marker = openMatch[1];
        const info = openMatch[2] || '';
        // CommonMark 规则：反引号围栏的 info string 不能包含反引号
        if (!(marker[0] === '`' && info.includes('`'))) {
          flushPlain();
          fence = {
            char: marker[0],
            len: marker.length,
            lang: (info.trim().split(/\s+/)[0] || '').toLowerCase(),
            lines: [],
          };
          continue;
        }
      }
      plainLines.push(line);
      continue;
    }

    const closeMatch = line.match(/^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/);
    if (closeMatch && closeMatch[1][0] === fence.char && closeMatch[1].length >= fence.len) {
      const code = fence.lines.join('\n');
      if (code.trim()) {
        const isHtml =
          HTML_LANGS.has(fence.lang) ||
          (!fence.lang && /^(?:<!doctype\s+html\b|<html(?:\s|>))/i.test(code.trimStart()));
        items.push({
          language: isHtml ? 'html' : fence.lang || 'text',
          label: formatLanguageLabel(fence.lang, isHtml),
          code,
          isHtml,
          closed: true,
          runnableLang: normalizeRunnableLang(fence.lang),
        });
      }
      fence = null;
    } else {
      fence.lines.push(line);
    }
  }

  if (fence) {
    const code = fence.lines.join('\n');
    if (code.trim()) {
      const isHtml =
        HTML_LANGS.has(fence.lang) ||
        (!fence.lang && /^(?:<!doctype\s+html\b|<html(?:\s|>))/i.test(code.trimStart()));
      items.push({
        language: isHtml ? 'html' : fence.lang || 'text',
        label: formatLanguageLabel(fence.lang, isHtml),
        code,
        isHtml,
        closed: !streaming,
        runnableLang: normalizeRunnableLang(fence.lang),
      });
    }
  } else {
    flushPlain();
  }

  return items;
}

/**
 * 从当前对话历史中提取「最后一次对话（最新一轮）」里的代码与 HTML 产物。
 * 仅查看最新一轮，不回溯更早轮次的旧代码或旧 HTML。
 */
export function extractChatArtifacts(messages, { streaming = false } = {}) {
  if (!Array.isArray(messages) || messages.length === 0) return EMPTY_RESULT;

  const isVisible = (msg) =>
    Boolean(msg && !msg.hidden && !msg.agentReport && typeof msg.content === 'string');

  let startIdx = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i]?.role === 'user' && isVisible(messages[i])) {
      startIdx = i;
      break;
    }
  }

  if (startIdx === -1) {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i]?.role === 'assistant' && isVisible(messages[i]) && messages[i].content.trim()) {
        startIdx = i;
        break;
      }
    }
  }

  if (startIdx === -1) return EMPTY_RESULT;

  for (let i = messages.length - 1; i >= startIdx; i -= 1) {
    const msg = messages[i];
    if (!isVisible(msg) || !msg.content.trim()) continue;
    const isActiveStream = streaming && i === messages.length - 1 && msg.role === 'assistant';
    const rawItems = parseMessageArtifacts(msg.content, isActiveStream);
    if (!rawItems.length) continue;

    const items = rawItems.map((item, idx) => ({
      ...item,
      id: `${i}-${idx}`,
      index: idx,
    }));
    const hasHtml = items.some((item) => item.isHtml);
    const defaultIndex = hasHtml ? items.findLastIndex((item) => item.isHtml) : items.length - 1;
    const htmlTriggerKey = hasHtml ? `${i}:${defaultIndex}` : null;
    return {
      items,
      hasHtml,
      defaultIndex,
      messageIndex: i,
      htmlTriggerKey,
    };
  }

  return EMPTY_RESULT;
}

/** 将 HTML 完整文档或片段规范化为可用于 iframe srcDoc 渲染的 HTML 文档。 */
export function buildHtmlPreviewDoc(html, { dark = false } = {}) {
  const source = String(html || '');
  if (/<(?:!doctype\s+html|html)(?:\s|>)/i.test(source)) {
    return source;
  }
  const colorScheme = dark ? 'dark' : 'light';
  const bg = dark ? '#0f1117' : '#ffffff';
  const fg = dark ? '#e5e7eb' : '#18181b';
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  :root { color-scheme: ${colorScheme}; }
  *, *::before, *::after { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 16px;
    background: ${bg};
    color: ${fg};
    font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    line-height: 1.5;
  }
</style>
</head>
<body>
${source}
</body>
</html>`;
}
