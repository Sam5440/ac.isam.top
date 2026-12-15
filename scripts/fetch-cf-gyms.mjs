#!/usr/bin/env node
/**
 * Codeforces gyms 全量抓取（data/cf-gyms 板块，与牛客/AtCoder/codeforces 平级）。
 *
 * 完整性契约（零缺漏的四层保障）：
 *  1) 列表全扫：/gyms/page/1..lastPage 全部解析入库（listed=true，新→旧倒序）；
 *  2) ID 区间补扫：gym ID 自 100001 连续编号，对 [100001, 列表最大ID+25] 全区间逐 ID
 *     探测，未列入列表但可访问的隐藏 gym 同样入库（listed=false），404 记入
 *     deletedIds —— 不存在"漏探"的区间；
 *  3) 题面零缺漏：每场比赛以 gym 页上的题目链接为权威集合（与历史已知集合取并集，
 *     页面抖动也不会丢题），逐题抓取题面；任何失败进入 .attempts.json 重试账本
 *     （连续 4 次失败跳过，跨 run 保留）；
 *  4) verify 把一切缺失/受限/空场枚举出来并以退出码 1 告警 —— 缺漏永远可见，不静默。
 *
 * 用法：
 *   node scripts/fetch-cf-gyms.mjs                    # 增量（默认）：列表前3页新赛+ID补扫+题面回填(38min预算)
 *   --mode full          全量：列表全扫 + ID 全区间补扫 + 全部题面
 *   --mode problems      只跑题面 + 每轮推进 200 个老 ID 补扫（面板长跑用；不碰列表页质询）
 *   --mode verify        完整性校验（缺漏退出码 1；--repair 顺带回填后复验）
 *   --mode status        打印进度统计（JSON）
 *   --mode attachments   整场 PDF 附件型 gym 定向回填（下载题册 → 按题号拆页 → 多模态
 *                        整理 → 翻译）；队列来自 --only-gym 或 attempts 的
 *                        attachments-only 记录，已有 statementMd 的题跳过（幂等）；
 *                        此模式下 --max-problem-pages 表示「本次最多处理 N 道题」（试跑用）
 *
 * 拉取准入（两条业务规则，判定持久化在 contests.json 的 pullDecision / reuseOf）：
 *   1) 题名唯一命中站内 codeforces 题库的题目 → 只存 reuseOf 存根复用原题，不重复拉题面；
 *   2) gym 官方发起（contest.list 的 kind 命中 Official 系、Championship、Opencup）
 *      或 任一题 standings 通过人数 > 100，二者都不满足的场次不拉题面。
 *
 *   --limit-gyms N       题面阶段最多处理 N 场
 *   --only-gym A[,B]     只处理指定 gym（诊断/定向回填）
 *   --shard i/n          只处理队列里第 i 片（按排队下标取模，题量均衡；附件模式
 *                        分片并行用，每片独立 CFG_BROWSER_DIR / CFG_LIVE_FILE）
 *   --max-problem-pages N  本次最多抓 N 个题面页
 *   --minutes N          题面阶段时间预算（分钟，到点存档退出，续跑无缝）
 *   --concurrency N      并发页数（默认 1：CF 对同 IP 并发请求会挂起响应，
 *                        实测 c=3 每题要 2 分钟拿空壳，c=1 反而 ~12s/页）
 *   --listing-pages N    列表扫描页数上限（full 默认全部）
 *   --sweep-limit N      本次 ID 探测上限（增量默认 300，full 默认不限）
 *   --title-match REGEX  只处理标题命中该正则（不区分大小写）的 gym，并跳过准入规则 2
 *                        （standings 通过数）判定；判定不落盘，只对本次运行生效
 *   --cn-xcpc [TIER]     只处理「中国 XCPC」场次（复用 lib/cn-xcpc.mjs 的三级判定），
 *                        并跳过准入规则 2。不带值 = core+provincial（校赛不算 XCPC）；
 *                        可指定 core / provincial / school / all。与 --title-match 可组合
 *                        （两者都要满足）；通常配合 --since 收窄年份窗口
 *   --exclude-title-match REGEX  从队列/verify 中排除标题命中该正则的 gym（可与
 *                        --title-match / --since 组合）；单独使用时不影响准入规则 2
 *   --since DATE         排除开始时间早于 DATE（YYYY-MM-DD 或 ISO 8601）的 gym；
 *                        无 startTime 的隐藏 gym 保留
 *   --no-sweep           跳过 sweepIds()（ID 区间补扫），定向长跑时省掉探测预算
 *   --fast-problems      题面页在同源上下文里用页面内 fetch 直接取 HTML（复用 cf_clearance），
 *                        仍走全局限速；质询/空壳/解析失败自动回退 nav()；gym 页与 standings 不变
 *   --login              允许用 CF_HANDLE/CF_PASSWORD 环境变量登录（受限 gym 兜底）
 *   --no-pdf-format      PDF 题面不调用多模态模型整理（只存 pdftotext 原文）
 *   --no-translate       attachments 模式不翻译（只整理入库）
 *   --recheck-pages      attachments 模式重做「记录的页区间与当前拆页结果不一致」的题
 *                        （拆页规则修正后回填旧数据用）
 *   --dry-run            打印将要执行的计划，不抓取
 *
 * 凭据只经环境变量/Secrets 传入，绝不写入任何文件。
 * Cloudflare 质询：持久化浏览器上下文（cf_clearance 复用）+ 质询耐心等待 +
 * 有头模式（CF_HEADLESS=0，CI 走 xvfb-run）通过率最高。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { execFileSync } from 'node:child_process';

import { loadHtml } from './lib/html2md.mjs';
import { parseCfProblemsPage } from './lib/cf.mjs';
import { formatPdfStatement, llmConfig, pdfFormatLlmConfig, translateStatement } from './lib/llm.mjs';
import {
  applyFormattedPdfToProblem,
  downloadPdfDirect,
  downloadPdfWithPage,
  extractAndRenderPdfBuffer,
} from './lib/pdf-statement.mjs';
import { fetchBinaryInPage, logPdfWorkspace, openPdfWorkspace } from './lib/gym-attachments.mjs';
import { locateProblemRanges, pdfUrlWithPageRange, pickStatementPdf } from './lib/gym-pdf-split.mjs';
import { detectSourceLanguage, NO_TRANSLATION_MODEL, OFFICIAL_SOURCE_MODEL } from '../lib/zh-source.mjs';
import { sanitizeProblemId } from '../lib/problem-id.mjs';
import { parseCfDate, resolveGymApiStartTime } from '../lib/cf-gym-time.mjs';
import { buildGymMatcher, isMatchedGym, sortGymJobs } from '../lib/cf-gym-match.mjs';
import { mergeContestLists } from './lib/contest-merge.mjs';
import { saveContests, loadContests, loadProblem, saveProblem, problemComplete } from './lib/store.mjs';
import { sleep, rnd, readJson, writeJson, parseArgs, loadEnv, log } from './lib/util.mjs';

loadEnv();

const CF = 'https://codeforces.com';
const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const PLATFORM = 'cf-gyms';
const DATA = path.join(process.cwd(), 'data', PLATFORM);
const STATE_FILE = path.join(DATA, '.fetch-state.json'); // 机器本地运行统计（gitignore）
const SWEEP_FILE = path.join(DATA, 'sweep-state.json'); // 提交入库：ID 补扫游标与已删清单（CI 续扫依赖）
const ATTEMPTS_FILE = path.join(DATA, '.attempts.json');
const BROWSER_DIR = process.env.CFG_BROWSER_DIR || path.join(process.cwd(), '.cache', 'cf-gyms-browser');
// 实时进度快照（网页监控用；多 worker 各写各的，互不覆盖）
const LIVE_FILE = process.env.CFG_LIVE_FILE || path.join(DATA, '.live.json');

const MAX_ATTEMPTS = 4; // 同一 URL 连续失败上限（跨 run 记账）
const CHALLENGE_TIMEOUT_MS = 8 * 60 * 1000; // 单次导航的质询解决总时限
const NAV_HTTP_TIMEOUT_MS = 60000;

const args = parseArgs(process.argv.slice(2));
const MODE = args.mode || 'incremental';

/** 解析 `--shard i/n`（1-based）；非法值返回 null（不分片）。 */
function parseShard(v) {
  if (!v || v === true) return null;
  const m = /^(\d+)\s*\/\s*(\d+)$/.exec(String(v).trim());
  if (!m) return null;
  const part = Number(m[1]);
  const total = Number(m[2]);
  if (!(part >= 1 && total >= 1 && part <= total)) return null;
  return { part, total };
}

// 标题/年份/地区过滤（--title-match / --exclude-title-match / --since / --cn-xcpc）：
// 仅显式传参时启用；不传时 gymMatcher=null，后续所有分支走原逻辑（行为不变）。
let gymMatcher = null;
if (
  args.titleMatch != null ||
  args.excludeTitleMatch != null ||
  args.since != null ||
  args.cnXcpc != null
) {
  try {
    gymMatcher = buildGymMatcher({
      titlePattern: args.titleMatch ?? null,
      excludePattern: args.excludeTitleMatch ?? null,
      since: args.since ?? null,
      cnXcpc: args.cnXcpc ?? null,
    });
  } catch (e) {
    log('cf-gyms', `FATAL: ${e.message}`);
    process.exit(2);
  }
}
// include 过滤（--title-match / --cn-xcpc）才覆盖准入规则 2；单纯的
// --exclude-title-match / --since 只是缩小集合，不能顺带放宽 standings 判定。
const includeFilter = Boolean(gymMatcher?.regex || gymMatcher?.cnXcpcTier);
const skipSweep = Boolean(args.noSweep);
// 题面快速路径（APIRequestContext 直接取 HTML）；CF_PAGE_DEBUG=1 时逐页打印耗时/结果，
// 供 nav vs 快速路径的对照实验统计（正常日志不受影响）。
const useFastProblems = Boolean(args.fastProblems);
const PAGE_DEBUG = process.env.CF_PAGE_DEBUG === '1';

/* ---------------- 状态与账本 ---------------- */

function loadState() {
  const s = readJson(STATE_FILE) ?? {};
  s.listingPageCount ??= 0;
  s.lastFullListingAt ??= null;
  s.stats ??= { runs: 0, problemsFetched: 0, gymsFetched: 0 };
  return s;
}
const state = loadState();
const saveState = () => writeJson(STATE_FILE, state);

// ID 补扫游标与已删清单入库（CI 全新 checkout 也能续扫，不会重复探测已删 ID）
const sweepState = readJson(SWEEP_FILE) ?? { sweptMaxId: 0, deletedIds: [] };
sweepState.sweptMaxId ??= 0;
sweepState.deletedIds ??= [];
const saveSweep = () => writeJson(SWEEP_FILE, sweepState);

let attempts = readJson(ATTEMPTS_FILE) ?? {};
let attemptsDirty = false;
// 并发分片共享同一份 .attempts.json：内存里只记录「本进程动过的键」，
// 落盘时以磁盘为准做增量合并，避免后写的分片把别的分片刚记下的失败覆盖掉。
const attemptsTouched = new Set();
const attemptsDeleted = new Set();
const fail = (key, err, opts = {}) => {
  const a = attempts[key] ?? { fails: 0 };
  // final: 结果不会随重试改变的失败（如整场附件型/登录墙题面），一次即记满，
  // 免得多轮重试把预算烧在同一批不可得的题上（4 次 × 1258 题 ≈ 5 小时）。
  a.fails = opts.final ? Math.max(a.fails + 1, MAX_ATTEMPTS) : a.fails + 1;
  a.lastError = String(err).slice(0, 200);
  a.updatedAt = new Date().toISOString();
  attempts[key] = a;
  attemptsTouched.add(key);
  attemptsDeleted.delete(key);
  attemptsDirty = true;
};
const succeed = (key) => {
  if (attempts[key]) {
    delete attempts[key];
    attemptsDeleted.add(key);
    attemptsTouched.delete(key);
    attemptsDirty = true;
  }
};
const exhausted = (key) => (attempts[key]?.fails ?? 0) >= MAX_ATTEMPTS;
/**
 * 清理「已经拿到题面」的 attachments-only 重试账本。
 * 附件模式跑完后必须调用，否则这些记录会永久留在 .attempts.json 里，让日志/统计
 * 一直显示「还有 N 题待抓」。只删 attachments-only 记录，别的失败原因（质询/解析）
 * 保持原样。并发长跑进程可能用它内存里的旧快照覆盖文件，下一轮载入时会再清一次，
 * 所以这里允许重复执行（幂等）。
 */
