'use client';

import {
  artifactDownloadName,
  buildStandaloneHtmlDoc,
  htmlDocumentTitle,
} from '@/lib/chat-html-window.mjs';
import { toast } from '@/lib/toast';

const REVOKE_DELAY_MS = 10 * 60 * 1000;

function blobUrl(doc) {
  return URL.createObjectURL(new Blob([doc], { type: 'text/html;charset=utf-8' }));
}

/** 把 AI 生成的网页放进独立浏览器窗口打开（新标签页，带 noopener）。 */
export function openArtifactWindow(html, { dark = false } = {}) {
  const doc = buildStandaloneHtmlDoc(html, { dark, title: htmlDocumentTitle(html, 'AI 生成的网页') });
  const url = blobUrl(doc);
  const win = window.open(url, '_blank');
  if (!win) {
    URL.revokeObjectURL(url);
    toast.error('新窗口被浏览器拦截，请允许本站弹出窗口后重试');
    return false;
  }
  try {
    win.opener = null;
  } catch {}
  // 文档已加载完成，URL 只需保留一段时间以便用户刷新或再次打开
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
  toast.success('已在新窗口打开网页');
  return true;
}

/** 把 AI 生成的网页下载为本地 HTML 文件（自包含，双击即可离线打开）。 */
export function downloadArtifact(html, { dark = false, fallbackName = 'ai-preview' } = {}) {
  const doc = buildStandaloneHtmlDoc(html, { dark, title: htmlDocumentTitle(html, '') });
  const url = blobUrl(doc);
  const link = document.createElement('a');
  link.href = url;
  link.download = artifactDownloadName(html, fallbackName);
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  toast.success('已下载网页文件');
}
