/**
 * Node 侧 PDF 题面取字、渲染页面截图（供多模态 AI 整理）与下载辅助工具。
 *
 * 所有临时 PDF 与 PNG 均只落系统临时目录（os.tmpdir()），处理完立即删除，
 * 仓库内绝不保存 PDF 原件或光栅截图。
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { locateProblemPages } from '../../lib/pdf-format.mjs';
import { log } from './util.mjs';

const nowIso = () => new Date().toISOString();

const MAX_IMAGE_BYTES = 1500 * 1024; // 单页 PNG 超过 1.5MB 时降 DPI 重渲染，控制请求体体积

function cleanExtractedText(raw) {
  return String(raw ?? '')
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim();
}

/** 调用 `pdftotext -layout` 提取 PDF 文本与按页切分数组。 */
export function extractPdfText(pdfPath) {
  const raw = execFileSync('pdftotext', ['-layout', pdfPath, '-'], {
    maxBuffer: 64 * 1024 * 1024,
  }).toString('utf8');
  const pagesText = raw.split('\f').map((p) => cleanExtractedText(p));
  while (pagesText.length > 1 && !pagesText[pagesText.length - 1]) pagesText.pop();
  return {
    text: cleanExtractedText(raw.replace(/\f/g, '\n\n')),
    pagesText,
  };
}

/** 调用 `pdfinfo` 读取 PDF 总页数，失败返回 null。 */
export function inspectPdfPageCount(pdfPath) {
  try {
    const out = execFileSync('pdfinfo', [pdfPath], { maxBuffer: 4 * 1024 * 1024 }).toString('utf8');
    const m = /^Pages:\s*(\d+)/m.exec(out);
    return m ? Number(m[1]) : null;
  } catch {
    return null;
  }
}

/** 将指定页区间渲染为 `data:image/png;base64,...` 数组（自动清理临时文件）。 */
export function renderPdfPagesToDataUrls(
  pdfPath,
  { firstPage = 1, lastPage = null, maxPages = 8, dpi = 150 } = {},
) {
  const f = Math.max(1, Number(firstPage) || 1);
  const cap = Math.max(1, Number(maxPages) || 8);
  const l = lastPage ? Math.max(f, Math.min(Number(lastPage), f + cap - 1)) : f + cap - 1;
  const imgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-pdf-pages-'));

  const renderAt = (resolution) => {
    for (const name of fs.readdirSync(imgDir)) fs.unlinkSync(path.join(imgDir, name));
    const prefix = path.join(imgDir, 'page');
    execFileSync(
      'pdftoppm',
      ['-png', '-r', String(resolution), '-f', String(f), '-l', String(l), pdfPath, prefix],
      { maxBuffer: 64 * 1024 * 1024 },
    );
    return fs
      .readdirSync(imgDir)
      .filter((n) => n.endsWith('.png'))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .map((n) => path.join(imgDir, n));
  };

  try {
    let files = renderAt(dpi);
    const tooBig = files.some((file) => fs.statSync(file).size > MAX_IMAGE_BYTES);
    if (tooBig && dpi > 100) {
      files = renderAt(100);
    }
    return files.map((file) => `data:image/png;base64,${fs.readFileSync(file).toString('base64')}`);
  } finally {
    fs.rmSync(imgDir, { recursive: true, force: true });
  }
}

/**
 * 从 PDF Buffer 一次性提取文本并渲染相关页面 PNG data URL。
 * 全程只在系统临时目录操作，完成后立即删除临时文件。
 */
export function extractAndRenderPdfBuffer(
  buf,
  { pid = 'problem', index = '', title = '', maxPages = 6, dpi = 150, pageRange = null } = {},
) {
  if (!buf || buf.length < 100 || buf.subarray(0, 5).toString() !== '%PDF-') {
    throw new Error(`not a pdf (${buf ? buf.length : 0}B)`);
  }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-pdf-work-'));
  const abs = path.join(tmpDir, `${String(pid).replace(/[^a-zA-Z0-9_-]+/g, '_')}.pdf`);
  try {
    fs.writeFileSync(abs, buf);
    let rawText = '';
    let pagesText = [];
    try {
      const extracted = extractPdfText(abs);
      rawText = extracted.text;
      pagesText = extracted.pagesText;
    } catch (e) {
      log('pdf', `pdftotext failed (${pid}): ${String(e).slice(0, 120)}`);
    }
    const pageCount = inspectPdfPageCount(abs) ?? (pagesText.length || 1);
    const range = pageRange
      ? {
          firstPage: Math.max(1, Number(pageRange.firstPage) || 1),
          lastPage: Math.min(pageCount, Math.max(1, Number(pageRange.lastPage) || pageCount)),
        }
      : locateProblemPages(pagesText.length ? pagesText : Array(pageCount).fill(''), {
          index,
          title,
          maxPages,
        });

    let pageImages = [];
    try {
      pageImages = renderPdfPagesToDataUrls(abs, {
        firstPage: range.firstPage,
        lastPage: range.lastPage,
        maxPages,
        dpi,
      });
    } catch (e) {
      log('pdf', `pdftoppm failed (${pid}): ${String(e).slice(0, 120)}`);
    }

    // 如果只截取了整场 PDF 的部分页面，把对应页面的提取文本也附给模型，减少上下文干扰
    let scopedText = rawText;
    if (pagesText.length > maxPages && range.firstPage <= pagesText.length) {
      const slice = pagesText.slice(range.firstPage - 1, range.lastPage).filter(Boolean).join('\n\n');
      if (slice.trim().length >= 80) scopedText = slice;
    }

    return {
      rawText,
      scopedText,
      pageImages,
      pageCount,
      pageRange: range,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/** 尝试直接 HTTP 拉取 PDF（非 Cloudflare 拦截的场景可零浏览器开销直接成功）。 */
export async function downloadPdfDirect(url, timeoutMs = 30000) {
  if (!url) return null;
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
    });
    if (!res.ok) return null;
    const ct = String(res.headers.get('content-type') || '');
    const buf = Buffer.from(await res.arrayBuffer());
    if ((/application\/pdf/i.test(ct) || buf.subarray(0, 5).toString() === '%PDF-') && buf.length >= 1000) {
      return buf;
    }
    return null;
  } catch {
    return null;
  }
}