function pruneCompletedAttempts() {
  let removed = 0;
  for (const key of Object.keys(attempts)) {
    const rec = attempts[key];
    if (!/attachments-only/.test(rec?.lastError ?? '')) continue;
    const m = /^\/gym\/(\d+)\/problem\/(.+)$/.exec(key);
    if (!m) continue;
    if (!problemComplete(PLATFORM, problemId(m[1], m[2]))) continue;
    delete attempts[key];
    attemptsDeleted.add(key);
    attemptsTouched.delete(key);
    removed++;
  }
  if (removed) {
    attemptsDirty = true;
    saveAttempts();
    log('attachments', `已清理 ${removed} 条已完成题目的重试记录`);
  }
  return removed;
}
const saveAttempts = () => {
  if (!attemptsDirty) return;
  // read-modify-write：先读磁盘最新快照，只应用本进程的「新增/更新」与「删除」。
  // 三个分片并行时，彼此完成的题（succeed）与失败记录都能保留，不会互相覆盖。
  let disk = {};
  try {
    disk = readJson(ATTEMPTS_FILE) ?? {};
  } catch {
    disk = {};
  }
  for (const key of attemptsDeleted) delete disk[key];
  for (const key of attemptsTouched) if (attempts[key]) disk[key] = attempts[key];
  writeJson(ATTEMPTS_FILE, disk);
  attempts = disk;
  attemptsTouched.clear();
  attemptsDeleted.clear();
  attemptsDirty = false;
};

/* ---------------- 比赛条目（内存缓存 + 批量落盘） ---------------- */

let contestsCache = null;
const contests = () => (contestsCache ??= loadContests(PLATFORM));
/**
 * 落盘内存缓存。
 *
 * **必须与磁盘做读-改-写合并**：长跑进程与附件模式分片是不同进程，各自持有一份
 * 内存快照；直接整表覆盖会让后写的一方抹掉对方新发现的题库（实测 104633/104875/
 * 104797 等 8 场的 `problems` 被长跑进程的旧快照写回 `[]`，题面文件还在但索引里
 * 找不到）。合并口径见 scripts/lib/contest-merge.mjs（纯函数 + 单测）。
 */
const flushContests = () => {
  if (!contestsCache) return;
  const merged = mergeContestLists(contestsCache, loadContests(PLATFORM));
  contestsCache = merged;
  saveContests(PLATFORM, merged);
};
const contestById = (id) => contests().find((c) => String(c.id) === String(id));

/** 乐观合并一条比赛记录：null/undefined 字段不覆盖已有值；status 只允许向前演进。 */
const STATUS_RANK = { unknown: 0, upcoming: 1, running: 2, finished: 3, empty: 3, 'no-problems-visible': 3, restricted: 4, deleted: 4, ok: 3 };
function upsertGym(meta) {
  const list = contests();
  const i = list.findIndex((c) => String(c.id) === String(meta.id));
  if (i < 0) {
    list.push({
      id: meta.id,
      platform: PLATFORM,
      title: meta.title ?? null,
      startTime: meta.startTime ?? null,
      durationSeconds: meta.durationSeconds ?? null,
      ratedRange: null,
      url: `${CF}/gym/${meta.id}`,
      problems: meta.problems ?? [],
      titleZh: null,
      gymStatus: meta.gymStatus ?? 'unknown',
      season: meta.season ?? null,
      contestType: meta.contestType ?? null,
      listed: meta.listed ?? false,
    });
    return list[list.length - 1];
  }
  const cur = list[i];
  for (const [k, v] of Object.entries(meta)) {
    if (v == null) continue;
    if (k === 'problems') {
      // 权威集合与历史集合取并集（页面抖动不丢题）
      cur.problems = [...new Set([...(v ?? []), ...cur.problems])];
    } else if (k === 'gymStatus') {
      if ((STATUS_RANK[v] ?? 0) >= (STATUS_RANK[cur.gymStatus] ?? 0)) cur.gymStatus = v;
    } else {
      cur[k] = v;
    }
  }
  return cur;
}

/* ---------------- 浏览器与导航 ---------------- */

let ctx = null;
let pages = [];
let lastNavAt = 0;
let navChain = Promise.resolve();
let loginDone = false;
let loginTried = false;
let stopping = false;

/* ---------------- 实时进度快照（网页监控用） ---------------- */

const liveWorkers = new Map();
let liveTimer = null;
function writeLive() {
  if (liveTimer) return;
  liveTimer = setTimeout(() => {
    liveTimer = null;
    try {
      fs.writeFileSync(
        LIVE_FILE,
        JSON.stringify({
          pid: process.pid,
          platform: PLATFORM,
          mode: MODE,
          updatedAt: new Date().toISOString(),
          workers: [...liveWorkers.values()],
        }),
      );
    } catch {}
  }, 600);
}
function liveSet(wid, patch) {
  liveWorkers.set(wid, { ...(liveWorkers.get(wid) ?? { wid }), ...patch });
  writeLive();
}

// 默认 1：实测 CF 对同 IP 的并发导航会挂起响应（content 停在 841B 空壳），
// c=3 吞吐反而只有 c=1 的 1/5。多开标签页留作应急，不设为默认。
const concurrency = Math.max(1, Math.min(4, Number(args.concurrency ?? 1)));

// 自适应限速：遇 Cloudflare 挑战拉慢 pace（×1.4，上限 ×4），10 分钟无挑战逐次衰减回 1。
// 长跑（24h 级）下风暴是频率相关的，宁可慢一点也不能连续触发质询。
let paceMultiplier = 1;
let lastChallengeAt = 0;
// 风暴熔断：10min 窗口内**不同 URL** 各出 1 次质询 → 全局冷却 10-20 min；
// 同一 URL 反复质询只记账跳过（见 nav），不拖垮整条管线。
let stormStreak = 0;
let cooldownsThisRun = 0;
let stormEvents = []; // 90s 冷却/challenge-stuck 事件 { at, url }

function noteStorm(url) {
  stormEvents.push({ at: Date.now(), url });
  stormEvents = stormEvents.filter((e) => Date.now() - e.at < 10 * 60 * 1000);
}
const stormUrls = () => new Set(stormEvents.map((e) => e.url));
const urlStormCount = (url) => stormEvents.filter((e) => e.url === url).length;

async function globalStormBreak() {
  stormEvents = [];
  cooldownsThisRun++;
  // 冷却收紧为 5-10min：profile 不再销毁， clearance 还在，短冷即可恢复试探；
  // 「IP 被盯死要静默 20min+」只发生在无 clearance 的新会话场景。
  const waitMs = rnd(5, 10) * 60000;
  log('cf-gyms', `storm breaker #${cooldownsThisRun}: 全局冷却 ${Math.round(waitMs / 60000)}min 并重建会话`);
  await ctx?.close().catch(() => {});
  ctx = null;
  pages = [];
  if (cooldownsThisRun >= 2 && process.env.CFG_REBUILD_PROFILE === '1') {
    // 默认不重建：profile 里的 cf_clearance 是穿过质询的唯一凭据，
    // 删掉后要从零重过质询（实测新 profile 需 ~3.5min 且可能失败）。
    try {
      fs.rmSync(BROWSER_DIR, { recursive: true, force: true });
      log('cf-gyms', 'browser profile rebuilt (fresh fingerprint)');
    } catch {}
  }
  for (const waited = Date.now(); Date.now() - waited < waitMs; ) {
    if (stopping) return;
    await sleep(Math.min(30000, waitMs - (Date.now() - waited)));
  }
  await ensureBrowser();
  while (pages.length < concurrency) pages.push(await newPage());
}

async function pace() {
  if (lastChallengeAt && Date.now() - lastChallengeAt > 10 * 60 * 1000) {
    paceMultiplier = Math.max(1, paceMultiplier * 0.85);
    if (paceMultiplier <= 1.01) lastChallengeAt = 0;
  }
  // 全局门控：每 gap 放行一次导航起点。并发靠多标签页重叠加载换取吞吐，
  // 而不是拉长间隔——旧式 `* concurrency` 会让 c=3 比 c=1 还慢（实测 c=3 首题 6 分钟）。
  const gap = (2500 + rnd(800, 1600)) * paceMultiplier;
  const wait = Math.max(0, lastNavAt + gap - Date.now());
  lastNavAt = Math.max(lastNavAt, Date.now()) + wait + gap;
  if (wait > 0) await sleep(wait);
}

// 快速路径专用「起点到起点」限速：pace() 里 lastNavAt 会预先加一次 gap，
// 那是配合 nav 自身导航耗时（≈gap）设计的；快速路径几乎瞬时完成，套用 pace()
// 会让等待逐次累加（实测 7s→10s→13s…）。这里只保证两次请求起点间隔 ≥ gap。
let lastFastAt = 0;
async function paceFast() {
  if (lastChallengeAt && Date.now() - lastChallengeAt > 10 * 60 * 1000) {
    paceMultiplier = Math.max(1, paceMultiplier * 0.85);
    if (paceMultiplier <= 1.01) lastChallengeAt = 0;
  }
  const gap = (2500 + rnd(800, 1600)) * paceMultiplier;
  const wait = Math.max(0, lastFastAt + gap - Date.now());
  if (wait > 0) await sleep(wait);
  lastFastAt = Date.now();
}

async function launch() {
  const { chromium } = await import('playwright');
  const headless = process.env.CF_HEADLESS !== '0'; // 与 fetch.mjs 约定一致：长跑用有头（CI 走 xvfb）
  // 可选真实 Chrome（CF_BROWSER_CHANNEL=chrome）：指纹更接近真人，质询通过率更高。
  // 注意此时不能覆盖 UA —— 硬编码 UA 与真实 Chrome 版本不一致会被 CF 直接判为自动化。
  const channel = process.env.CF_BROWSER_CHANNEL || '';
  // 系统代理默认沿用（Clash 类出口 IP 的 cf_clearance 经实测可长期复用）；
  // 直连模式用 CFG_NO_PROXY=1 显式开启 —— clearance 与 IP 绑定，出口换了就失效。
  const noProxy = process.env.CFG_NO_PROXY === '1';
  fs.mkdirSync(BROWSER_DIR, { recursive: true });
  ctx = await chromium.launchPersistentContext(BROWSER_DIR, {
    headless,
    channel: channel || undefined,
    ...(channel ? {} : { userAgent: UA }),
    viewport: { width: 1366, height: 900 },
    locale: 'en-US',
    timezoneId: 'UTC',
    args: ['--disable-blink-features=AutomationControlled', ...(noProxy ? ['--no-proxy-server'] : [])],
  });
  ctx.on('close', () => {
    ctx = null;
    pages = [];
  });
  // 资源拦截：图片/字体/媒体不参与解析，直接掐掉加速加载（脚本/样式放行：
  // Turnstile 质询页依赖 CSS 渲染，掐掉样式会让质询停留在「请稍候」）
  await ctx.route('**/*', (route) => {
    const t = route.request().resourceType();
    if (t === 'image' || t === 'font' || t === 'media') return route.abort();
    return route.continue();
  });
}

async function newPage() {
  return ctx.newPage();
}

async function ensureBrowser() {
  if (!ctx) await launch();
  if (!pages.length) pages = [await newPage()];
}

const isChallenge = (html) => {
  const title = (html.match(/<title[^>]*>([^<]*)/) || ['', ''])[1];
  return /Just a moment/i.test(title);
};
const isNotFound = (html) => /Page not found/i.test((html.match(/<title[^>]*>([^<]*)/) || ['', ''])[1] || '');

/**
 * 单页导航（全局串行 + 限速）：goto 用 commit（不等同步脚本，题面页的 MathJax
 * 常把 domcontentloaded 拖到超时），随后轮询内容直到 ready(html) 就绪；质询耐心
 * 等待（自动过 → 每 45s reload → 3 次后冷却 90s）；内容 8s 无增长也视为就绪兜底。
 * wid：使用第 wid 个 tab（并发下各 worker 独立页面）。
 * 返回 { html, status: 'ok' | 'notfound' | 'challenge-stuck' | 'incomplete' }。
 */
const NAV_DEBUG = process.env.CF_NAV_DEBUG === '1';

