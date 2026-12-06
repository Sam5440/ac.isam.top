#!/usr/bin/env node
/**
 * 牛客历史比赛 / 题面补齐（匿名浏览器，无任何用户账号数据）。
 *
 *   node scripts/nowcoder-history.mjs [--scan] [--times] [--statements]
 *        [--minutes N] [--budget 400] [--floor 10000] [--pages N] [--status]
 *
 * 三种模式（不传模式参数时全部执行，顺序 scan → times → statements）：
 *
 *  --scan       枚举历史官方比赛并写 data/nowcoder/contests.json。
 *               首选已结束比赛列表页 /acm/contest/vip-end-index（SSR，46 页 × 30 条，
 *               卡片 data-json 自带毫秒时间戳）；列表不可用时回退 contest id 降序探测
 *               （problem-list JSON 判断存在性，页面标题必须命中 isOfficialNowcoderTitle）。
 *  --times      给 startTime 为 null 的存量比赛补开始时间/时长（访问比赛页解析）。
 *  --statements 按比赛时间倒序补题面：problem-list → 题面 HTML → parseNowcoderStatementHtml
 *               → saveProblem；已完整的题跳过，失败保留旧数据。--budget 控制本轮题数。
 *  --status     只打印本机统计（不发请求）。
 *
 * 断点续跑：游标/进度写 .cache/nowcoder-history/scan.json，失败 URL 记
 * .cache/nowcoder-history/failures.json（已 gitignore）。--minutes 到点或 SIGTERM
 * 时保存游标后退出，下轮从断点继续。
 *
 * 纪律：匿名 context（不加载 profile / cookie / 凭证）；只写 data/nowcoder/**；
 * 已有比赛字段只补 null（startTime/duration/titleZh）与题目并集，绝不覆盖已有值；
 * 题面只在重抓成功时写盘，失败不碰旧文件。
 */

import {
  isOfficialNowcoderTitle,
  isPaidNowcoderStatement,
  isZhTitle,
  nowcoderContestUrl,
  nowcoderProblemUrl,
  parseNowcoderContestList,
  parseNowcoderContestPage,
  parseNowcoderListPagination,
  parseNowcoderProblemList,
  parseNowcoderStatementHtml,
} from './lib/nowcoder.mjs';
import { withNowcoderBrowser } from './lib/nowcoder-browser.mjs';
import { loadContests, saveContests, problemComplete, saveProblem } from './lib/store.mjs';
import { log, parseArgs, readJson, rnd, sleep, writeJson } from './lib/util.mjs';

import path from 'node:path';
import fs from 'node:fs';

const NC = 'https://ac.nowcoder.com';
const CACHE_DIR = path.resolve(process.cwd(), '.cache/nowcoder-history');
const SCAN_STATE_FILE = path.join(CACHE_DIR, 'scan.json');
const FAIL_FILE = path.join(CACHE_DIR, 'failures.json');
const PAID_FILE = path.join(CACHE_DIR, 'paid.json');
const RUN_FILE = path.join(CACHE_DIR, 'last-run.json');
const PID_FILE = path.join(CACHE_DIR, 'run.pid');

/** 已结束比赛列表（SSR，page 从 1 开始，每页 30 条）。 */
const LIST_URL = (page) =>
  `${NC}/acm/contest/vip-end-index?rankTypeFilter=-1&onlyCreateFilter=false&topCategoryFilter=13&categoryFilter=-1&signUpFilter=&orderType=DESC&page=${page}`;
const PROBLEM_LIST_URL = (id) => `${NC}/acm/contest/problem-list?token=&id=${id}`;
const STMT_URL = (id, index) => nowcoderProblemUrl(id, index);

const args = parseArgs(process.argv.slice(2));
const MINUTES = Number(args.minutes ?? 0);
const BUDGET = args.budget == null ? 400 : Number(args.budget);
const FLOOR = Number(args.floor ?? 10000);
const MAX_PAGES = args.pages == null ? Infinity : Number(args.pages);
const STATUS_ONLY = Boolean(args.status);

