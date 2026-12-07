/**
 * 「整场 PDF 附件型」gym 的下载与取图辅助（Node 侧，依赖 Playwright page 与 poppler）。
 *
 * 拆页判定本身是纯逻辑，在 `gym-pdf-split.mjs`；这里只做三件有副作用的事：
 *   1) 用**已通过 Cloudflare 质询的 page** 下载附件 PDF（`ctx.request` 会被判自动化 403）；
 *   2) 把 PDF 落到系统临时目录、`pdftotext -layout` 取逐页文本；
 *   3) 只把目标题的页渲染成 PNG data URL 交给多模态模型。
 *
 * 仓库内绝不保存 PDF 原件或截图：临时目录用完即删。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { extractPdfText, inspectPdfPageCount, renderPdfPagesToDataUrls } from './pdf-statement.mjs';
import { log } from './util.mjs';

/**
 * 在页面上下文里用 fetch 取二进制（复用 cf_clearance 与同源网络栈）。
 * 返回 { ok, status, contentType, buffer } —— 非 PDF 时 buffer 为 null，body 前若干字节作为诊断。
 */
export async function fetchBinaryInPage(page, url) {
  const res = await page.evaluate(async (u) => {
    const r = await fetch(u, { credentials: 'include' });
    const ct = r.headers.get('content-type') || '';
    if (!r.ok) {
      const text = await r.text().catch(() => '');
      return { ok: false, status: r.status, ct, head: text.slice(0, 200) };
    }
    const buf = new Uint8Array(await r.arrayBuffer());
    const isPdf =
      /application\/pdf/i.test(ct) ||
      (buf.length >= 5 && buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46);
    if (!isPdf) {
      const head = new TextDecoder('utf-8', { fatal: false }).decode(buf.subarray(0, 4096));
      return { ok: true, status: r.status, ct, isPdf: false, head };
    }
    // 分块转 base64：单次 apply 超过 ~64K 参数会栈溢出
    let s = '';
    const CH = 0x8000;
    for (let i = 0; i < buf.length; i += CH) s += String.fromCharCode.apply(null, buf.subarray(i, i + CH));
    return { ok: true, status: r.status, ct, isPdf: true, b64: btoa(s) };
  }, url);
  if (!res?.ok) {
    throw new Error(`attachment download failed (HTTP ${res?.status ?? '?'}, ${res?.ct || 'no ctype'})`);
  }
  if (!res.isPdf) {
    const head = String(res.head || '').slice(0, 80).replace(/\s+/g, ' ');
    throw new Error(`attachment is not a PDF (${res.ct || 'unknown'}, head="${head}")`);
  }
  return Buffer.from(res.b64, 'base64');
}

/**
 * 把一个整场题册 PDF 落到临时目录并取出逐页文本。
 * 调用方负责调用返回的 cleanup()（或让进程退出时由 OS 回收临时目录）。
 */
export function openPdfWorkspace(buffer, { tag = 'gym' } = {}) {
  if (!buffer || buffer.length < 100 || buffer.subarray(0, 5).toString() !== '%PDF-') {
    throw new Error(`not a pdf (${buffer ? buffer.length : 0}B)`);
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-gym-pdf-'));
  const file = path.join(dir, `${String(tag).replace(/[^a-zA-Z0-9_-]+/g, '_')}.pdf`);
  fs.writeFileSync(file, buffer);
  let extracted;
  try {
    extracted = extractPdfText(file);
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw new Error(`pdftotext failed: ${String(e).slice(0, 120)}`);
  }
  const pageCount = inspectPdfPageCount(file) ?? extracted.pagesText.length;
  return {
    file,
    pagesText: extracted.pagesText,
    text: extracted.text,
    pageCount,
    /** 只渲染指定页区间为 PNG data URL。 */
    render(firstPage, lastPage, { maxPages = 6, dpi = 150 } = {}) {
      return renderPdfPagesToDataUrls(file, { firstPage, lastPage, maxPages, dpi });
    },
    cleanup() {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {}
    },
  };
}

/** 逐页文本的轻量日志摘要：每页前几个非空行，方便人工核对拆页结果。 */
export function summarizePages(pagesText, limit = 6) {
  return (pagesText ?? []).slice(0, limit).map((p, i) => {
    const head = String(p ?? '')
      .split('\n')
      .filter((l) => l.trim())
      .slice(0, 3)
      .map((l) => l.trim())
      .join(' | ');
    return `p${i + 1}: ${head.slice(0, 110)}`;
  });
}

export function logPdfWorkspace(tag, ws, ranges) {
  log('attachments', `${tag}: ${ws.pageCount} pages`);
  for (const [index, r] of Object.entries(ranges ?? {})) {
    log('attachments', `  ${tag} ${index} → p${r.firstPage}-${r.lastPage} 「${String(r.title).slice(0, 40)}」`);
  }
}