async function nav(url, wid = 0, ready = null) {
  await ensureBrowser();
  const navStart = Date.now();
  liveSet(wid, { url, phase: 'navigating', startedAt: new Date(navStart).toISOString(), status: null, error: null });
  let lastBeat = navStart;
  let deadline = Date.now() + CHALLENGE_TIMEOUT_MS;
  let reloads = 0;
  let emptyRetries = 0;
  const run = (async () => {
    for (;;) {
      await pace();
      try {
        const page = pages[Math.min(wid, pages.length - 1)];
        if (!page) {
          // relaunch() 清空 pages 的瞬间被其他 worker 撞上
          await relaunch();
          continue;
        }
        const resp = await page.goto(url, { timeout: NAV_HTTP_TIMEOUT_MS, waitUntil: 'commit' });
        // PDF 题面（ICPC gym 常见：/problem/X 直接返回 application/pdf）：
        // Chromium 内置 PDF 查看器不产出 HTML，content() 只有 271B 空壳，
        // 必须走「下载 PDF + 提取文字」分支，而不是当作解析失败。
        const ctype = resp ? String((resp.headers() || {})['content-type'] || '') : '';
        if (/application\/pdf/i.test(ctype)) {
          stormStreak = 0;
          return { html: '', status: 'pdf', contentType: ctype, pdfUrl: url };
        }
      } catch (e) {
        log('cf-gyms', `nav error ${url.slice(0, 90)}: ${String(e).slice(0, 100)} — rebuild`);
        await relaunch();
        continue;
      }
      let stableCount = 0;
      let lastLen = -1;
      let shortStreak = 0;
      let lastShortLen = -1;
      let firstReadyAt = null;
      for (;;) {
        const page = pages[Math.min(wid, pages.length - 1)];
        if (!page) {
          await relaunch();
          break; // 回外层重新 goto
        }
        let html;
        try {
          html = await page.content();
        } catch (e) {
          if (!stopping) log('cf-gyms', `content() failed: ${String(e).slice(0, 90)} — rebuild`);
          await relaunch();
          break;
        }
        if (NAV_DEBUG && Date.now() - lastBeat > 15000) {
          lastBeat = Date.now();
          const title = (html.match(/<title[^>]*>([^<]*)/) || ['', ''])[1].trim().slice(0, 50);
          log('cf-gyms', `nav-debug ${Math.round((Date.now() - navStart) / 1000)}s len=${html.length} title="${title}" ${url.slice(0, 70)}`);
        }
        // 空壳文档（<1200B，连 <title> 都没有）：CF 偶发返回空响应/被挂起响应。
        // 旧逻辑只对 >500B 做「8s 无增长」兜底，这类页会白等满 8 分钟导航预算；
        // 稳定 10s 即重导航，3 次仍空才判 incomplete。
        if (html.length < 1200) {
          if (html.length === lastShortLen) shortStreak++;
          else {
            shortStreak = 0;
            lastShortLen = html.length;
          }
          if (shortStreak >= 5) {
            emptyRetries++;
            log('cf-gyms', `empty doc ${html.length}B — 重导航 ${emptyRetries}/3 (${url.slice(0, 70)})`);
            if (emptyRetries > 3) return { html, status: 'incomplete' };
            await sleep(rnd(1500, 3000));
            break;
          }
        }
        if (isChallenge(html)) {
          lastChallengeAt = Date.now();
          paceMultiplier = Math.min(4, paceMultiplier * 1.4);
          if (Date.now() > deadline) {
            stormStreak++;
            noteStorm(url);
            // 只有「不同 URL 也各自遇到质询」才算风暴；单 URL 卡住直接记账跳过
            if (stormUrls().size < 2) return { html, status: 'challenge-stuck' };
            // 风暴熔断：全局冷却后原地重试同一 URL（重置本次导航预算）
            stormStreak = 0;
            await globalStormBreak();
            if (stopping) return { html, status: 'challenge-stuck' };
            deadline = Date.now() + CHALLENGE_TIMEOUT_MS;
            reloads = 0;
            break;
          }
          if (Date.now() > deadline - CHALLENGE_TIMEOUT_MS + 45000 * (reloads + 1)) {
            reloads++;
            if (reloads > 3) {
              log('cf-gyms', `challenge cooldown 90s (${url.slice(0, 80)})`);
              noteStorm(url);
              // 同一 URL 连过两轮质询仍不通：记账跳过，别为一场 gym 拖停全局
              if (urlStormCount(url) >= 2) return { html, status: 'challenge-stuck' };
              if (stormUrls().size >= 2) {
                await globalStormBreak();
                if (stopping) return { html, status: 'challenge-stuck' };
                deadline = Date.now() + CHALLENGE_TIMEOUT_MS;
                reloads = 0;
                break;
              }
              await sleep(90000);
              reloads = 0; // 新一轮重试：重新给 3 次 reload 机会
              if (Date.now() > deadline) return { html, status: 'challenge-stuck' };
            }
            break; // 回外层重新 goto
          }
          await sleep(3000);
          continue;
        }
        if (isNotFound(html)) {
          stormStreak = 0;
          return { html, status: 'notfound' };
        }
        if (ready ? ready(html) : html.length > 500) {
          stormStreak = 0;
          firstReadyAt ??= Date.now();
          // ready 后再稳 600ms（让后续 DOM 追加完成），最多等 2s
          if (Date.now() - firstReadyAt > 600) return { html, status: 'ok' };
        } else {
          firstReadyAt = null;
        }
        // 内容 8s 无增长 → 就绪兜底（防 ready 判定漏网）
        if (html.length === lastLen) {
          if (++stableCount >= 5 && html.length > 500) {
            stormStreak = 0;
            return { html, status: 'ok' };
          }
        } else {
          stableCount = 0;
          lastLen = html.length;
        }
        if (Date.now() > deadline) return { html, status: 'incomplete' };
        await sleep(1600);
      }
    }
  })();
  navChain = run.then(
    () => {},
    () => {},
  );
  await navChain;
  const res = await run;
  liveSet(wid, {
    phase: 'idle',
    status: res.status,
    finishedAt: new Date().toISOString(),
    elapsedMs: Date.now() - navStart,
  });
  return res;
}

async function relaunch() {
  try {
    await ctx?.close();
  } catch {}
  ctx = null;
  pages = [];
  await ensureBrowser();
  while (pages.length < concurrency) pages.push(await newPage());
}

/* ---------------- 登录（可选兜底） ---------------- */

async function login() {
  if (loginDone || loginTried) return loginDone;
  loginTried = true;
  const handle = process.env.CF_HANDLE;
  const password = process.env.CF_PASSWORD;
  if (!handle || !password) {
    log('cf-gyms', 'login skipped: CF_HANDLE/CF_PASSWORD not set');
    return false;
  }
  await ensureBrowser();
  const page = pages[0];
  try {
    await pace();
    await page.goto(`${CF}/enter?back=${encodeURIComponent(`${CF}/gyms`)}`, {
      timeout: NAV_HTTP_TIMEOUT_MS,
      waitUntil: 'domcontentloaded',
    });
    for (let i = 0; i < 30 && isChallenge(await page.content()); i++) await sleep(3000);
    await page.fill('#handle, input[name="handle"]', handle, { timeout: 10000 });
    await page.fill('#password, input[name="password"]', password, { timeout: 10000 });
    await Promise.all([
      page
        .waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 30000 })
        .catch(() => {}),
      page.click('button[type="submit"], input[type="submit"]', { timeout: 10000 }),
    ]);
    const html = await page.content();
    loginDone = html.includes(`/profile/${handle}`) && !isChallenge(html);
    log('cf-gyms', `login ${loginDone ? 'ok' : 'failed'}`);
  } catch (e) {
    log('cf-gyms', `login error: ${String(e).slice(0, 120)}`);
  }
  return loginDone;
}

/* ---------------- 解析 ---------------- */

/** "16:16:00" | "05:00" → 秒 */
function parseDuration(text) {
  const p = String(text).trim().split(':').map((x) => parseInt(x, 10));
  if (!p.length || p.some(Number.isNaN)) return null;
  if (p.length === 3) return p[0] * 3600 + p[1] * 60 + p[2];
  if (p.length === 2) return p[0] * 3600 + p[1] * 60;
  return null;
}

const CONTEST_TYPES = [
  'Official ACM-ICPC Contest',
  'Official School Contest',
  'Opencup Contest',
  'School/University/City/Region Championship',
  'Training Camp Contest',
  'Official International Personal Contest',
  'Training Contest',
];

function listingStatus(text) {
  if (/running/i.test(text)) return 'running';
  if (/final standings|current standings/i.test(text)) return 'finished';
  if (/before (start|registration)/i.test(text)) return 'upcoming';
  return 'finished';
}

/** 列表页 → [{id,title,startTime,durationSeconds,season,contestType,gymStatus}] */
function parseListingRows(html) {
  const $ = loadHtml(html);
  const out = [];
  for (const tr of $('table tr').toArray()) {
    const a = $(tr)
      .find('a[href^="/gym/"]')
      .toArray()
      .find((el) => /^\/gym\/\d+$/.test($(el).attr('href') || ''));
    if (!a) continue;
    const id = +$(a).attr('href').match(/\d+/)[0];
    const tds = $(tr).find('td');
    if (tds.length < 4) continue;
    const title = tds.eq(0).clone().children().remove().end().text().replace(/\s+/g, ' ').trim() || $(a).text().trim();
    out.push({
      id,
      title,
      startTime: parseCfDate(tds.eq(1).text()),
      durationSeconds: parseDuration(tds.eq(2).text()),
      season: (tds.eq(4).text().match(/(\d{4}-\d{4})/) || [])[1] ?? null,
      contestType: CONTEST_TYPES.find((t) => tds.eq(4).text().includes(t)) ?? null,
      gymStatus: listingStatus(tds.eq(3).text()),
    });
  }
  return out;
}

const GATE_RE = /register for this contest|you are not allowed to see|to see the problems, you (need|should)|not logged in/i;

/** gym 详情页 → { gate, links:[{index,title}], startTime, durationSeconds, title, season, contestType } */
function parseGymPage(html, gymId) {
  const $ = loadHtml(html);
  const body = $('body').text().replace(/\s+/g, ' ');
  const gate = GATE_RE.test(body);
  const links = [];
  const seen = new Set();
  for (const el of $(`a[href^="/gym/${gymId}/problem/"]`).toArray()) {
    // 题号必须剥离 URL 查询串：CF 的题面链接会带 ?statementsLocale=ru|en（切换题面
    // 语言），旧实现把整段当题号 → 同一题出现两个 index（E 与 E?statementsLocale=ru），
    // 且 '?' 是 Windows 保留字符，落盘后文件在 Windows 上永远 checkout 不出来。
    // 口径见 lib/problem-id.mjs（纯函数，有回归测试）。
    const raw = sanitizeProblemId(decodeURIComponent($(el).attr('href').split('/problem/')[1] || ''));
    if (!raw || seen.has(raw)) continue;
    seen.add(raw);
    const row = $(el).closest('tr');
    let title = '';
    if (row.length) {
      const tds = row.find('td');
      title = (tds.length > 1 ? tds.eq(1).clone().children().remove().end().text() : tds.eq(0).clone().children().remove().end().text())
        .replace(/\s+/g, ' ')
        .trim();
      if (!title) title = row.text().replace(/\s+/g, ' ').trim().slice(0, 120);
    }
    links.push({ index: raw, title });
  }
  const infos = $('table.infos').text();
  const lengthMatch = /Length:\s*([\d:]+)/.exec(infos) || /Length:\s*([\d:]+)/.exec(body);
  return {
    gate,
    links,
    startTime: parseCfDate(infos),
    durationSeconds: lengthMatch ? parseDuration(lengthMatch[1]) : null,
    title: $('h3').first().text().replace(/\s+/g, ' ').trim(),
    season: (body.match(/(\d{4}-\d{4})/) || [])[1] ?? null,
    contestType: CONTEST_TYPES.find((t) => body.includes(t)) ?? null,
  };
}

// 题号可能来自历史数据（旧版本抓取留下的 "E?statementsLocale=ru"）或页面链接，
// 一律经 sanitizeProblemId 归一，保证 id/attemptKey 里不含 Windows 非法字符。
const attemptKeyFor = (gymId, index) => `/gym/${gymId}/problem/${sanitizeProblemId(index).toLowerCase()}`;
const problemId = (gymId, index) => `${gymId}${sanitizeProblemId(index).toLowerCase()}`;

/** gym 页就绪判定：Prepared by（页尾元信息）与题目表/受限标记同时可见。
 *  HTML 是流式解析的，单独任一信号都可能在半截 DOM 时出现。 */
const gymPageReady = (gymId) => (html) => {
  const g = parseGymPage(html, gymId);
  return (g.links.length > 0 || g.gate) && /Prepared by/i.test(html);
};

/** 登录墙 / 整场 PDF 附件型 gym：题面 URL 会 302 到 /gym/<id>/attachments（或登录页），
 *  页面里没有 div.problem-statement，只有附件下载链接。这类题不是「解析失败」，
 *  应立即记账跳过，避免每题白跑 2-3 次导航（实测 ~20s/题 → ~3s/题）。 */
const isAttachmentsOnlyPage = (html) =>
  !/class="problem-statement"/.test(String(html ?? '')) && /\/gym\/\d+\/attachments/.test(String(html ?? ''));

const ATTACH_ONLY_REASON = 'attachments-only (problem page 重定向到附件/登录页)';

/** 从附件页 HTML 里抽出附件下载链接（文件名 + 绝对 URL）。
 *  整场 PDF gym 的题面只能从这些附件里切分，侦察阶段先把链接/文件名记下来。 */
const extractAttachmentLinks = (html, gymId) => {
  const found = [...String(html ?? '').matchAll(/href="([^"]*\/gym\/\d+\/attachments\/download\/[^"]+)"/g)].map((m) => m[1]);
  return [...new Set(found)].map((u) => {
    const abs = u.startsWith('http') ? u : `${CF}${u}`;
    let name = abs.split('/').pop() || '';
    try {
      name = decodeURIComponent(name);
    } catch {}
    return { url: abs, name };
  });
};

