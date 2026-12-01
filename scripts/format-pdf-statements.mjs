#!/usr/bin/env node
/**
 * 批量/定向将 PDF 题面（原始 pdftotext 文本 + PDF 页面截图）通过多模态 AI
 * 整理为 Codeforces 标准格式 Markdown（含静态 `<svg>` 配图与结构化 `samples`）。
 *
 * 用法：
 *   node scripts/format-pdf-statements.mjs --stats
 *   node scripts/format-pdf-statements.mjs --only cf-gyms/104076m,cf-gyms/104076d --translate
 *   node scripts/format-pdf-statements.mjs --only cf-gyms/104076m --pdf-file /tmp/gym104076.pdf --pages 18-18 --translate
 *   node scripts/format-pdf-statements.mjs --limit 20 --concurrency 2 --translate
 *   node scripts/format-pdf-statements.mjs --only cf-gyms/104076d --force --dry-run
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import { isPdfProblem, needsPdfFormat } from '../lib/pdf-format.mjs';
import { problemFileName } from '../lib/problem-id.mjs';
import {
  formatPdfStatement,
  llmConfig,
  pdfFormatLlmConfig,
  pingLLM,
  translateStatement,
} from './lib/llm.mjs';
import {
  applyFormattedPdfToProblem,
  downloadPdfDirect,
  downloadPdfWithPage,
  extractAndRenderPdfBuffer,
} from './lib/pdf-statement.mjs';
import { loadEnv, log, pLimit, parseArgs, readJson, writeJson } from './lib/util.mjs';

loadEnv();

const ROOT = path.resolve(process.cwd());
const DATA_ROOT = path.join(ROOT, 'data');
const PLATFORMS = ['atcoder', 'codeforces', 'cf-gyms', 'nowcoder'];

const args = parseArgs(process.argv.slice(2));
const STATS_ONLY = Boolean(args.stats);
const DRY_RUN = Boolean(args.dryRun);
const FORCE = Boolean(args.force);
const DO_TRANSLATE = Boolean(args.translate);
const NO_BROWSER = Boolean(args.noBrowser);
const CONCURRENCY = Math.max(1, Number(args.concurrency ?? 2) || 2);
const LIMIT = args.limit != null ? Number(args.limit) : 0;
const PLATFORM_FILTER = args.platform
  ? new Set(String(args.platform).split(',').map((s) => s.trim()).filter(Boolean))
  : null;
const ONLY = args.only
  ? new Set(String(args.only).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean))
  : null;
const PDF_FILE = args.pdfFile ? path.resolve(String(args.pdfFile)) : null;

function parsePageRange(raw) {
  if (!raw) return null;
  const m = /^(\d+)(?:\s*[-–:]\s*(\d+))?$/.exec(String(raw).trim());
  if (!m) return null;
  const firstPage = Number(m[1]);
  const lastPage = m[2] ? Number(m[2]) : firstPage;
  return { firstPage, lastPage: Math.max(firstPage, lastPage) };
}
const PAGE_RANGE = parsePageRange(args.pages);

function loadContestsMap() {
  const map = new Map();
  for (const plat of PLATFORMS) {
    const arr = readJson(path.join(DATA_ROOT, plat, 'contests.json')) ?? [];
    for (const c of arr) map.set(`${plat}:${c.id}`, c.title || '');
  }
  return map;
}

function collectPdfProblems() {
  const out = [];
  for (const platform of PLATFORMS) {
    if (PLATFORM_FILTER && !PLATFORM_FILTER.has(platform)) continue;
    const dir = path.join(DATA_ROOT, platform, 'problems');
    let files = [];
    try {
      files = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const f of files) {
      if (!f.endsWith('.json') || f.startsWith('.')) continue;
      const file = path.join(dir, f);
      const data = readJson(file);
      if (!data?.id || !isPdfProblem(data)) continue;
      const key = `${platform}/${String(data.id).toLowerCase()}`;
      if (ONLY && !ONLY.has(key) && !ONLY.has(String(data.id).toLowerCase())) continue;
      out.push({ platform, file, data });
    }
  }
  out.sort(
    (a, b) =>
      String(b.data.contestId).localeCompare(String(a.data.contestId), undefined, { numeric: true }) ||
      String(a.data.id).localeCompare(String(b.data.id), undefined, { numeric: true }),
  );
  return out;
}

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function openCfBrowserPage() {
  const { chromium } = await import('playwright');
  const userDataDir = process.env.CFG_BROWSER_DIR || path.join(ROOT, '.cache', 'cf-gyms-browser');
  const headless = process.env.CF_HEADLESS !== '0';
  fs.mkdirSync(userDataDir, { recursive: true });
  const ctx = await chromium.launchPersistentContext(userDataDir, {
    headless,
    userAgent: UA,
    viewport: { width: 1366, height: 900 },
    locale: 'en-US',
    timezoneId: 'UTC',
    args: ['--disable-blink-features=AutomationControlled'],
  });
  const page = await ctx.newPage();
  return { ctx, page };
}

async function resolveCfPage(page, url) {
  await page.goto(url, { timeout: 45000, waitUntil: 'domcontentloaded' }).catch(() => {});
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const html = await page.content().catch(() => '');
    if (!/Just a moment|cf-challenge/i.test(html)) break;
    await page.waitForTimeout(2000);
  }
}

async function main() {
  const all = collectPdfProblems();
  const formattedCount = all.filter((x) => Boolean(x.data.pdfFormattedAt)).length;
  const pending = all.filter((x) => (FORCE ? !x.data.reuseOf : needsPdfFormat(x.data)));
  const svgCount = all.filter((x) => /<svg\b/i.test(String(x.data.statementMd || ''))).length;
  const withSamples = all.filter((x) => (x.data.samples?.length ?? 0) > 0).length;

  console.log(
    JSON.stringify(
      {
        totalPdf: all.length,
        formatted: formattedCount,
        pending: pending.length,
        withSvg: svgCount,
        withSamples,
      },
      null,
      2,
    ),
  );
  if (STATS_ONLY) return;

  const queue = LIMIT > 0 ? pending.slice(0, LIMIT) : pending;
  if (!queue.length) {
    log('pdf-format', '没有待整理的 PDF 题面');
    return;
  }

  const pdfCfg = pdfFormatLlmConfig();
  if (!pdfCfg) {
    throw new Error('未配置 PDF_FORMAT_BASE_URL / TRANSLATE_BASE_URL 或 API Key');
  }
  const transCfg = DO_TRANSLATE ? llmConfig() : null;
  if (DO_TRANSLATE && !transCfg) {
    throw new Error('已传 --translate，但未配置 TRANSLATE_BASE_URL / TRANSLATE_API_KEY');
  }

  log('pdf-format', `队列 ${queue.length} 题（模型 ${pdfCfg.model}，并发 ${CONCURRENCY}${DRY_RUN ? '，DRY-RUN' : ''}）`);
  await pingLLM({ ...pdfCfg, task: '探活', target: 'pdf-format' });

  const contestTitles = loadContestsMap();
  const localPdfBuf = PDF_FILE ? fs.readFileSync(PDF_FILE) : null;

  let browserSession = null;
  let browserChain = Promise.resolve();
  let cfWarmupDone = false;

  const fetchPdfBuffer = async (prob) => {
    if (localPdfBuf) return localPdfBuf;
    if (!prob.statementPdf) return null;
    const direct = await downloadPdfDirect(prob.statementPdf);
    if (direct) return direct;
    if (NO_BROWSER) return null;
    const task = browserChain.then(async () => {
      try {
        if (!browserSession) browserSession = await openCfBrowserPage();
        if (!cfWarmupDone && /^https:\/\/codeforces\.com/i.test(prob.statementPdf)) {
          await resolveCfPage(browserSession.page, `https://codeforces.com/gym/${prob.contestId}`);
          cfWarmupDone = true;
        }
        return await downloadPdfWithPage(browserSession.page, prob.statementPdf, {
          contestId: prob.contestId,
          index: prob.index,
        });
      } catch (e) {
        log('pdf-format', `⚠ ${prob.id} 浏览器取 PDF 失败（降级纯文本）：${String(e?.message || e).slice(0, 100)}`);
        return null;
      }
    });
    browserChain = task.catch(() => null);
    return task;
  };

  const limit = pLimit(CONCURRENCY);
  let ok = 0;
  let failed = 0;
  try {
    await Promise.all(
      queue.map(({ platform, file, data }) =>
        limit(async () => {
          const id = data.id;
          try {
            const rawText = data.pdfRawStatementMd || data.statementMd || '';
            let scopedText = rawText;
            let pageImages = [];
            const buf = await fetchPdfBuffer(data);
            if (buf) {
              const extracted = extractAndRenderPdfBuffer(buf, {
                pid: id,
                index: data.index || '',
                title: data.title || '',
                maxPages: 6,
                pageRange: PAGE_RANGE,
              });
              if (extracted.scopedText) scopedText = extracted.scopedText;
              pageImages = extracted.pageImages;
            }
            if (!scopedText && !pageImages.length) {
              throw new Error('无可用 PDF 文本或截图');
            }

            const formatted = await formatPdfStatement(
              { ...pdfCfg, task: 'PDF整理', target: `${platform}/${id}` },
              {
                title: data.title || '',
                index: data.index || '',
                contestTitle: contestTitles.get(`${platform}:${data.contestId}`) || '',
                rawText: scopedText,
                pageImages,
                prevStatementMd: rawText,
              },
            );

            let updated = applyFormattedPdfToProblem(data, formatted, {
              rawText,
              model: pdfCfg.model,
              imageCount: pageImages.length,
              resetTranslation: DO_TRANSLATE || !data.statementZhMd,
            });

            if (DO_TRANSLATE && transCfg) {
              const zh = await translateStatement(
                { ...transCfg, task: '题面', target: `${platform}/${id}` },
                { title: updated.title || '', statementMd: updated.statementMd },
              );
              updated = {
                ...updated,
                titleZh: zh.titleZh,
                statementZhMd: zh.bodyZh,
                translatedAt: new Date().toISOString(),
                translateModel: transCfg.model,
              };
            }

            const svgMatches = (updated.statementMd.match(/<svg\b/gi) || []).length;
            if (DRY_RUN) {
              log(
                'pdf-format',
                `[dry-run] ${platform}/${id}: images=${pageImages.length}, samples=${updated.samples.length}, svgs=${svgMatches}, len=${updated.statementMd.length}`,
              );
              console.log(updated.statementMd.slice(0, 600));
            } else {
              const latest = readJson(file) ?? data;
              writeJson(file, { ...latest, ...updated });
              log(
                'pdf-format',
                `✓ ${platform}/${id}: images=${pageImages.length}, samples=${updated.samples.length}, svgs=${svgMatches}${DO_TRANSLATE ? ', translated' : ''}`,
              );
            }
            ok++;
          } catch (e) {
            failed++;
            log('pdf-format', `✗ ${platform}/${id} — ${e.message}`);
          }
        }),
      ),
    );
  } finally {
    if (browserSession) {
      await browserSession.ctx.close().catch(() => {});
    }
  }

  log('pdf-format', `结束：成功 ${ok} / 失败 ${failed}`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