// 无参数 = 全跑；显式传任一模式参数时只跑指定的（--status 除外）。
const explicit =
  args.scan != null || args.times != null || args.statements != null;
const MODES = {
  scan: explicit ? Boolean(args.scan) : true,
  times: explicit ? Boolean(args.times) : true,
  statements: explicit ? Boolean(args.statements) : true,
};

const deadline = MINUTES > 0 ? Date.now() + MINUTES * 60000 : Infinity;
let stopRequested = false;
const outOfTime = () => stopRequested || Date.now() >= deadline;

const LIST_PAGE_BATCH = 4;
const ID_BATCH = 20;
const LIST_CONCURRENCY = 3;
const STMT_CONCURRENCY = 4;

const stats = {
  startedAt: new Date().toISOString(),
  minutes: MINUTES || null,
  modes: Object.entries(MODES).filter(([, v]) => v).map(([k]) => k),
  scan: {
    pages: 0,
    idsProbed: 0,
    candidates: 0,
    added: 0,
    updated: 0,
    skippedNonOfficial: 0,
    skippedEmpty: 0,
    skippedNoList: 0,
  },
  times: { checked: 0, filled: 0, failed: 0, skippedRehearsal: 0 },
  statements: { contestLists: 0, saved: 0, failed: 0, skippedComplete: 0, skippedPaid: 0 },
  failures: { scan: 0, times: 0, statements: 0 },
};

// ---------- 失败账本 ----------

let failures = readJson(FAIL_FILE) || {};
for (const k of ['scan', 'times', 'statements']) failures[k] = failures[k] || [];

function recordFailure(mode, entry) {
  failures[mode].push({ ...entry, at: new Date().toISOString() });
  if (failures[mode].length > 1000) failures[mode] = failures[mode].slice(-1000);
  stats.failures[mode]++;
}

const saveFailures = () => writeJson(FAIL_FILE, failures);

/** 付费比赛（题面仅对购买者可见）的 id 集合：命中后整场跳过，不再逐题重试。 */
const paidContests = new Set((readJson(PAID_FILE) || []).map(String));
const savePaid = () => writeJson(PAID_FILE, [...paidContests]);

// ---------- data/nowcoder 存储（批量合并，等价 upsert 语义） ----------

const byId = new Map(loadContests('nowcoder').map((c) => [String(c.id), c]));
const dirty = new Set();

const pidOf = (contestId, index) => `nc${contestId}p${String(index).toLowerCase()}`;

/**
 * 合并比赛：已有记录只补 null 字段（startTime/durationSeconds/titleZh）与题目并集，
 * 绝不覆盖已有标题/时间；新记录补全字段后写入。返回 'added' | 'updated' | 'unchanged'。
 */
function mergeContest(incoming) {
  const id = String(incoming.id);
  const cur = byId.get(id);
  if (!cur) {
    byId.set(id, {
      id,
      platform: 'nowcoder',
      title: incoming.title,
      titleZh: isZhTitle(incoming.title) ? incoming.title : null,
      startTime: incoming.startTime ?? null,
      durationSeconds: incoming.durationSeconds ?? null,
      ratedRange: null,
      url: nowcoderContestUrl(id),
      problems: [...new Set(incoming.problems || [])],
    });
    dirty.add(id);
    return 'added';
  }
  let changed = false;
  if (!cur.startTime && incoming.startTime) {
    cur.startTime = incoming.startTime;
    changed = true;
  }
  if (!cur.durationSeconds && incoming.durationSeconds) {
    cur.durationSeconds = incoming.durationSeconds;
    changed = true;
  }
  if (!cur.titleZh && isZhTitle(cur.title)) {
    cur.titleZh = cur.title;
    changed = true;
  }
  if (incoming.problems?.length) {
    const set = new Set(cur.problems || []);
    for (const p of incoming.problems) {
      if (!set.has(p)) {
        set.add(p);
        cur.problems = cur.problems || [];
        cur.problems.push(p);
        changed = true;
      }
    }
  }
  if (changed) dirty.add(id);
  return changed ? 'updated' : 'unchanged';
}