/** 把「整场 PDF / 附件型 gym → 附件链接」记进 .cache/icpc-gyms/attachments-from-loop.json。
 *  只写本机缓存（不进 data/），供后续把整场 PDF 拆成逐题题面时使用。
 *  同一场次每轮只打一行日志（附件型场次的每道题都会命中这里）。 */
const loggedAttachmentGyms = new Set();
const recordAttachmentLinks = (gymId, html, problems = []) => {
  try {
    const links = extractAttachmentLinks(html, gymId);
    if (!links.length) return links;
    const file = path.join(process.cwd(), '.cache', 'icpc-gyms', 'attachments-from-loop.json');
    let map = {};
    try {
      map = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {}
    const prev = map[String(gymId)] || {};
    map[String(gymId)] = {
      gymId: Number(gymId),
      problems: problems.length ? problems : prev.problems || [],
      links,
      seenAt: new Date().toISOString(),
    };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeJson(file, map);
    if (!loggedAttachmentGyms.has(String(gymId))) {
      loggedAttachmentGyms.add(String(gymId));
      log('cf-gyms', `attachments-map gym/${gymId}: ${links.map((l) => l.name).join(' | ')}`);
    }
    return links;
  } catch (e) {
    log('cf-gyms', `attachments-map failed gym/${gymId}: ${String(e).slice(0, 80)}`);
    return [];
  }
};

/**
 * 读两条侦察缓存，合并成「附件型 gym → { links, problems }」：
 *  - `.cache/icpc-gyms/attachments-map.json`：独立的 122 场全量侦察清单
 *    （111 场整场题册 + 11 场 direct-pdf），带附件链接与题号；
 *  - `.cache/icpc-gyms/attachments-from-loop.json`：长跑现场记录的链接（可能更新）。
 * direct-pdf 不归本模式处理（逐题 PDF 由 problems 阶段抓），这里只取整场题册场次。
 */
function loadAttachmentGyms() {
  const root = path.join(process.cwd(), '.cache', 'icpc-gyms');
  const out = new Map();
  const map = readJson(path.join(root, 'attachments-map.json'));
  const mapList = Array.isArray(map) ? map : Object.values(map ?? {});
  for (const it of mapList) {
    const id = String(it?.id ?? it?.gymId ?? '');
    if (!id || (it?.kind && it.kind !== 'attachments')) continue;
    const links = Array.isArray(it.attachments) ? it.attachments.filter((a) => a?.url).map((a) => ({ url: a.url, name: a.name || a.url.split('/').pop() })) : null;
    out.set(id, { links, problems: Array.isArray(it.problems) ? it.problems : [] });
  }
  for (const [id, it] of Object.entries(readJson(path.join(root, 'attachments-from-loop.json')) ?? {})) {
    const prev = out.get(String(id)) ?? {};
    out.set(String(id), {
      links: it?.links?.length ? it.links : (prev.links ?? null),
      problems: prev.problems?.length ? prev.problems : Array.isArray(it?.problems) ? it.problems : [],
    });
  }
  return out;
}

/**
 * 附件模式自带题库发现：dashboard 解析出的题号写回 contests.json。
 * 以磁盘快照为准做 read-modify-write（分片并发/长跑同时在写时不会整表覆盖），
 * 题号只做并集，不删已有项。返回合并后的比赛条目。
 */
function recordDiscoveredGym(gymId, g) {
  const problems = (g.links ?? []).map((l) => problemId(gymId, l.index));
  const list = loadContests(PLATFORM);
  let c = list.find((x) => String(x.id) === String(gymId));
  if (!c) {
    c = {
      id: gymId,
      platform: PLATFORM,
      title: g.title ?? null,
      startTime: g.startTime ?? null,
      durationSeconds: g.durationSeconds ?? null,
      ratedRange: null,
      url: `${CF}/gym/${gymId}`,
      problems,
      titleZh: null,
      gymStatus: 'ok',
      season: g.season ?? null,
      contestType: g.contestType ?? null,
      listed: false,
    };
    list.push(c);
  } else {
    c.problems = [...new Set([...(c.problems ?? []), ...problems])].sort((a, b) =>
      String(a).localeCompare(String(b), undefined, { numeric: true }),
    );
    c.title ??= g.title ?? null;
    c.startTime ??= g.startTime ?? null;
    c.durationSeconds ??= g.durationSeconds ?? null;
    if (!['deleted', 'restricted'].includes(c.gymStatus)) c.gymStatus = 'ok';
  }
  saveContests(PLATFORM, list);
  contestsCache = list;
  return c;
}

/** 只改 gymStatus 的轻量写回（同上，以磁盘为准）。 */
function markGymStatus(gymId, gymStatus) {
  const list = loadContests(PLATFORM);
  const c = list.find((x) => String(x.id) === String(gymId));
  if (!c || c.gymStatus === gymStatus) return;
  c.gymStatus = gymStatus;
  saveContests(PLATFORM, list);
  contestsCache = list;
}

/** 题面页就绪判定：div.problem-statement 必须已闭合到能解析出非空 statementMd
 *  （开标签过早出现时内容可能还在流式传输）。 */
const problemPageReady = (gymId, index) => (html) => {
  if (GATE_RE.test(html)) return true;
  try {
    const parsed = parseCfProblemsPage(html, gymId, `${CF}/gym/${gymId}/problem/${index}`);
    return parsed.length > 0 && Boolean(parsed[0].statementMd?.trim());
  } catch {
    return false;
  }
};

/**
 * 题面快速路径（--fast-problems）：cf_clearance 已就绪、页面已处于 codeforces.com 同源时，
 * 用 `page.evaluate(fetch)`（浏览器自身的网络栈与 cookie）直接取题面 HTML，跳过页面
 * 导航与 MathJax 等待。**仍走全局 pace() 限速**（由调用方在调用前 await pace()）。
 * 返回与 nav() 同构的状态：
 *   { status:'ok', html } | { status:'pdf', contentType, pdfUrl } |
 *   { status:'notfound', html } | { status:'fallback', reason }
 * 质询页 / 403 / 空壳 / 解析不出题面 → fallback，由调用方回退现有 nav()。
 * 解析口径仍复用 parseCfProblemsPage，不复制第二套解析器。
 *
 * 注：不要用 `ctx.request.get()` —— 实测即使带 cf_clearance，APIRequestContext 的
 * TLS/HTTP 指纹仍被 Cloudflare 判为自动化（固定 403 Just a moment），页面内 fetch 才能通过。
 */
async function fetchProblemFast(url, wid = 0) {
  if (!ctx) return { status: 'fallback', reason: 'no-context' };
  const page = pages[Math.min(wid, pages.length - 1)];
  if (!page) return { status: 'fallback', reason: 'no-page' };
  try {
    const gymId = Number((url.match(/\/gym\/(\d+)/) || [])[1] || 0);
    // 需要同源上下文；正常情况下 fetchGym 已先导航过 gym 页
    if (!String(page.url()).startsWith(CF)) {
      if (!gymId) return { status: 'fallback', reason: 'no-origin' };
      await page.goto(`${CF}/gym/${gymId}`, { waitUntil: 'commit', timeout: NAV_HTTP_TIMEOUT_MS });
    }
    const r = await page.evaluate(async (u) => {
      try {
        const res = await fetch(u, { credentials: 'include' });
        const ctype = res.headers.get('content-type') || '';
        if (/application\/pdf/i.test(ctype)) return { httpStatus: res.status, ctype, pdf: true };
        const text = await res.text();
        return { httpStatus: res.status, ctype, text };
      } catch (e) {
        return { error: String(e && e.message ? e.message : e) };
      }
    }, url);
    if (r.error) return { status: 'fallback', reason: `fetch error: ${r.error.slice(0, 80)}` };
    if (r.pdf) return { status: 'pdf', contentType: r.ctype, pdfUrl: url };
    if (!/text\/html/i.test(r.ctype || '')) return { status: 'fallback', reason: `ctype ${r.ctype || 'unknown'}` };
    if (r.httpStatus >= 400) return { status: 'fallback', reason: `http ${r.httpStatus}` };
    const html = r.text || '';
    if (isChallenge(html)) return { status: 'fallback', reason: 'challenge' };
    if (isNotFound(html)) return { status: 'notfound', html };
    if (html.length < 1200) return { status: 'fallback', reason: `empty ${html.length}B` };
    if (isAttachmentsOnlyPage(html)) return { status: 'attachments', html };
    try {
      const parsed = parseCfProblemsPage(html, gymId, url);
      if (!parsed.length || !parsed[0].statementMd?.trim()) {
        return { status: 'fallback', reason: 'unparsed' };
      }
    } catch {
      return { status: 'fallback', reason: 'parse-error' };
    }
    return { status: 'ok', html };
  } catch (e) {
    return { status: 'fallback', reason: `request error: ${String(e).slice(0, 80)}` };
  }
}

/** gym 行标题净化：去掉 "standard input/output 5 s, 1024 MB x37" 这类表格尾巴。 */
const sanitizeRowTitle = (t) =>
  String(t ?? '')
    .replace(/\s+standard\s+(input\/output|input|output)[\s\S]*$/i, '')
    .replace(/\s+x\d+\s*$/i, '')
    .trim();

/** 样例 note 若只有 Input/Output/Copy 样板则丢弃（保留真实注释）。 */
function cleanSamples(samples) {
  return (samples ?? []).map((s) => {
    if (s.note && !s.note.replace(/\b(Copy|Input|Output)\b/g, '').trim()) {
      const { note, ...rest } = s;
      return rest;
    }
    return s;
  });
}

/* ---------------- 阶段 3b：整场 PDF 附件型 gym ---------------- */

/**
 * 「整场题面在附件 PDF 里」的 gym（/gym/<id>/problem/X 会 302 到 /gym/<id>/attachments）
 * 的定向回填：下载题册 → 按题号拆页 → 多模态整理为标准 CF Markdown → 翻译。
 *
 * 队列来源（合并去重）：
 *   - `--only-gym <ids>`：显式指定；
 *   - `.attempts.json` 里 `attachments-only` 的记录（长跑现场标记）；
 *   - `.cache/icpc-gyms/attachments-map.json` 的 111 场整场题册清单（侦察产出）；
 *   - `.cache/icpc-gyms/attachments-from-loop.json` 的现场链接缓存。
 * 已有 statementMd / statementPdf 的题跳过（幂等，可反复跑）。
 * `--shard i/n` 按排队下标分片，供 3 个进程并行（各自独立浏览器 profile）。
 *
 * 浏览器隔离：与长跑共用 profile 会得到 562B 空白页（实测），所以必须
 * `CFG_BROWSER_DIR=.cache/cf-gyms-browser-att` 单独开一个 profile（分片再加后缀）。
 */
async function fetchAttachmentsPhase({ minutes } = {}) {
  const startedAt = Date.now();
  const deadline = minutes ? startedAt + minutes * 60000 : null;
  const only = args.onlyGym
    ? String(args.onlyGym)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : null;
  const shard = parseShard(args.shard);
  if (args.shard && !shard) log('attachments', `⚠ --shard 取值应为 i/n（收到 ${args.shard}），忽略分片`);

  // 1) 队列：显式 id / attempts 记录 / 两张侦察缓存，合并去重
  const attachGyms = loadAttachmentGyms();
  const byGym = new Map();
  if (only?.length) {
    for (const id of only) byGym.set(String(id), { wanted: null });
  } else {
    for (const [key, rec] of Object.entries(attempts)) {
      if (!/attachments-only/.test(rec?.lastError ?? '')) continue;
      const m = /^\/gym\/(\d+)\/problem\/(.+)$/.exec(key);
      if (!m) continue;
      if (!byGym.has(m[1])) byGym.set(m[1], { wanted: new Set() });
      byGym.get(m[1]).wanted.add(m[2].toUpperCase());
    }
    for (const id of attachGyms.keys()) if (!byGym.has(id)) byGym.set(id, { wanted: null });
  }

  const allJobs = [];
  for (const [gymId, meta] of byGym) {
    const c = contestById(gymId);
    const info = attachGyms.get(gymId) ?? null;
    const known = c?.problems?.length ? c.problems : (info?.problems ?? []).map((i) => problemId(gymId, i));
    const needsDiscovery = !c?.problems?.length;
    const pending = known
      .map((pid) => ({ pid, index: pid.slice(String(gymId).length).toUpperCase() }))
      .filter(({ pid, index }) => !problemComplete(PLATFORM, pid) && (!meta.wanted || meta.wanted.has(index)));
    // --recheck-pages：已完成但页区间过期的题也要进队列，所以有题目的场次一律保留
    if (!needsDiscovery && !pending.length && !args.recheckPages) continue;
    if (needsDiscovery && !known.length && !info?.links?.length && !c) {
      log('attachments', `gym/${gymId}: 无链接也无题号（跳过）`);
      continue;
    }
    allJobs.push({ gymId: String(gymId), contest: c ?? null, cached: info, wanted: meta.wanted, needsDiscovery, pending });
  }
  allJobs.sort((a, b) => b.gymId.localeCompare(a.gymId, undefined, { numeric: true }));

  // 分片：按排队下标取模（排序稳定 ⇒ 各片题量均衡），而不是按 id 取模
  //（id 在 1e5 段分布不均，实测按 id 分会得到 325/478/367 的悬殊题量）。
  const jobs = shard ? allJobs.filter((_, i) => i % shard.total === shard.part - 1) : allJobs;

  const discoveryGyms = jobs.filter((j) => j.needsDiscovery).length;
  log(
    'attachments',
    `attachments phase: ${jobs.length} gyms queued（${discoveryGyms} 场待发现题库）, ${jobs.reduce(
      (n, j) => n + j.pending.length,
      0,
    )} problems pending${shard ? `, shard=${shard.part}/${shard.total}` : ''}${minutes ? `, budget=${minutes}min` : ''}`,
  );
  if (args.dryRun) {
    for (const j of jobs) {
      log(
        'attachments',
        `  plan: gym/${j.gymId} ${j.needsDiscovery ? '[discover] ' : ''}pending=${j.pending.length}/${
          j.contest?.problems?.length ?? j.cached?.problems?.length ?? '?'
        } [${j.pending.map((p) => p.index).join(',')}]${
          j.cached?.links?.length ? ` links=${j.cached.links.map((l) => l.name).join('|')}` : ''
        }`,
      );
    }
    log('attachments', 'dry-run: stop before fetching');
    return { gyms: 0, problems: 0 };
  }

  const pdfCfg = !args.noPdfFormat ? pdfFormatLlmConfig() : null;
  const translateCfg = !args.noTranslate ? llmConfig() : null;
  if (!pdfCfg && !translateCfg) {
    log('attachments', '⚠ 未配置 PDF_FORMAT_* / TRANSLATE_*，只能写 pdftotext 原文（不整理、不翻译）');
  }
  await ensureBrowser();

  let doneGyms = 0;
  let doneProblems = 0;
  let failedProblems = 0;
  const report = [];
  // --max-problem-pages 在 attachments 模式复用为「本次最多处理 N 道题」（试跑/预算用）
  const maxProblems = Number(args.maxProblemPages) > 0 ? Number(args.maxProblemPages) : Infinity;

  for (const job of jobs) {
    if (stopping) break;
    if (doneProblems + failedProblems >= maxProblems) break;
    if (deadline && Date.now() > deadline) {
      log('attachments', 'budget exhausted — 存档退出（已完成的题已落盘，重跑幂等）');
      break;
    }
    const gymId = +job.gymId;
    const tag = `gym/${gymId}`;
    let processed = 0;
    try {
      // 先落到 gym 页：既拿附件链接，也让页面处于 CF 同源（页面内 fetch 复用 cf_clearance）
      const r = await nav(`${CF}/gym/${gymId}`, 0, gymPageReady(gymId));

      // 题库发现：contests.json 里没有 problems 时，用 dashboard 的题目链接补全并写回
      let contest = job.contest;
      if (job.needsDiscovery) {
        const g = r.status === 'ok' ? parseGymPage(r.html, gymId) : { links: [] };
        const merged = [...(g.links ?? [])];
        for (const i of job.cached?.problems ?? []) {
          if (!merged.some((l) => String(l.index).toUpperCase() === String(i).toUpperCase())) {
            merged.push({ index: String(i), title: '' });
          }
        }
        if (merged.length) {
          contest = recordDiscoveredGym(gymId, { ...g, links: merged });
          log(
            'attachments',
            `${tag}: 题库发现 ${merged.length} 题（dashboard ${g.links?.length ?? 0}）→ contests.json`,
          );
        } else {
          log('attachments', `${tag}: dashboard 未解析出题目链接（status=${r.status}）`);
        }
      }
      if (!contest?.problems?.length) throw new Error(`no problems in contests.json (status=${r.status})`);
      const allProblems = contest.problems.map((pid) => ({
        pid,
        index: pid.slice(String(gymId).length).toUpperCase(),
      }));
      const pending = allProblems.filter(
        ({ pid, index }) => !problemComplete(PLATFORM, pid) && (!job.wanted || job.wanted.has(index)),
      );
      if (!pending.length && !args.recheckPages) {
        log('attachments', `${tag}: 无待抓题目（已全部完成）`);
        markGymStatus(gymId, 'ok');
        continue;
      }

      // 附件链接：页面上的下载链接优先，取不到再用侦察缓存
      let links = r.status === 'ok' ? extractAttachmentLinks(r.html, gymId) : null;
      if (!links?.length) links = job.cached?.links ?? [];
      if (!links?.length) throw new Error(`no attachment links on gym page (status=${r.status})`);

      const picked = pickStatementPdf(links);
      if (!picked) throw new Error(`no statement PDF among ${links.map((l) => l.name).join(' | ')}`);
      log('attachments', `${tag}: statement pdf = ${picked.name}（其余 ${links.length - 1} 个忽略）`);

      const page = pages[0] ?? (await newPage());
      let buf;
      try {
        buf = await fetchBinaryInPage(page, picked.url);
      } catch (e) {
        // 页面内 fetch 偶发被 Cloudflare 拦（Failed to fetch）：退回 node 直连。
        // 附件 download URL 是公开直链（实测 200），直连通常可行。
        log('attachments', `${tag}: 页面内 fetch 失败（${String(e).slice(0, 80)}），改用直连`);
        buf = await downloadPdfDirect(picked.url);
        if (!buf) throw e;
      }
      const ws = openPdfWorkspace(buf, { tag: `gym-${gymId}` });
      // 声明在 try 之外：finally 之后的 `processed >= todo.length` 还要用它
      // （曾写成 const 在 try 内，导致每场收尾都抛 ReferenceError: todo is not defined）。
      let todo = [];
      try {
        // 拆页必须用「全题号集合」：目录页判定要求一页出现 >=3 个题号，
        // 只传待抓子集时目录页认不出来，题目会被定位到第 1 页。
        const indices = allProblems.map((p) => p.index);
        const titles = Object.fromEntries(allProblems.map((p) => [p.index, p.title ?? '']));
        const { ranges, tocPages } = locateProblemRanges(ws.pagesText, { indices, titles, maxPages: 8 });
        logPdfWorkspace(tag, ws, ranges);
        if (tocPages.length) log('attachments', `${tag}: 目录页 ${tocPages.join(',')} 已排除`);

        // --recheck-pages：已完成但记录的页区间与当前拆页结果不一致的题也要重做
        // （拆页规则修好后回填旧数据，例如 103941 的 E/G/J 曾按旧区间切错）。
        todo = [...pending];
        if (args.recheckPages) {
          for (const { pid, index } of allProblems) {
            if (todo.some((p) => p.pid === pid)) continue;
            if (job.wanted && !job.wanted.has(index)) continue;
            const range = ranges[index];
            if (!range) continue;
            const prev = loadProblem(PLATFORM, pid);
            if (!prev?.statementMd) continue;
            const want = `${range.firstPage}-${range.lastPage}`;
            if (prev.statementPdfPages === want) continue;
            todo.push({ pid, index, stale: `${prev.statementPdfPages ?? '?'} → ${want}` });
          }
        }

        processed = 0;
        for (const { pid, index, stale } of todo) {
          if (stopping) break;
          if (doneProblems + failedProblems >= maxProblems) break;
          if (deadline && Date.now() > deadline) break;
          const range = ranges[index];
          if (!range) {
            failedProblems++;
            processed++;
            fail(attemptKeyFor(gymId, index), 'attachments: 题号未在 PDF 中找到');
            report.push({ gym: gymId, index, ok: false, reason: 'not-found-in-pdf' });
            log('attachments', `  ${pid} FAILED: not-found-in-pdf`);
            continue;
          }
          if (stale) log('attachments', `  ${pid}: 页区间已变（${stale}），重做`);
          try {
            const record = await buildProblemFromPdf({
              contest,
              pid,
              index,
              range,
              ws,
              statementPdf: picked.url,
              pdfName: picked.name,
              pdfCfg,
              translateCfg,
            });
            saveProblem(PLATFORM, record);
            succeed(attemptKeyFor(gymId, index));
            state.stats.problemsFetched++;
            doneProblems++;
            processed++;
            report.push({
              gym: gymId,
              index,
              ok: true,
              pages: `${range.firstPage}-${range.lastPage}`,
              stale: stale ?? undefined,
              samples: record.samples.length,
              svg: /<svg\b/i.test(record.statementMd ?? ''),
              zh: Boolean(record.statementZhMd),
            });
            log(
              'attachments',
              `  ${pid}: p${range.firstPage}-${range.lastPage} md=${(record.statementMd ?? '').length} samples=${record.samples.length}${
                /<svg\b/i.test(record.statementMd ?? '') ? ' svg' : ''
              }${record.statementZhMd ? ' zh' : ''}`,
            );
          } catch (e) {
            failedProblems++;
            processed++;
            fail(attemptKeyFor(gymId, index), `attachments: ${String(e).slice(0, 120)}`);
            report.push({ gym: gymId, index, ok: false, reason: String(e).slice(0, 140) });
            log('attachments', `  ${pid} FAILED: ${String(e).slice(0, 140)}`);
          }
          saveAttempts();
        }
      } finally {
        ws.cleanup();
      }
      // 只有整场都处理完才算「done gyms」；预算到点中途退出的场次不算
      if (processed >= todo.length) doneGyms++;
      // 轻量写回（fresh read-modify-write），不要整表覆盖——分片/长跑可能同时在写
      markGymStatus(gymId, 'ok');
    } catch (e) {
      log('attachments', `${tag} FAILED: ${String(e).slice(0, 160)}`);
      fail(`/gym/${gymId}`, `attachments: ${String(e).slice(0, 120)}`);
      report.push({ gym: gymId, ok: false, reason: String(e).slice(0, 160) });
    }
    saveAttempts();
    saveState();
  }

  const reportFile = path.join(
    process.cwd(),
    '.cache',
    'icpc-gyms',
    shard ? `attachments-report-shard${shard.part}.json` : 'attachments-report.json',
  );
  writeJson(reportFile, {
    generatedAt: new Date().toISOString(),
    elapsedMin: Math.round((Date.now() - startedAt) / 60000),
    gyms: doneGyms,
    problems: doneProblems,
    failed: failedProblems,
    report,
  });
  log(
    'attachments',
    `attachments phase done: gyms=${doneGyms} problems=${doneProblems} failed=${failedProblems} elapsed=${Math.round(
      (Date.now() - startedAt) / 60000,
    )}min → ${reportFile}`,
  );
  return { gyms: doneGyms, problems: doneProblems, failed: failedProblems };
}

/**
 * 单题：用「该题页图 + 页内文本」整理为 CF 标准 Markdown，随后翻译。
 * 整理失败（模型不可用/输出不合格）时退化为 pdftotext 原文，仍然入库——
 * 与既有 PDF 题面路径（statementFormat:'pdf' + pdfRawStatementMd）保持一致。
 */
async function buildProblemFromPdf({
  contest,
  pid,
  index,
  range,
  ws,
  statementPdf,
  pdfName,
  pdfCfg,
  translateCfg,
}) {
  const rawText = ws.pagesText.slice(range.firstPage - 1, range.lastPage).join('\n\n').trim();
  let pageImages = [];
  try {
    pageImages = ws.render(range.firstPage, range.lastPage, { maxPages: 6, dpi: 150 });
  } catch (e) {
    log('attachments', `  ${pid}: 页面渲染失败（仅用文本）${String(e).slice(0, 80)}`);
  }

  let record = {
    id: pid,
    platform: PLATFORM,
    contestId: contest.id,
    index,
    title: range.title || null,
    titleZh: null,
    url: `${CF}/gym/${contest.id}/problem/${index}`,
    difficulty: null,
    tags: [],
    points: null,
    timeLimitMs: null,
    memoryLimitMb: null,
    statementMd: rawText || null,
    statementZhMd: null,
    pdfRawStatementMd: rawText || null,
    // 整场附件 PDF：statementPdf 指向该题所在页（#page=N 浏览器原生支持），
    // statementPdfPages 记录人工可读的页区间。
    statementPdf: pdfUrlWithPageRange(statementPdf, range),
    statementPdfName: pdfName,
    statementPdfPages: `${range.firstPage}-${range.lastPage}`,
    statementFormat: 'pdf',
    samples: [],
    language: 'en',
    fetchedAt: new Date().toISOString(),
  };

  if (pdfCfg && (rawText || pageImages.length)) {
    try {
      const formatted = await formatPdfStatement(pdfCfg, {
        title: range.title || '',
        index,
        contestTitle: contest.title || '',
        rawText,
        pageImages,
        prevStatementMd: rawText,
      });
      record = applyFormattedPdfToProblem(record, formatted, {
        rawText,
        model: pdfCfg.model,
        imageCount: pageImages.length,
        resetTranslation: false,
      });
    } catch (e) {
      log('attachments', `  ${pid}: pdf-format fallback (${String(e).slice(0, 100)})`);
    }
  }

  // 翻译：整场 PDF 常是中文原题（CCPC/ICPC 中国赛区），原文即中文时直接把
  // statementMd 复制到 statementZhMd（口径同 lib/zh-source.mjs），不送 LLM。
  if (translateCfg && record.statementMd) {
    const { kind } = detectSourceLanguage(record.statementMd, { language: record.language });
    if (kind === 'zh') {
      record = {
        ...record,
        language: 'zh',
        statementZhMd: record.statementMd,
        translatedAt: new Date().toISOString(),
        translateModel: OFFICIAL_SOURCE_MODEL,
      };
    } else if (kind === 'neutral') {
      record = { ...record, translateModel: NO_TRANSLATION_MODEL };
    } else {
      try {
        const { titleZh, bodyZh } = await translateStatement(translateCfg, {
          title: record.title || index,
          statementMd: record.statementMd,
        });
        record = {
          ...record,
          titleZh: titleZh && titleZh !== record.title ? titleZh : record.titleZh,
          statementZhMd: bodyZh,
          translatedAt: new Date().toISOString(),
          translateModel: translateCfg.model,
        };
      } catch (e) {
        log('attachments', `  ${pid}: 翻译失败 ${String(e).slice(0, 100)}`);
      }
    }
  }
  return record;
}

/* ---------------- 阶段 1：列表扫描（新→旧） ---------------- */

async function scanListing(maxPages) {
  log('cf-gyms', `listing scan start (maxPages=${maxPages})`);
  await ensureBrowser();
  // ready 必须等分页器出现（表格尾部后流完），防 HTML 流中途放行漏掉末尾行
  const listReady = (html) => parseListingRows(html).length > 0 && /gyms\/page/.test(html);
  let first = null;
  for (let i = 0; i < 3 && !first; i++) {
    const r = await nav(`${CF}/gyms/page/1`, 0, listReady);
    if (r.status === 'ok') first = r;
    else {
      fail('/gyms/page/1', r.status);
      log('cf-gyms', `listing page 1: ${r.status} — 重试 ${i + 1}/3`);
      await sleep(60000);
    }
  }
  if (!first) throw new Error('listing page 1 unreachable (3 retries)');
  const $ = loadHtml(first.html);
  const lastPage = Math.max(
    1,
    ...$('a[href*="/gyms/page/"]')
      .toArray()
      .map((a) => +($(a).attr('href').match(/page\/(\d+)/)?.[1] ?? 0)),
  );
  const target = Math.min(lastPage, maxPages ?? lastPage);
  let newGyms = 0;
  let totalRows = 0;
  for (let p = 1; p <= target; p++) {
    const r = p === 1 ? first : await nav(`${CF}/gyms/page/${p}`, 0, listReady);
    if (r.status !== 'ok') {
      log('cf-gyms', `listing page ${p}: ${r.status} — 记账，下次重试`);
      fail(`/gyms/page/${p}`, r.status);
      continue;
    }
    const rows = parseListingRows(r.html);
    if (!rows.length) {
      log('cf-gyms', `listing page ${p}: zero rows — 记账，下次重试`);
      fail(`/gyms/page/${p}`, 'zero rows');
      continue;
    }
    succeed(`/gyms/page/${p}`);
    totalRows += rows.length;
    for (const row of rows) {
      const isNew = !contestById(row.id);
      upsertGym({ ...row, title: row.title || null, listed: true, problems: [] });
      if (isNew) newGyms++;
    }
    flushContests();
    log('cf-gyms', `listing page ${p}/${target}: rows=${rows.length} (+${newGyms} new)`);
    state.listingPageCount = Math.max(state.listingPageCount, target);
    saveState();
    await sleep(rnd(400, 900));
  }
  if (target >= lastPage) state.lastFullListingAt = new Date().toISOString();
  saveState();
  log('cf-gyms', `listing scan done: pages=${target}/${lastPage} rows=${totalRows} newGyms=${newGyms}`);
  return { lastPage, scanned: target };
}

/* ---------------- 阶段 2：ID 区间补扫（未列名 gym） ---------------- */

async function sweepIds(sweepLimit) {
  const listedMax = Math.max(0, ...contests().filter((c) => c.listed).map((c) => +c.id));
  const to = listedMax + 25;
  const from = Math.max(sweepState.sweptMaxId + 1, 100001);
  if (from > to) {
    log('cf-gyms', `sweep up-to-date (sweptMaxId=${sweepState.sweptMaxId}, listedMax=${listedMax})`);
    return { probed: 0, found: 0 };
  }
  const deletedSet = new Set(sweepState.deletedIds);
  let probed = 0;
  let found = 0;
  for (let id = from; id <= to && probed < sweepLimit && !stopping; id++) {
    sweepState.sweptMaxId = id - 1; // 游标语义：已处理到 id-1
    if (deletedSet.has(id) || contestById(id)) {
      if (id % 500 === 0) saveSweep();
      continue;
    }
    probed++;
    const r = await nav(`${CF}/gym/${id}`, 0, gymPageReady(id));
    if (r.status === 'notfound') {
      sweepState.deletedIds.push(id);
      if (sweepState.deletedIds.length % 200 === 0) saveSweep();
      continue;
    }
    if (r.status !== 'ok') {
      fail(`/gym/${id}`, r.status);
      sweepState.sweptMaxId = id - 1; // 不推进，下次续扫
      continue;
    }
    succeed(`/gym/${id}`);
    const g = parseGymPage(r.html, id);
    if (g.gate && !g.links.length && !loginDone && args.login) await login();
    const status = g.links.length ? 'ok' : g.gate ? 'restricted' : 'empty';
    upsertGym({
      id,
      problems: g.links.map((l) => problemId(id, l.index)),
      listed: false,
      gymStatus: status,
      title: g.title,
      startTime: g.startTime,
      durationSeconds: g.durationSeconds,
      season: g.season,
      contestType: g.contestType,
    });
    found++;
    if (found % 20 === 0) {
      flushContests();
      saveSweep();
    }
    log('cf-gyms', `sweep gym/${id}: ${status} problems=${g.links.length}`);
    await sleep(rnd(300, 800));
  }
  sweepState.sweptMaxId = Math.max(sweepState.sweptMaxId, Math.min(from + probed - 1, to));
  flushContests();
  saveSweep();
  log('cf-gyms', `sweep done: probed=${probed} found=${found} sweptMaxId=${sweepState.sweptMaxId}`);
  return { probed, found };
}

/* ---------------- 阶段 3：题面抓取 ---------------- */

/**
 * PDF 题面：仓库只存提取/整理后的文字（statementMd）与矢量 SVG，PDF 原件不入库。
 * 下载仅用于取字与截图——落到系统临时目录，pdftotext + pdftoppm 后立即删除；
 * statementPdf 记录远端原站地址，前端直接 iframe 内嵌。
 * 若配置了 PDF_FORMAT_* / TRANSLATE_* 多模态模型且未传 --no-pdf-format，
 * 抓取阶段直接将原始文本 + 页面截图整理为 CF 标准格式（含 SVG 配图与 samples）。
 */
async function savePdfProblem({ gymId, index, url, link, wid = 0, contestTitle = '' }) {
  const pid = problemId(gymId, index);
  const page = pages[Math.min(wid, pages.length - 1)];
  if (!page) throw new Error('no page for pdf download');
  const buf = await downloadPdfWithPage(page, url, { contestId: gymId, index });
  const { rawText, scopedText, pageImages } = extractAndRenderPdfBuffer(buf, {
    pid,
    index,
    title: sanitizeRowTitle(link.title) ?? '',
    maxPages: 6,
  });

  let record = {
    id: pid,
    platform: PLATFORM,
    contestId: gymId,
    index,
    title: sanitizeRowTitle(link.title) ?? null,
    titleZh: null,
    url,
    difficulty: null,
    tags: [],
    points: null,
    timeLimitMs: null,
    memoryLimitMb: null,
    statementMd: rawText || null,
    statementZhMd: null,
    pdfRawStatementMd: rawText || null,
    // 远端原站地址（前端内嵌用），不落地任何 PDF 文件
    statementPdf: url,
    statementFormat: 'pdf',
    samples: [],
    language: 'en',
    fetchedAt: new Date().toISOString(),
  };

  let formattedOk = false;
  const pdfCfg = !args.noPdfFormat ? pdfFormatLlmConfig() : null;
  if (pdfCfg && (scopedText || pageImages.length)) {
    try {
      const formatted = await formatPdfStatement(pdfCfg, {
        title: record.title || '',
        index,
        contestTitle,
        rawText: scopedText || rawText,
        pageImages,
        prevStatementMd: rawText,
      });
      record = applyFormattedPdfToProblem(record, formatted, {
        rawText,
        model: pdfCfg.model,
        imageCount: pageImages.length,
        resetTranslation: false,
      });
      formattedOk = true;
    } catch (e) {
      log('cf-gyms', `pdf-format fallback (${pid}): ${String(e).slice(0, 120)}`);
    }
  }

  saveProblem(PLATFORM, record);
  return { bytes: buf.length, textLen: rawText.length, formattedOk, images: pageImages.length };
}

/* ---------------- 拉取准入（两条业务规则） ----------------
 * 规则 1：题目若已在站内 codeforces 题库中（题名唯一命中），存 reuseOf 存根
 *         直接复用原题题面/样例，不单独再拉一份；
 * 规则 2：gym 满足其一才拉题面 —— ① 官方发起（官方 API 的 kind 命中官方系列）；
 *         ② 任一题通过人数 > SOLVE_THRESHOLD（standings 逐行数通过格）。
 * 不满足的一律跳过并把判定持久化，verify 不再把它们当缺口报。 */

const SOLVE_THRESHOLD = 100;

const isOfficialGym = (c) =>
  Boolean(
    c.gymKind &&
      (/^Official/.test(c.gymKind) ||
        /Championship/.test(c.gymKind) ||
        c.gymKind === 'Opencup Contest' ||
        // 训练营赛（Petrozavodsk/冬令营等）也是官方组织的正经比赛
        c.gymKind === 'Training Camp Contest'),
  );

/** contest.list?gym=true 原始结果：node fetch 两次重试，失败落 curl 兜底
 *  （node 的 fetch 不走系统代理，个别时刻直连会失败）。 */
async function fetchGymApiList() {
  const url = `${CF}/api/contest.list?gym=true`;
  for (let i = 0; i < 2; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
      const d = await res.json();
      if (d.status !== 'OK') throw new Error(d.comment || 'api failed');
      return d.result;
    } catch (e) {
      if (i === 1) log('cf-gyms', `api fetch failed (${String(e).slice(0, 80)})，curl 兜底`);
      await sleep(3000);
    }
  }
  const out = execFileSync('curl', ['-s', '-m', '60', url], { maxBuffer: 64 * 1024 * 1024 }).toString('utf8');
  const d = JSON.parse(out);
  if (d.status !== 'OK') throw new Error(d.comment || 'api failed');
  return d.result;
}

