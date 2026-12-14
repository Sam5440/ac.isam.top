'use client';

import { useEffect } from 'react';
import katex from 'katex';
import { collectRuntimeTargets } from '@/lib/runtime-dom.mjs';

/**
 * 把 lib/render.js 输出的 `<code class="zs-math">` 惰性 token 换成真正的
 * KaTeX 标记。MutationObserver 全局监听，首次预渲染、Tab 切换等任何
 * 重新插入的节点都会被捕捉；转换幂等，失败的公式保留原文不再重试。
 */

let installed = false;

function convertIn(roots) {
  const tokens = collectRuntimeTargets(roots, 'code.zs-math');
  const fragments = new Map();
  for (const token of tokens) {
    if (token.dataset.kx || !token.isConnected) continue;
    token.dataset.kx = '1';
    const raw = token.textContent || '';
    const displayMode = token.dataset.display === '1';
    const key = (displayMode ? 'block:' : 'inline:') + raw;
    const fragment = fragments.get(key);
    if (fragment) {
      token.replaceWith(fragment.cloneNode(true));
      continue;
    }
    let tex = raw;
    if (token.dataset.display === '1' && raw.startsWith('$$') && raw.endsWith('$$')) {
      tex = raw.slice(2, raw.length - 2);
    } else if (raw.startsWith('$') && raw.endsWith('$') && raw.length > 1) {
      tex = raw.slice(1, raw.length - 1);
    }
    let html;
    try {
      html = katex.renderToString(tex, {
        displayMode,
        throwOnError: false,
        strict: false,
      });
    } catch {
      continue;
    }
    const holder = document.createElement('template');
    holder.innerHTML = html;
    if (fragments.size < 128 && html.length <= 8192) {
      fragments.set(key, holder.content);
      token.replaceWith(holder.content.cloneNode(true));
    } else {
      token.replaceWith(holder.content);
    }
  }
}

function install() {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  let queued = false;
  let pendingRoots = [];
  const sweep = (mutations) => {
    for (const mutation of mutations) {
      pendingRoots.push(...mutation.addedNodes);
    }
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      const roots = pendingRoots;
      pendingRoots = [];
      convertIn(roots);
    });
  };
  new MutationObserver(sweep).observe(document.body, {
    childList: true,
    subtree: true,
    characterData: false,
    attributes: false,
  });
}

export default function KatexRuntime() {
  useEffect(() => {
    install();
    queueMicrotask(() => convertIn([document.body]));
  }, []);
  return null;
}