async function fetchBufferInPage(page, targetUrl) {
  const res = await page.evaluate(async (u) => {
    const r = await fetch(u, { credentials: 'include' });
    const ct = r.headers.get('content-type') || '';
    if (!r.ok) return { ok: false, status: r.status, ct };
    const buf = new Uint8Array(await r.arrayBuffer());
    const isPdf =
      /application\/pdf/i.test(ct) ||
      (buf.length >= 5 && buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46 && buf[4] === 0x2d);
    if (!isPdf) {
      const html = new TextDecoder('utf-8', { fatal: false }).decode(buf.subarray(0, 262144));
      return { ok: true, isPdf: false, ct, html };
    }
    let s = '';
    const CH = 0x8000;
    for (let i = 0; i < buf.length; i += CH) s += String.fromCharCode.apply(null, buf.subarray(i, i + CH));
    return { ok: true, isPdf: true, ct, b64: btoa(s) };
  }, targetUrl);
  return res;
}

/**
 * 借助已通过 Cloudflare 质询的 Playwright page 下载 PDF。
 * 兼容两类地址：
 *  - 直接返回 PDF 的 `/gym/<id>/problem/<index>`
 *  - 整场附件列表页 `/gym/<id>/attachments`（先试单题 PDF 路由，再从附件页提取 `.pdf` 链接）
 */
export async function downloadPdfWithPage(page, url, { contestId = '', index = '' } = {}) {
  const direct = await fetchBufferInPage(page, url);
  if (direct?.ok && direct.isPdf && direct.b64) {
    return Buffer.from(direct.b64, 'base64');
  }

  // 若给定的是 /attachments 页，先尝试单题路由与附件页内的 .pdf 链接
  const candidates = [];
  if (contestId && index) {
    candidates.push(`https://codeforces.com/gym/${contestId}/problem/${index}`);
  }
  if (direct?.ok && !direct.isPdf && direct.html) {
    const anchors = [
      ...direct.html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi),
    ]
      .map((m) => ({ href: m[1], text: m[2].replace(/<[^>]+>/g, ' ').trim() }))
      .filter((item) => /\.pdf(?:[?#]|$)/i.test(item.href) || /\/attachments\/download\//i.test(item.href));
    anchors.sort((a, b) => {
      const score = (item) => {
        const u = `${item.href} ${item.text}`;
        let s = 0;
        if (/statement|problem|contest/i.test(u)) s -= 10;
        if (/\ben\b|english/i.test(u)) s -= 5;
        if (/tutorial|editorial|solution/i.test(u)) s += 20;
        return s;
      };
      return score(a) - score(b);
    });
    for (const item of anchors) {
      try {
        candidates.push(new URL(item.href, url).href);
      } catch {}
    }
  }

  for (const cand of [...new Set(candidates)]) {
    if (cand === url) continue;
    try {
      const r = await fetchBufferInPage(page, cand);
      if (r?.ok && r.isPdf && r.b64) {
        return Buffer.from(r.b64, 'base64');
      }
    } catch {}
  }
  throw new Error(`pdf not available at ${url}`);
}

/** 将 AI 整理结果合并回题目记录对象。 */
export function applyFormattedPdfToProblem(
  problem,
  formatted,
  { rawText = '', model = '', imageCount = 0, resetTranslation = true } = {},
) {
  const prevRaw = problem.pdfRawStatementMd || rawText || problem.statementMd || null;
  const next = {
    ...problem,
    title: problem.title || formatted.title || null,
    timeLimitMs: formatted.timeLimitMs ?? problem.timeLimitMs ?? null,
    memoryLimitMb: formatted.memoryLimitMb ?? problem.memoryLimitMb ?? null,
    statementMd: formatted.statementMd,
    samples: Array.isArray(formatted.samples) && formatted.samples.length ? formatted.samples : (problem.samples ?? []),
    pdfRawStatementMd: prevRaw,
    pdfFormattedAt: nowIso(),
    pdfFormatModel: model || null,
    pdfFormatImages: imageCount,
  };
  if (resetTranslation) {
    next.statementZhMd = null;
    next.translatedAt = null;
    next.translateModel = null;
  }
  return next;
}