/** 官方 API 一次性补全 gym 元数据（kind/preparedBy/country/...，不经过浏览器）。 */
async function enrichGymsFromApi() {
  try {
    const list = await fetchGymApiList();
    const byId = new Map(list.map((x) => [String(x.id), x]));
    let n = 0;
    let official = 0;
    for (const c of contests()) {
      const a = byId.get(String(c.id));
      if (!a) continue;
      const patch = {
        gymKind: a.kind ?? null,
        preparedBy: a.preparedBy ?? null,
        country: a.country ?? null,
        city: a.city ?? null,
        season: c.season ?? a.season ?? null,
        difficulty: a.difficulty ?? null,
        startTime: resolveGymApiStartTime(c.startTime, a.startTimeSeconds),
      };
      upsertGym({ id: c.id, ...patch });
      n++;
      if (isOfficialGym(c)) official++;
    }
    flushContests();
    log('cf-gyms', `api enrich: ${n} gyms, official=${official}`);
  } catch (e) {
    log('cf-gyms', `api enrich failed: ${String(e).slice(0, 140)}（跳过补全，规则2 仅走通过数判定）`);
  }
}

/**
 * standings 页解析：题头字母列 + 每行通过格计数。
 * 返回 null = 无 standings 表；counts 以 problemid 计。
 */