function flushContests() {
  if (!dirty.size) return;
  saveContests('nowcoder', [...byId.values()]);
  log('store', `已写 data/nowcoder/contests.json（合并 ${dirty.size} 场）`);
  dirty.clear();
}

// ---------- 工具 ----------

function jsonOrNull(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function problemListOf(fetchInPage, contestId) {
  const res = await fetchInPage([PROBLEM_LIST_URL(contestId)], { concurrency: 1, gapMs: 0 });
  const text = res[0]?.text || '';
  if (!text) throw new Error(`problem-list empty (status ${res[0]?.status ?? 0})`);
  return parseNowcoderProblemList(jsonOrNull(text.replace(/^\uFEFF/, '')) ?? { code: -1 });
}

const startMs = (c) => {
  const ms = Date.parse(c.startTime || '');
  return Number.isFinite(ms) ? ms : 0;
};

/** 时间倒序；无时间的排在后面（同无时间时按 id 倒序）。 */
function contestOrder(list) {
  return [...list].sort((a, b) => {
    const tb = startMs(b);
    const ta = startMs(a);
    if (tb !== ta) return tb - ta;
    return Number(b.id) - Number(a.id);
  });
}

// ---------- --scan ----------

/** 列表模式：vip-end-index SSR 分页。返回 true 表示列表可用。 */
async function scanByList({ fetchInPage }) {
  const state = readJson(SCAN_STATE_FILE) || {};
  const probe = await fetchInPage([LIST_URL(1)], { concurrency: 1, gapMs: 0 });
  const firstHtml = probe[0]?.text || '';
  const firstCards = firstHtml ? parseNowcoderContestList(firstHtml) : [];
  if (!firstCards.length) {
    log('scan', '已结束比赛列表不可用（无卡片）→ 回退 ID 探测');
    recordFailure('scan', { url: LIST_URL(1), reason: 'list-unavailable' });
    return false;
  }

  const pag = parseNowcoderListPagination(firstHtml);
  const lastPage = Math.min(pag?.lastPage || 1, MAX_PAGES);
  let page = Number(state.listNextPage) || 1;
  if (page < 1 || page > lastPage) page = 1;
  writeJson(SCAN_STATE_FILE, { ...state, listNextPage: page, lastPage, updatedAt: new Date().toISOString() });
  log('scan', `列表可用：共 ${lastPage} 页（每页 30 场），从第 ${page} 页开始`);

  let pagesDone = 0;
  for (let p = page; p <= lastPage; p += LIST_PAGE_BATCH) {
    if (outOfTime()) {
      writeJson(SCAN_STATE_FILE, { ...(readJson(SCAN_STATE_FILE) || {}), listNextPage: p });
      log('scan', `到点/中断：游标停在第 ${p} 页`);
      break;
    }
    const pageNo = [];
    for (let q = p; q < Math.min(p + LIST_PAGE_BATCH, lastPage + 1); q++) pageNo.push(q);
    const res = await fetchInPage(pageNo.map(LIST_URL), { concurrency: LIST_CONCURRENCY, gapMs: 500 });
    const cards = [];
    res.forEach((r, i) => {
      const parsed = r.text ? parseNowcoderContestList(r.text) : [];
      if (!parsed.length) {
        recordFailure('scan', { url: LIST_URL(pageNo[i]), reason: `list-page-empty status=${r.status}` });
        return;
      }
      stats.scan.pages++;
      cards.push(...parsed);
    });

    // 新比赛需要 problem-list 补题目清单；已有比赛只补时间，不再请求。
    const fresh = cards.filter((c) => !byId.has(String(c.id)));
    const listByContest = new Map();
    if (fresh.length) {
      const lists = await fetchInPage(
        fresh.map((c) => PROBLEM_LIST_URL(c.id)),
        { concurrency: 4, gapMs: 300 },
      );
      fresh.forEach((c, i) => {
        const data = jsonOrNull(lists[i]?.text || '');
        try {
          listByContest.set(String(c.id), parseNowcoderProblemList(data ?? { code: -1 }));
        } catch (e) {
          // 题单未知（网络/接口异常）：不 set，新比赛留到下轮再试
          recordFailure('scan', { id: c.id, url: PROBLEM_LIST_URL(c.id), reason: `problem-list: ${e.message}` });
        }
      });
    }

    for (const c of cards) {
      const known = byId.has(String(c.id));
      const list = listByContest.get(String(c.id));
      // 新比赛必须先拿到题单：课程习题集这类返回空题的条目不是比赛，不落库
      if (!known && list === undefined) {
        stats.scan.skippedNoList++;
        continue;
      }
      if (!known && list.length === 0) {
        stats.scan.skippedEmpty++;
        continue;
      }
      const problems = (list || []).map((x) => pidOf(c.id, x.index));
      const result = mergeContest({ ...c, problems });
      if (result === 'added') stats.scan.added++;
      else if (result === 'updated') stats.scan.updated++;
    }
    pagesDone += pageNo.length;
    flushContests();

    const next = p + pageNo.length;
    writeJson(SCAN_STATE_FILE, {
      ...(readJson(SCAN_STATE_FILE) || {}),
      listNextPage: next,
      lastPage,
      updatedAt: new Date().toISOString(),
    });
    log(
      'scan',
      `第 ${pageNo[0]}–${pageNo[pageNo.length - 1]} 页：新增 ${stats.scan.added}，补时间 ${stats.scan.updated}，累计比赛 ${byId.size}`,
    );
  }

  if (pagesDone && !outOfTime() && page + pagesDone > lastPage) {
    // 完整走完一遍：下次从第 1 页重新核对（列表本身很便宜，也能兜住漏页）。
    writeJson(SCAN_STATE_FILE, {
      ...(readJson(SCAN_STATE_FILE) || {}),
      listNextPage: 1,
      lastCompletedAt: new Date().toISOString(),
    });
    log('scan', '列表已完整扫完一遍');
  }
  return true;
}

/** 回退：contest id 降序探测（problem-list 判存在，标题过滤官方赛事）。 */
async function scanById({ fetchInPage }) {
  const state = readJson(SCAN_STATE_FILE) || {};
  const maxKnown = Math.max(144000, ...byId.keys().map((k) => Number(k) || 0));
  let nextId = Number(state.nextId) || maxKnown;
  const started = nextId;
  log('scan', `ID 降序探测：${nextId} → ${FLOOR}（本轮上限 ${args.probe ?? 3000}）`);

  const maxProbe = Number(args.probe ?? 3000);
  let probed = 0;
  while (nextId >= FLOOR && probed < maxProbe && !outOfTime()) {
    const ids = [];
    for (let i = 0; i < ID_BATCH && nextId >= FLOOR; i++, nextId--) ids.push(nextId);
    const res = await fetchInPage(ids.map(PROBLEM_LIST_URL), { concurrency: 5, gapMs: 250 });

    const candidates = [];
    res.forEach((r, i) => {
      const id = ids[i];
      if (byId.has(String(id))) return; // 已入库，无需再取页面
      const data = jsonOrNull(r.text || '');
      try {
        const list = parseNowcoderProblemList(data ?? { code: -1 });
        if (list.length) candidates.push({ id, list });
      } catch {
        if (!r.text) recordFailure('scan', { id, url: PROBLEM_LIST_URL(id), reason: `probe status=${r.status}` });
      }
    });
    probed += ids.length;
    stats.scan.idsProbed += ids.length;
    stats.scan.candidates += candidates.length;

    if (candidates.length) {
      const pages = await fetchInPage(
        candidates.map((c) => nowcoderContestUrl(c.id)),
        { concurrency: 4, gapMs: 400 },
      );
      pages.forEach((r, i) => {
        const { id, list } = candidates[i];
        const parsed = r.text ? parseNowcoderContestPage(r.text, id) : null;
        if (!parsed) {
          recordFailure('scan', { id, url: r.url, reason: 'contest-page-parse' });
          return;
        }
        if (!isOfficialNowcoderTitle(parsed.title)) {
          stats.scan.skippedNonOfficial++;
          return;
        }
        const result = mergeContest({ ...parsed, problems: list.map((x) => pidOf(id, x.index)) });
        if (result === 'added') stats.scan.added++;
        else if (result === 'updated') stats.scan.updated++;
      });
      flushContests();
    }

    if (probed % 50 < ID_BATCH) {
      log(
        'scan',
        `探测 ${probed} 个 id（${ids[ids.length - 1]}–${ids[0]}）：候选 ${candidates.length}，新增 ${stats.scan.added}，跳过非官方 ${stats.scan.skippedNonOfficial}`,
      );
    }
    writeJson(SCAN_STATE_FILE, {
      ...(readJson(SCAN_STATE_FILE) || {}),
      nextId,
      idScanStartedAt: started,
      idScanned: (Number(state.idScanned) || 0) + probed,
      updatedAt: new Date().toISOString(),
    });
  }
  flushContests();
}

async function runScan(ctx) {
  const ok = await scanByList(ctx);
  if (!ok) await scanById(ctx);
}

// ---------- --times ----------

/**
 * 「内测」是周赛正赛前的演练场：比赛页是模板页，pageInfo.startTime 对全部 71 场
 * 都是同一个值（2026-12 实测 2025-02-02T02:00:00Z），属页面默认值而不是真实时间。
 * 这类比赛宁可留 null，也不能把模板值写进库。
 */
const isRehearsalTitle = (title) => /内测/.test(String(title || ''));

/** 同一轮里同一 startTime 出现超过这么多次 → 判定模板值，回滚不写。 */
const SHARED_TIME_LIMIT = 5;

async function runTimes({ fetchInPage }) {
  const all = [...byId.values()].filter((c) => !c.startTime);
  const todo = all.filter((c) => !isRehearsalTitle(c.title));
  log(
    'times',
    `startTime 为 null 的存量比赛 ${all.length} 场（内测 ${all.length - todo.length} 场按模板页跳过，保持 null）`,
  );
  const filledThisRun = new Map(); // startTime → [contestId]
  for (let i = 0; i < todo.length; i += 5) {
    if (outOfTime()) {
      log('times', `到点/中断：已完成 ${stats.times.checked}/${todo.length}`);
      break;
    }
    const chunk = todo.slice(i, i + 5);
    const res = await fetchInPage(
      chunk.map((c) => nowcoderContestUrl(c.id)),
      { concurrency: 3, gapMs: 400 },
    );
    res.forEach((r, k) => {
      const c = chunk[k];
      stats.times.checked++;
      const parsed = r.text ? parseNowcoderContestPage(r.text, c.id) : null;
      if (!parsed) {
        stats.times.failed++;
        recordFailure('times', { id: c.id, url: r.url, reason: `parse status=${r.status}` });
        return;
      }
      if (!parsed.startTime) {
        stats.times.failed++;
        recordFailure('times', { id: c.id, url: r.url, reason: 'no-start-time' });
        return;
      }
      // 内测/模板值：解析出的标题带「内测」时丢弃时间
      if (isRehearsalTitle(parsed.title) || isRehearsalTitle(c.title)) {
        stats.times.skippedRehearsal++;
        return;
      }
      if (mergeContest({ id: c.id, startTime: parsed.startTime, durationSeconds: parsed.durationSeconds }) === 'updated') {
        stats.times.filled++;
        const ids = filledThisRun.get(parsed.startTime) || [];
        ids.push(c.id);
        filledThisRun.set(parsed.startTime, ids);
      }
    });
    if (stats.times.checked % 50 < 5) {
      log('times', `已检查 ${stats.times.checked}/${todo.length}，补全 ${stats.times.filled}，失败 ${stats.times.failed}`);
    }
    flushContests();
    await sleep(rnd(200, 500));
  }

  // 同一轮里同一时间戳成片出现 = 页面模板值，回滚这些「补全」
  for (const [time, ids] of filledThisRun) {
    if (ids.length <= SHARED_TIME_LIMIT) continue;
    for (const id of ids) {
      const c = byId.get(String(id));
      if (c) {
        c.startTime = null;
        dirty.add(String(id));
        recordFailure('times', { id, url: nowcoderContestUrl(id), reason: `shared-template-time ${time}` });
        stats.times.filled--;
        stats.times.skippedRehearsal++;
      }
    }
    log('times', `⚠ ${time} 被 ${ids.length} 场比赛共用 → 判定模板值，已回滚 ${ids.length} 场`);
  }
  flushContests();
}

// ---------- --statements ----------

function buildProblem(contestId, p, st, url) {
  return {
    id: pidOf(contestId, p.index),
    platform: 'nowcoder',
    contestId,
    index: p.index,
    title: p.title,
    // 与 runNowcoder() 完全一致：中文题译文=原文并标 translateModel；
    // 英文题（ICPC 系）译文/译名留空，交给翻译管线与站内 MT。
    titleZh: st.language === 'zh' && isZhTitle(p.title) ? p.title : null,
    url,
    difficulty: null,
    tags: [],
    timeLimitMs: st.timeLimitMs,
    memoryLimitMb: st.memoryLimitMb,
    statementMd: st.statementMd,
    statementZhMd: st.statementZhMd,
    samples: st.samples,
    language: st.language,
    ...(st.statementZhMd ? { translateModel: '官方原文' } : {}),
    fetchedAt: new Date().toISOString(),
  };
}

async function runStatements({ fetchInPage }) {
  const order = contestOrder([...byId.values()]);
  log('statements', `按比赛时间倒序遍历 ${order.length} 场，本轮预算 ${BUDGET} 题`);
  for (const c of order) {
    if (outOfTime() || stats.statements.saved >= BUDGET) break;
    if (paidContests.has(String(c.id))) {
      stats.statements.skippedPaid++;
      continue;
    }

    let list;
    try {
      list = await problemListOf(fetchInPage, c.id);
      stats.statements.contestLists++;
    } catch (e) {
      recordFailure('statements', { id: c.id, url: PROBLEM_LIST_URL(c.id), reason: `list: ${e.message}` });
      continue;
    }
    if (list.length) mergeContest({ id: c.id, problems: list.map((x) => pidOf(c.id, x.index)) });

    const missing = list.filter((p) => !problemComplete('nowcoder', pidOf(c.id, p.index)));
    stats.statements.skippedComplete += list.length - missing.length;
    if (!missing.length) continue;

    const take = missing.slice(0, Math.max(0, BUDGET - stats.statements.saved));
    const res = await fetchInPage(
      take.map((p) => STMT_URL(c.id, p.index)),
      { concurrency: STMT_CONCURRENCY, gapMs: 300 },
    );

    // 付费比赛：整场题面都不可见，记一次失败并加入跳过表，别把预算烧在逐题重试上
    if (res.some((r) => isPaidNowcoderStatement(r.text))) {
      paidContests.add(String(c.id));
      savePaid();
      stats.statements.skippedPaid++;
      recordFailure('statements', {
        id: c.id,
        url: nowcoderContestUrl(c.id),
        reason: 'paid-contest',
      });
      log('statements', `跳过付费比赛 #${c.id} ${c.title}`);
      continue;
    }

    res.forEach((r, i) => {
      const p = take[i];
      const pid = pidOf(c.id, p.index);
      try {
        const st = parseNowcoderStatementHtml(r.text, r.url);
        saveProblem('nowcoder', buildProblem(c.id, p, st, r.url));
        stats.statements.saved++;
      } catch (e) {
        stats.statements.failed++;
        recordFailure('statements', { id: pid, url: r.url, reason: e.message, status: r.status });
      }
    });
    flushContests();
    if (stats.statements.saved % 25 < take.length) {
      log(
        'statements',
        `已保存 ${stats.statements.saved}/${BUDGET}，失败 ${stats.statements.failed}（最近比赛 #${c.id}）`,
      );
    }
    await sleep(rnd(150, 400));
  }
  log('statements', `本轮保存题面 ${stats.statements.saved} 道，失败 ${stats.statements.failed} 道`);
}

// ---------- --status ----------

function printStatus() {
  const contests = loadContests('nowcoder');
  const referenced = new Set(contests.flatMap((c) => c.problems || []));
  const complete = [...referenced].filter((pid) => problemComplete('nowcoder', pid));
  const state = readJson(SCAN_STATE_FILE) || {};
  const fail = readJson(FAIL_FILE) || {};
  console.log(
    JSON.stringify(
      {
        contests: contests.length,
        contestsWithoutStartTime: contests.filter((c) => !c.startTime).length,
        contestsWithoutDuration: contests.filter((c) => !c.durationSeconds).length,
        referencedProblems: referenced.size,
        completeStatements: complete.length,
        missingStatements: referenced.size - complete.length,
        scanState: state,
        failures: Object.fromEntries(Object.entries(fail).map(([k, v]) => [k, (v || []).length])),
      },
      null,
      2,
    ),
  );
}

// ---------- 主流程 ----------

process.on('SIGTERM', () => {
  stopRequested = true;
  log('exit', '收到 SIGTERM：当前批次完成后存档退出');
});
process.on('SIGINT', () => {
  stopRequested = true;
  log('exit', '收到 SIGINT：当前批次完成后存档退出');
});

async function main() {
  if (STATUS_ONLY) {
    printStatus();
    return;
  }
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.writeFileSync(PID_FILE, `${process.pid}\n`);
  log(
    'nowcoder-history',
    `模式 ${stats.modes.join('+')}${MINUTES ? `，时限 ${MINUTES} 分钟` : ''}（匿名浏览器，无账号凭据）`,
  );
  flushContests(); // 先落一次初始状态，保证中途失败也有基线

  let runError = null;
  try {
    await withNowcoderBrowser(
      async (ctx) => {
        if (MODES.scan) await runScan(ctx);
        if (!outOfTime() && MODES.times) await runTimes(ctx);
        if (!outOfTime() && MODES.statements) await runStatements(ctx);
      },
      {
        onBlocked: (url) => recordFailure('scan', { url, reason: 'blocked' }),
      },
    );
  } catch (e) {
    // SIGTERM/到点中断时浏览器被关闭，在途请求会抛错——这不是失败，正常存档退出
    runError = e;
    log('nowcoder-history', stopRequested ? '收到中断信号，已存档退出' : `✗ 中断：${e.message}`);
  }

  flushContests();
  saveFailures();
  const summary = {
    ...stats,
    finishedAt: new Date().toISOString(),
    elapsedSeconds: Math.round((Date.now() - Date.parse(stats.startedAt)) / 1000),
    contestsTotal: byId.size,
    stoppedEarly: Boolean(runError),
  };
  writeJson(RUN_FILE, summary);
  log(
    'nowcoder-history',
    `完成：新增比赛 ${stats.scan.added}，补时间 ${stats.times.filled}，题面 ${stats.statements.saved}，失败 ${stats.statements.failed}`,
  );
  console.log(JSON.stringify(summary, null, 2));
  if (runError && !stopRequested) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