function parseStandingsSolved(html) {
  const tblStart = html.indexOf('<table class="standings"');
  if (tblStart < 0) return null;
  const tbl = html.slice(tblStart, html.indexOf('</table>', tblStart));
  const letters = [];
  const letterRe = /<th[^>]*>\s*<a title="[^"]*?" href="\/gym\/\d+\/problem\/([A-Za-z0-9]+)">/g;
  let m;
  while ((m = letterRe.exec(tbl))) letters.push(m[1].toUpperCase());
  const counts = new Map();
  const idOrder = [];
  let dataRows = 0;
  let rowsWithoutSolve = 0;
  const rowRe = /<tr[^>]*>([\s\S]*?)<\/tr>/g;
  while ((m = rowRe.exec(tbl))) {
    const tds = m[0].match(/<td contestid="\d+" problemid="(\d+)"[^>]*>/g);
    if (!tds?.length) continue;
    let anySolve = false;
    for (const td of tds) {
      const pid = td.match(/problemid="(\d+)"/)[1];
      if (!idOrder.includes(pid)) idOrder.push(pid);
      if (/acceptedsubmissionid=/.test(td)) {
        anySolve = true;
        counts.set(pid, (counts.get(pid) ?? 0) + 1);
      }
    }
    dataRows++;
    if (!anySolve) rowsWithoutSolve++;
  }
  return { letters, idOrder, counts, dataRows, rowsWithoutSolve };
}

/**
 * 统计一场 gym 的每题通过数。standings 按名次排序：有过题的队伍都在全零分队伍
 * 之前，所以出现首个全零行即可停止翻页；满页且全有得分才继续。
 */
async function fetchSolveCounts(gymId, wid) {
  const counts = new Map();
  let meta = null;
  for (let page = 1; page <= 5; page++) {
    const url = page === 1 ? `${CF}/gym/${gymId}/standings` : `${CF}/gym/${gymId}/standings/page/${page}`;
    const r = await nav(
      url,
      wid,
      (html) => /<table class="standings"/.test(html) || /no submissions|standings.*not visible/i.test(html),
    );
    if (r.status !== 'ok') return null;
    const p = parseStandingsSolved(r.html);
    if (!p) return null;
    meta ??= { letters: p.letters, idOrder: p.idOrder };
    for (const [pid, n] of p.counts) counts.set(pid, (counts.get(pid) ?? 0) + n);
    const best = Math.max(0, ...counts.values());
    if (best > SOLVE_THRESHOLD) break; // 已确认超阈值，无需更多页
    if (p.rowsWithoutSolve > 0 || p.dataRows === 0) break; // 全零分之后的行不可能再有通过
    if (p.dataRows < 100) break; // 未满页 = 最后一页
  }
  return { ...meta, counts };
}

/** 取准入判定（缓存进 contests.json：一次判定，永不重复消耗导航预算）。
 *  standings 拉取失败（质询/网络）只返回「本轮跳过」不落盘 —— 那是瞬时故障，
 *  落盘会把本可通过规则 2 的场次永久错杀；只有真实读到 standings 才判 ≤100。 */
async function ensurePullDecision(c, wid) {
  // 定向过滤（--title-match）：标题命中即视为准入，跳过 standings 判定。
  // 不落盘 pullDecision —— 这个覆盖只对本次运行生效，不能污染其它模式的历史判定。
  // 仅有 --exclude-title-match / --since 时 includeFilter=false，准入规则 2 保持不变。
  if (includeFilter && isMatchedGym(c, gymMatcher)) return { eligible: true, reason: 'title-match' };
  if (c.pullDecision) return c.pullDecision;
  let d;
  if (isOfficialGym(c)) {
    d = { eligible: true, reason: `official: ${c.gymKind}` };
  } else {
    const s = await fetchSolveCounts(c.id, wid);
    if (!s) {
      log('cf-gyms', `gym/${c.id}: standings 本轮不可得（质询/网络），下轮重试`);
      return { eligible: false, reason: 'pending: standings 不可得', transient: true };
    }
    const best = Math.max(0, ...s.counts.values());
    d =
      best > SOLVE_THRESHOLD
        ? { eligible: true, reason: `maxSolved=${best}` }
        : { eligible: false, reason: `maxSolved=${best} ≤ ${SOLVE_THRESHOLD}` };
  }
  upsertGym({ id: c.id, pullDecision: d });
  flushContests();
  log('cf-gyms', `gym/${c.id}: pull ${d.eligible ? 'yes' : 'no'} (${d.reason})`);
  return d;
}

/* ---------------- 规则 1：站内 codeforces 题库复用 ---------------- */

const normTitle = (t) =>
  String(t ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, '');

let cfTitleIndexCache = null;
function cfTitleIndex() {
  if (cfTitleIndexCache) return cfTitleIndexCache;
  cfTitleIndexCache = new Map();
  const idx = readJson(path.join(process.cwd(), 'data', 'index.json'));
  for (const p of idx?.problems ?? []) {
    if (p.platform !== 'codeforces') continue;
    const key = normTitle(p.title);
    if (!key) continue;
    const prev = cfTitleIndexCache.get(key);
    if (prev) prev.dup = true;
    else cfTitleIndexCache.set(key, { id: p.id, dup: false });
  }
  log('cf-gyms', `reuse index: ${cfTitleIndexCache.size} 个唯一 CF 题名`);
  return cfTitleIndexCache;
}

/** gym 题名唯一命中站内 codeforces 题库 → 返回原题 id；命中多条或没有 → null。 */
function matchCfProblem(title) {
  const key = normTitle(sanitizeRowTitle(title));
  if (!key) return null;
  const hit = cfTitleIndex().get(key);
  return hit && !hit.dup ? hit.id : null;
}

async function fetchProblemsPhase({ limitGyms, maxProblemPages, minutes }) {
  const startedAt = Date.now();
  const deadline = minutes ? startedAt + minutes * 60000 : null;
  const t = (c) => (c.startTime ? new Date(c.startTime).getTime() : 0);
  const only = args.onlyGym
    ? new Set(String(args.onlyGym).split(',').map((s) => s.trim()).filter(Boolean))
    : null;
  // 标题/年份命中集合：不传过滤参数时 pool === contests()（老路径不变）。
  const pool = gymMatcher ? contests().filter((c) => isMatchedGym(c, gymMatcher)) : contests();
  let jobs = pool
    .filter((c) => !only || only.has(String(c.id)))
    .filter((c) => {
      if (exhausted(`/gym/${c.id}`)) return false;
      // 准入规则 2 已判定不达标的场次直接出局（判定持久化在 pullDecision）。
      // 仅有 include 过滤（--title-match）时这条被显式覆盖：命中标题的场次一律尝试。
      if (!includeFilter && c.pullDecision && !c.pullDecision.eligible) return false;
      // 这些状态说明题目确认不可得（或比赛还没开打），等列表前向演进再入队
      if (['restricted', 'deleted', 'no-problems-visible', 'empty', 'upcoming'].includes(c.gymStatus)) return false;
      if (!c.problems.length) return true; // 需要访问 gym 页发现题目集合
      return c.problems.some((pid) => !problemComplete(PLATFORM, pid));
    })
    .filter((c) => !c.problems.length || !c.problems.every((pid) => exhausted(attemptKeyFor(c.id, pid.slice(String(c.id).length)))))
    .sort((a, b) => t(b) - t(a));
  // 定向过滤时改用统一口径重排（startTime 降序、null 最后、id 兜底）；默认路径保持原 sort。
  if (gymMatcher) jobs = sortGymJobs(jobs);
  if (limitGyms) jobs.length = Math.min(jobs.length, limitGyms);
  let fetchedPages = 0;
  let doneGyms = 0;
  log(
    'cf-gyms',
    `problems phase: ${jobs.length} gyms queued (budget pages=${maxProblemPages ?? '∞'}, minutes=${minutes ?? '∞'})${
      gymMatcher
        ? ` [${gymMatcher.cnXcpcTier ? `cnXcpc=${gymMatcher.cnXcpcTier} ` : ''}titleMatch=${gymMatcher.titlePattern ?? '*'}${gymMatcher.excludePattern ? ` exclude=${gymMatcher.excludePattern}` : ''} since=${gymMatcher.since ?? '-'}]`
        : ''
    }`,
  );
  if (args.dryRun) {
    for (const c of jobs.slice(0, 20)) log('cf-gyms', `  plan: gym/${c.id} pending=${c.problems.filter((pid) => !problemComplete(PLATFORM, pid)).length}/${c.problems.length}`);
    log('cf-gyms', 'dry-run: stop before fetching');
    return { fetchedPages: 0, doneGyms: 0 };
  }

  let cursor = 0;
  const nextJob = () => (cursor < jobs.length ? jobs[cursor++] : null);

  async function fetchGym(c, wid, depth = 0) {
    const id = +c.id;
    // 准入规则 2：官方发起 或 一题通过 > 100 人，否则不拉题面（判定落盘不重复消耗）
    const dec = await ensurePullDecision(c, wid);
    if (!dec.eligible) return;
    const r = await nav(`${CF}/gym/${id}`, wid, gymPageReady(id));
    if (r.status === 'notfound') {
      upsertGym({ id, gymStatus: 'deleted' });
      return;
    }
    if (r.status !== 'ok') {
      fail(`/gym/${id}`, r.status);
      return;
    }
    succeed(`/gym/${id}`);
    const g = parseGymPage(r.html, id);
    if (g.gate && !g.links.length && !loginDone && args.login && depth === 0 && (await login())) {
      return fetchGym(c, wid, depth + 1); // 登录成功重试一次
    }
    upsertGym({
      id,
      problems: g.links.map((l) => problemId(id, l.index)),
      title: c.title ?? g.title,
      startTime: c.startTime ?? g.startTime,
      durationSeconds: c.durationSeconds ?? g.durationSeconds,
      season: c.season ?? g.season,
      contestType: c.contestType ?? g.contestType,
      gymStatus: g.links.length
        ? 'ok'
        : ['upcoming', 'running'].includes(c.gymStatus)
          ? c.gymStatus
          : g.gate
            ? 'restricted'
            : 'no-problems-visible',
    });
    if (!g.links.length) {
      log('cf-gyms', `gym/${id}: no problems visible (${g.gate ? 'restricted' : 'empty'})`);
      return;
    }
    let fetched = 0;
    for (const link of g.links) {
      if (stopping) return;
      const pid = problemId(id, link.index);
      if (problemComplete(PLATFORM, pid)) continue;
      const key = attemptKeyFor(id, link.index);
      if (exhausted(key)) continue;
      // 准入规则 1：站内 codeforces 题库已有该题（题名唯一命中）→ 存 reuseOf 存根
      const reuseId = matchCfProblem(link.title);
      if (reuseId) {
        saveProblem(PLATFORM, {
          id: pid,
          platform: PLATFORM,
          contestId: id,
          index: link.index,
          title: sanitizeRowTitle(link.title) ?? null,
          titleZh: null,
          url: `${CF}/gym/${id}/problem/${link.index}`,
          difficulty: null,
          tags: [],
          points: null,
          timeLimitMs: null,
          memoryLimitMb: null,
          statementMd: null,
          statementZhMd: null,
          samples: [],
          reuseOf: reuseId,
          language: 'en',
          fetchedAt: new Date().toISOString(),
        });
        log('cf-gyms', `reuse ${pid} -> codeforces/${reuseId}`);
        succeed(key);
        state.stats.problemsFetched++;
        fetched++;
        continue;
      }
      const url = `${CF}/gym/${id}/problem/${link.index}`;
      const pageStartedAt = Date.now();
      let pr;
      if (useFastProblems) {
        await paceFast(); // 快速路径用独立的「起点到起点」限速（不套用 nav 的 pace 游标）
        pr = await fetchProblemFast(url, wid);
        if (pr.status === 'fallback') {
          if (pr.reason === 'challenge') {
            lastChallengeAt = Date.now();
            paceMultiplier = Math.min(4, paceMultiplier * 1.4);
          }
          log('cf-gyms', `fast fallback ${pid}: ${pr.reason} — 回退 nav`);
          pr = await nav(url, wid, problemPageReady(id, link.index));
          pr.via = 'nav-fallback';
        } else {
          pr.via = 'request';
        }
      } else {
        pr = await nav(url, wid, problemPageReady(id, link.index));
        pr.via = 'nav';
      }
      fetchedPages++;
      if (PAGE_DEBUG) {
        log('cf-gyms', `page ${pid} ${Date.now() - pageStartedAt}ms status=${pr.status} via=${pr.via ?? '-'}`);
      }
      // 登录墙 / 整场附件型：不是可解析题面，立即记账跳过（不再走 nav 二次重试）
      if (pr.status === 'attachments') {
        recordAttachmentLinks(id, pr.html, (g.links || []).map((l) => l.index));
        fail(key, ATTACH_ONLY_REASON, { final: true });
        continue;
      }
      if (pr.status === 'pdf') {
        try {
          const { bytes, textLen, formattedOk, images } = await savePdfProblem({
            gymId: id,
            index: link.index,
            url,
            link,
            wid,
            contestTitle: c.title ?? g.title ?? '',
          });
          log(
            'cf-gyms',
            `pdf ${pid}: ${(bytes / 1024).toFixed(0)}KB, text=${textLen} chars${formattedOk ? `, formatted(${images}p)` : ''}`,
          );
          succeed(key);
          state.stats.problemsFetched++;
          fetched++;
        } catch (e) {
          fail(key, `pdf: ${String(e).slice(0, 120)}`);
        }
        continue;
      }
      if (pr.status !== 'ok') {
        fail(key, pr.status);
        continue;
      }
      let stmt = null;
      let attachmentsOnly = false;
      for (let attempt = 0; attempt < 2 && !stmt; attempt++) {
        if (attempt > 0) {
          // 流式截断等偶发窗口：原地重抓一次
          pr = await nav(url, wid, problemPageReady(id, link.index));
          if (pr.status !== 'ok') break;
        }
        const parsed = parseCfProblemsPage(pr.html, id, url);
        const s = parsed[0];
        if (s?.statementMd?.trim()) {
          stmt = s;
          break;
        }
        // 附件/登录页不做第二次重抓（结果不会变，只白烧一次导航预算）
        if (isAttachmentsOnlyPage(pr.html)) {
          attachmentsOnly = true;
          recordAttachmentLinks(id, pr.html, (g.links || []).map((l) => l.index));
          break;
        }
        if (GATE_RE.test(pr.html) && !loginDone && args.login && depth === 0 && (await login())) {
          return fetchGym(c, wid, depth + 1); // 登录墙：登录后整场重试
        }
      }
      if (!stmt) {
        fail(key, attachmentsOnly ? ATTACH_ONLY_REASON : 'statement empty/not parsed', {
          final: attachmentsOnly,
        });
        continue;
      }
      saveProblem(PLATFORM, {
        id: pid,
        platform: PLATFORM,
        contestId: id,
        index: link.index,
        title: stmt.title ?? sanitizeRowTitle(link.title) ?? null,
        titleZh: null,
        url: `${CF}/gym/${id}/problem/${link.index}`,
        difficulty: null,
        tags: [],
        points: stmt.points ?? null,
        timeLimitMs: stmt.timeLimitMs ?? null,
        memoryLimitMb: stmt.memoryLimitMb ?? null,
        statementMd: stmt.statementMd,
        statementZhMd: null,
        samples: cleanSamples(stmt.samples),
        language: 'en',
        fetchedAt: new Date().toISOString(),
      });
      succeed(key);
      state.stats.problemsFetched++;
      fetched++;
    }
    state.stats.gymsFetched++;
    doneGyms++;
    // 每场都落盘：题面文件已写但 contests.json 未同步时，索引会落后于磁盘
    // （文件成孤儿，监控页面数虚高）。单场写 ~1MB，成本可接受。
    flushContests();
    saveAttempts();
    // 老场 ID 补扫与题面回填交错推进：每 20 场题面推 20 个老 ID 探测，
    // 否则 7000 个 ID 的补扫要等题面队列整个跑完才开始
    if (doneGyms % 20 === 0 && !stopping && !skipSweep) await sweepIds(20);
    if (doneGyms % 10 === 0) {
      saveState();
      log(
        'cf-gyms',
        `progress: gyms=${doneGyms}/${jobs.length} problemPages=${fetchedPages} elapsed=${Math.round((Date.now() - startedAt) / 60000)}min`,
      );
    }
    log('cf-gyms', `gym/${id}: fetched=${fetched} total=${g.links.length}`);
  }

  async function worker(wid) {
    for (;;) {
      if (stopping) return;
      if (deadline && Date.now() > deadline) return;
      if (maxProblemPages && fetchedPages >= maxProblemPages) return;
      const c = nextJob();
      if (!c) return;
      try {
        await fetchGym(c, wid);
      } catch (e) {
        log('cf-gyms', `gym/${c.id} worker error: ${String(e).slice(0, 140)}`);
        fail(`/gym/${c.id}`, String(e).slice(0, 150));
        await relaunch().catch(() => {});
      }
    }
  }

  await ensureBrowser();
  while (pages.length < concurrency) pages.push(await newPage());
  await Promise.all(Array.from({ length: concurrency }, (_, i) => worker(i)));
  flushContests();
  saveState();
  saveAttempts();
  log('cf-gyms', `problems phase done: gyms=${doneGyms} pages=${fetchedPages} elapsed=${Math.round((Date.now() - startedAt) / 60000)}min`);
  return { fetchedPages, doneGyms };
}

/* ---------------- 校验 ---------------- */

function verify({ failOnGaps }) {
  // 定向过滤（--title-match / --since）：只对命中集合报缺口；不传时 cs === contests()。
  const cs = gymMatcher ? contests().filter((c) => isMatchedGym(c, gymMatcher)) : contests();
  const counts = {};
  const gaps = [];
  const warnings = [];
  let skippedPull = 0;
  for (const c of cs) {
    const s = c.gymStatus ?? 'unknown';
    counts[s] = (counts[s] ?? 0) + 1;
    if (['restricted', 'deleted', 'upcoming', 'no-problems-visible', 'empty'].includes(s)) continue;
    // 准入规则 2 判定不达标：不拉题面是预期行为，不算缺口（include 过滤时被覆盖，不跳过）
    if (!includeFilter && c.pullDecision && !c.pullDecision.eligible) {
      skippedPull++;
      continue;
    }
    if (!c.problems.length) {
      warnings.push(`gym/${c.id} status=${s} 无题目记录`);
      continue;
    }
    for (const pid of c.problems) {
      if (!problemComplete(PLATFORM, pid)) {
        gaps.push({ gym: c.id, index: pid.slice(String(c.id).length), key: attemptKeyFor(c.id, pid.slice(String(c.id).length)) });
      }
    }
  }
  const reused = cs.reduce(
    (acc, c) => acc + c.problems.filter((pid) => loadProblem(PLATFORM, pid)?.reuseOf).length,
    0,
  );
  const metaIncomplete = cs.filter((c) => !c.title || (c.listed && c.gymStatus !== 'deleted' && c.startTime == null)).length;
  log(
    'cf-gyms',
    `verify: contests=${cs.length}${
      gymMatcher
        ? ` (${gymMatcher.cnXcpcTier ? `cnXcpc=${gymMatcher.cnXcpcTier} ` : ''}titleMatch=${gymMatcher.titlePattern ?? '*'}${gymMatcher.excludePattern ? ` exclude=${gymMatcher.excludePattern}` : ''} since=${gymMatcher.since ?? '-'})`
        : ''
    } status=${JSON.stringify(counts)} gaps=${gaps.length} warnings=${warnings.length} skippedPull=${skippedPull} reused=${reused} metaIncomplete=${metaIncomplete}`,
  );
  for (const w of warnings.slice(0, 20)) log('cf-gyms', `  warn: ${w}`);
  for (const g of gaps.slice(0, 30)) log('cf-gyms', `  gap: gym/${g.gym} problem ${g.index} (${attempts[g.key]?.lastError ?? 'incomplete'})`);
  if (gaps.length > 30) log('cf-gyms', `  ... and ${gaps.length - 30} more gaps`);
  saveAttempts();
  if (failOnGaps && gaps.length) {
    log('cf-gyms', 'verify FAILED: gaps remain (exit 1)');
    return { gaps, exit: 1 };
  }
  return { gaps, exit: 0 };
}

/* ---------------- 状态打印 ---------------- */

function printStatus() {
  const cs = contests();
  const byStatus = {};
  for (const c of cs) byStatus[c.gymStatus ?? 'unknown'] = (byStatus[c.gymStatus ?? 'unknown'] ?? 0) + 1;
  const problemsTotal = cs.reduce((acc, c) => acc + c.problems.length, 0);
  const problemsDone = cs.reduce((acc, c) => acc + c.problems.filter((pid) => problemComplete(PLATFORM, pid)).length, 0);
  const out = {
    mode: 'status',
    contests: cs.length,
    byStatus,
    problemsTotal,
    problemsDone,
    problemsPending: problemsTotal - problemsDone,
    sweptMaxId: sweepState.sweptMaxId,
    deletedCount: sweepState.deletedIds.length,
    lastFullListingAt: state.lastFullListingAt,
    attemptFailures: Object.keys(attempts).length,
    stats: state.stats,
  };
  // 未传 --title-match / --since 时不追加字段，保持原输出结构。
  if (gymMatcher) {
    const matched = cs.filter((c) => isMatchedGym(c, gymMatcher));
    const mTotal = matched.reduce((acc, c) => acc + c.problems.length, 0);
    const mDone = matched.reduce(
      (acc, c) => acc + c.problems.filter((pid) => problemComplete(PLATFORM, pid)).length,
      0,
    );
    const TERMINAL = new Set(['restricted', 'deleted', 'no-problems-visible', 'empty', 'upcoming']);
    const mGymsPending = matched.filter(
      (c) =>
        !TERMINAL.has(c.gymStatus ?? 'unknown') &&
        !exhausted(`/gym/${c.id}`) &&
        (!c.problems.length || c.problems.some((pid) => !problemComplete(PLATFORM, pid))),
    ).length;
    const mGymsComplete = matched.filter(
      (c) => c.problems.length > 0 && c.problems.every((pid) => problemComplete(PLATFORM, pid)),
    ).length;
    Object.assign(out, {
      titleMatch: gymMatcher.titlePattern,
      cnXcpc: gymMatcher.cnXcpcTier,
      since: gymMatcher.since,
      matchedContests: matched.length,
      matchedProblemsTotal: mTotal,
      matchedProblemsDone: mDone,
      matchedProblemsPending: mTotal - mDone,
      matchedGymsPending: mGymsPending,
      matchedGymsComplete: mGymsComplete,
    });
    if (gymMatcher.excludePattern) out.excludeTitleMatch = gymMatcher.excludePattern;
  }
  console.log(JSON.stringify(out, null, 2));
}

/* ---------------- 主流程 ---------------- */

async function main() {
  fs.mkdirSync(path.join(DATA, 'problems'), { recursive: true });
  state.stats.runs++;
  const startedAt = Date.now();

  if (MODE === 'status') {
    printStatus();
    return;
  }

  if (MODE === 'attachments') {
    try {
      await fetchAttachmentsPhase({ minutes: args.minutes });
    } finally {
      pruneCompletedAttempts();
      saveState();
      saveAttempts();
      await ctx?.close().catch(() => {});
    }
    return;
  }

  if (MODE === 'verify') {
    if (args.repair) {
      // 先清零缺漏账本再回填，之后复验
      for (const c of contests())
        for (const pid of c.problems)
          if (!problemComplete(PLATFORM, pid)) {
            const key = attemptKeyFor(c.id, pid.slice(String(c.id).length));
            if (attempts[key]) {
              delete attempts[key];
              attemptsDeleted.add(key);
            }
          }
      attemptsDirty = true;
      saveAttempts();
      await fetchProblemsPhase({
        limitGyms: args.limitGyms,
        maxProblemPages: args.maxProblemPages ?? 3000,
        minutes: args.minutes,
      });
    }
    const { exit } = verify({ failOnGaps: true });
    process.exitCode = exit;
    return;
  }

  await ensureBrowser();
  try {
    // 准入规则 2 的官方判定依赖 kind 元数据：进题面阶段前先用官方 API 批量补全
    await enrichGymsFromApi();
    if (MODE === 'full') {
      await scanListing(args.listingPages ?? Infinity);
      if (!skipSweep) await sweepIds(args.sweepLimit ?? Infinity);
      await fetchProblemsPhase({
        limitGyms: args.limitGyms,
        maxProblemPages: args.maxProblemPages,
        minutes: args.minutes,
      });
    } else if (MODE === 'problems') {
      // 只跑题面阶段：不碰 /gyms/page/N（那是最容易触发质询的入口），新赛收录交给 CI 增量。
      // 但 ID 补扫不能完全不做（零缺漏契约）：每轮先推进一步 200 个老 ID 探测，
      // 7000 个 ID 约 35 轮跑完 —— supervisor 每轮重启自动续上。--no-sweep 可显式关闭。
      if (!skipSweep) await sweepIds(args.sweepLimit ?? 200);
      await fetchProblemsPhase({
        limitGyms: args.limitGyms,
        maxProblemPages: args.maxProblemPages ?? Infinity,
        minutes: args.minutes,
      });
    } else {
      // incremental（CI 默认）
      await scanListing(args.listingPages ?? Math.min(3, state.listingPageCount || 3));
      if (!skipSweep) await sweepIds(args.sweepLimit ?? 300);
      await fetchProblemsPhase({
        limitGyms: args.limitGyms,
        maxProblemPages: args.maxProblemPages ?? 400,
        minutes: args.minutes ?? 38,
      });
    }
  } finally {
    pruneCompletedAttempts();
    saveState();
    saveAttempts();
    log('cf-gyms', `run done in ${Math.round((Date.now() - startedAt) / 1000)}s`);
    await ctx?.close().catch(() => {});
  }
}

process.on('SIGINT', () => {
  if (stopping) process.exit(130);
  stopping = true;
  log('cf-gyms', 'SIGINT — 完成当前抓取后存档退出…');
});
process.on('SIGTERM', () => {
  stopping = true;
});

main().then(async () => {
  if (args.noTranslate || stopping) return;
  const { judgeFetchedProblems } = await import('./lib/judges.mjs');
  await judgeFetchedProblems();
}).catch((e) => {
  log('cf-gyms', `FATAL: ${e.stack ?? e}`);
  saveState();
  saveAttempts();
  process.exitCode = 2;
});
