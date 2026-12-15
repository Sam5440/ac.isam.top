#!/usr/bin/env node
/**
 * 牛客历史比赛 / 题面补齐（匿名浏览器，无任何用户账号数据）。
 *
 *   node scripts/nowcoder-history.mjs [--scan] [--times] [--statements]
 *        [--minutes N] [--budget 400] [--floor 10000] [--pages N] [--status]
 *   node scripts/nowcoder-history.mjs --only-ids nc12548pc,nc5206ph   # 定向重抓
 *   node scripts/nowcoder-history.mjs --check-health                 # 冒烟：题单接口可用性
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
 *  --only-ids   定向重抓指定题目（`nc<比赛>p<题号>`），不受「整场已完整」跳过影响；
 *               只覆盖题面/样例，旧记录里的机器译文由 mergeRefetchedProblem 保留。
 *  --check-health 用一个已知可用的比赛 id 取一次题单，验证匿名上下文与接口（CI 冒烟）。
 *  --status     只打印本机统计（不发请求）。
 *
 * 断点续跑：游标/进度写 **data/nowcoder/history-state.json**（入库，CI 干净 checkout
 * 也能续跑；旧 .cache/nowcoder-history/scan.json 只读兼容、自动迁移一次）。失败 URL 记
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
  isSignupRequiredStatement,
  isZhTitle,
  nowcoderContestUrl,
  nowcoderProblemUrl,
  parseNowcoderContestList,
  parseNowcoderContestPage,
  parseNowcoderListPagination,
  parseNowcoderProblemList,
  parseNowcoderStatementHtml,
  parseJsonLoose,
  nextBreakerAction,
} from './lib/nowcoder.mjs';
import { withNowcoderBrowser } from './lib/nowcoder-browser.mjs';
import {
  ACCESS_STATE_PATH,
  HISTORY_STATE_PATH,
  accessCounts,
  mergeRefetchedProblem,
  planContest,
  readAccessState,
  readHistoryState,
  writeAccessState,
  writeHistoryState,
} from './lib/nowcoder-state.mjs';
import { loadContests, loadProblem, saveContests, problemComplete, saveProblem } from './lib/store.mjs';
import { loadEnv, log, parseArgs, readJson, rnd, sleep, writeJson } from './lib/util.mjs';

import path from 'node:path';
import fs from 'node:fs';

const NC = 'https://ac.nowcoder.com';
const CACHE_DIR = path.resolve(process.cwd(), '.cache/nowcoder-history');
const STOPPED_FILE = path.join(CACHE_DIR, 'STOPPED');
const FAIL_FILE = path.join(CACHE_DIR, 'failures.json');
const LISTS_FILE = path.join(CACHE_DIR, 'lists.json');
const RUN_FILE = path.join(CACHE_DIR, 'last-run.json');
const PID_FILE = path.join(CACHE_DIR, 'run.pid');

/** 题单缓存有效期：历史比赛的题单不会变，7 天内不重复请求（已完整的场次直接跳过）。 */
const LIST_CACHE_TTL_MS = 7 * 24 * 3600 * 1000;

/**
 * 熔断参数（2026-12-06 事故：长时间批量请求后浏览器上下文进入坏状态，
 * 每场 problem-list 都失败，一轮刷掉 300+ 条失败却 0 保存）。
 *  - 连续 5 场题单失败 → 关掉浏览器，sleep 60s 后重建全新匿名 context，
 *    先用已知可用的比赛 id 做健康检查，通过才继续；
 *  - 连续 20 场失败 → 判定为持续性故障，停止本轮并写 `.cache/nowcoder-history/STOPPED`；
 *  - 任何一次题单成功都会把连续计数清零。
 */
export const BREAKER = { rebuildAfter: 5, stopAfter: 20, healthId: 143199, maxRebuilds: 4 };
const streak = { listFailures: 0, lastOkContest: null, rebuilds: 0 };

class NeedRebuild extends Error {
  constructor(msg) {
    super(msg);
    this.name = 'NeedRebuild';
  }
}
class StopRun extends Error {
  constructor(msg) {
    super(msg);
    this.name = 'StopRun';
  }
}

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
// parseArgs 会把 --check-health 归一成 checkHealth（小驼峰）
const HEALTH_ONLY = Boolean(args.checkHealth);
// --only-ids nc12548pc,nc5206ph：定向重抓指定题目（不走整场遍历、不受「已完整」跳过影响）
const ONLY_IDS = args.onlyIds
  ? String(args.onlyIds)
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean)
  : [];

// 无参数 = 全跑；显式传任一模式参数时只跑指定的（--status 除外）。
const explicit =
  args.scan != null || args.times != null || args.statements != null || ONLY_IDS.length > 0;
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
    skippedKnownEmpty: 0,
    skippedNoList: 0,
  },
  times: { checked: 0, filled: 0, failed: 0, skippedRehearsal: 0 },
  statements: {
    contestLists: 0,
    cachedLists: 0,
    listRequests: 0,
    saved: 0,
    failed: 0,
    skippedComplete: 0,
    skippedCompleteContests: 0,
    skippedPaid: 0,
    skippedSignup: 0,
  },
  failures: { scan: 0, times: 0, statements: 0 },
  // 真实发出的页面/接口请求数（按 URL 计，含 goto 回退），CI 里用来看「账本省了多少」
  requests: { pages: 0 },
};

// ---------- 失败账本 ----------

let failures = readJson(FAIL_FILE) || {};
for (const k of ['scan', 'times', 'statements']) failures[k] = failures[k] || [];
// 启动时把历史账本按「对象+原因」去重（旧版本每次重试都追加一条）：保留最后一条并累加 count。
for (const k of Object.keys(failures)) {
  const seen = new Map();
  for (const e of failures[k]) {
    const key = `${e.id || ''}|${e.url || ''}|${e.reason || ''}`;
    const prev = seen.get(key);
    seen.set(key, { ...e, count: (prev?.count || 0) + (e.count || 1) });
  }
  failures[k] = [...seen.values()];
}

function recordFailure(mode, entry) {
  const at = new Date().toISOString();
  const key = (e) => `${e.id || ''}|${e.url || ''}|${e.reason || ''}`;
  const list = failures[mode];
  const k = key(entry);
  const i = list.findIndex((e) => key(e) === k);
  // 同一对象同一原因只保留一条（更新 at）：否则「每轮重试的同一个失败」会把
  // 账本刷成几百条重复，看不出真实失败原因分布。
  if (i >= 0) list[i] = { ...entry, at, count: (list[i].count || 1) + 1 };
  else list.push({ ...entry, at });
  if (list.length > 1000) failures[mode] = list.slice(-1000);
  stats.failures[mode]++;
}

const saveFailures = () => writeJson(FAIL_FILE, failures);

/**
 * 匿名不可见场次账本（付费 / 需报名 / 空题单）。
 *
 * 存 **`data/nowcoder/access-state.json`**（入库）：`.cache` 是瞬态的，CI 干净
 * checkout 后每轮都要重新探测 275 场（188 付费 + 73 需报名 + 14 空题单）。
 * 首次读到仓库文件时会自动把 `.cache/nowcoder-history/{paid,signup,empty-contests}.json`
 * 的旧账本并进来（并集、幂等），之后只写仓库文件。
 */
const accessBoot = readAccessState();
let access = accessBoot.state;
const saveAccess = () => {
  access = writeAccessState(access);
};

/** 付费比赛（题面仅对购买者可见）的 id 集合：命中后整场跳过，不再逐题重试。 */
const paidContests = new Set(Object.keys(access.paid));
/** 需要报名才能看题面的比赛 id（匿名拿不到题面，整场跳过，别每轮重试）。 */
const signupContests = new Set(Object.keys(access.signup));
const restricted = (id) => paidContests.has(String(id)) || signupContests.has(String(id));

const markPaid = (id, reason = 'paid-contest') => {
  const key = String(id);
  if (paidContests.has(key)) return;
  paidContests.add(key);
  access.paid[key] = { at: new Date().toISOString(), reason };
  saveAccess();
};
const markSignup = (id, reason = 'signup-required') => {
  const key = String(id);
  if (signupContests.has(key)) return;
  signupContests.add(key);
  access.signup[key] = { at: new Date().toISOString(), reason };
  saveAccess();
};

/**
 * 「题单为空、不是比赛」的条目（课程习题集等），`{ [id]: { at } }`。
 * 只影响 --scan：这类条目不在 contests.json 里，不做记忆的话每一轮扫描都会
 * 重新请求一次 problem-list（14 条 × 每轮），纯浪费探测。TTL 30 天。
 */
const EMPTY_TTL_MS = 30 * 24 * 3600 * 1000;
const emptyContests = access.empty;
const markEmpty = (id, reason = 'empty problem-list') => {
  const key = String(id);
  if (emptyContests[key]) return false;
  emptyContests[key] = { at: new Date().toISOString(), reason };
  saveAccess();
  return true;
};
const knownEmpty = (id) => {
  const hit = emptyContests[String(id)];
  return !!hit && Date.now() - Date.parse(hit.at || 0) < EMPTY_TTL_MS;
};

/**
 * 题单缓存 `{ [contestId]: { at, problems: [{index,title}] } }`。
 * 目的：`--statements` 每轮都要遍历全部比赛，如果每场都重新请求 problem-list，
 * 1400+ 场就是 1400+ 次无效探测（已完整的比赛没有任何可抓的东西）。缓存之后：
 *  - 已完整且缓存未过期 → 整场不发请求；
 *  - 有缺题且缓存未过期 → 直接用缓存题单，不请求；
 *  - 过期/缺失 → 重新请求并覆盖。
 * 历史比赛题单不会变，7 天 TTL 足够兜住偶发的新增题目。
 */
const listCache = readJson(LISTS_FILE) || {};
let listCacheDirty = false;
const saveLists = () => writeJson(LISTS_FILE, listCache);
const freshCachedList = (contest) => {
  const hit = listCache[String(contest.id)];
  if (!hit || !Array.isArray(hit.problems)) return null;
  if (Date.now() - Date.parse(hit.at || 0) > LIST_CACHE_TTL_MS) return null;
  return hit.problems;
};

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

// 接口响应宽松解析：兼容 `goto` 回退拿到的 Chrome JSON 查看器页面（`<pre>` 包 JSON）
const jsonOrNull = (text) => parseJsonLoose(text);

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
  const state = readHistoryState().state;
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
  writeHistoryState({ listNextPage: page, lastPage, floor: FLOOR });
  log('scan', `列表可用：共 ${lastPage} 页（每页 30 场），从第 ${page} 页开始`);

  let pagesDone = 0;
  for (let p = page; p <= lastPage; p += LIST_PAGE_BATCH) {
    if (outOfTime()) {
      writeHistoryState({ listNextPage: p });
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
    // 已知的空题单条目（课程习题集）也不再请求，避免每轮重复探测。
    const fresh = cards.filter((c) => !byId.has(String(c.id)) && !knownEmpty(c.id));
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
      // 已知的空题单条目：不落库、也不再探测
      if (!known && knownEmpty(c.id)) {
        stats.scan.skippedKnownEmpty++;
        continue;
      }
      // 新比赛必须先拿到题单：课程习题集这类返回空题的条目不是比赛，不落库
      if (!known && list === undefined) {
        stats.scan.skippedNoList++;
        continue;
      }
      if (!known && list.length === 0) {
        stats.scan.skippedEmpty++;
        markEmpty(c.id, 'empty problem-list (course exercise set)');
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
    const prev = readHistoryState().state;
    writeHistoryState({
      listNextPage: next,
      lastPage,
      stats: { scannedPages: prev.stats.scannedPages + pageNo.length, contests: byId.size },
    });
    log(
      'scan',
      `第 ${pageNo[0]}–${pageNo[pageNo.length - 1]} 页：新增 ${stats.scan.added}，补时间 ${stats.scan.updated}，累计比赛 ${byId.size}`,
    );
  }

  if (pagesDone && !outOfTime() && page + pagesDone > lastPage) {
    // 完整走完一遍：下次从第 1 页重新核对（列表本身很便宜，也能兜住漏页）。
    writeHistoryState({ listNextPage: 1, lastCompletedAt: new Date().toISOString() });
    log('scan', '列表已完整扫完一遍');
  }
  return true;
}

/** 回退：contest id 降序探测（problem-list 判存在，标题过滤官方赛事）。 */
async function scanById({ fetchInPage }) {
  const state = readHistoryState().state;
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
    writeHistoryState({
      nextId,
      idScanStartedAt: started,
      idScanned: (Number(state.idScanned) || 0) + probed,
      floor: FLOOR,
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

/**
 * 批量预取题单（并发 4）。`--statements` 首轮几乎每场都要题单，逐场串行请求
 * 1400+ 场要十几分钟；这里按「下一个要处理的比赛」向后取一小批一起抓，
 * 主循环随后直接吃缓存。失败的 id 不写缓存，下一轮自然重试。
 */
const LIST_BATCH = 8;
async function fetchListsBatch(fetchInPage, contests) {
  const res = await fetchInPage(
    contests.map((c) => PROBLEM_LIST_URL(c.id)),
    { concurrency: 4, gapMs: 250 },
  );
  res.forEach((r, i) => {
    const c = contests[i];
    const text = (r.text || '').replace(/^\uFEFF/, '');
    try {
      const list = parseNowcoderProblemList(jsonOrNull(text) ?? { code: -1 });
      listCache[String(c.id)] = { at: new Date().toISOString(), problems: list };
      listCacheDirty = true;
      stats.statements.listRequests++;
      streak.listFailures = 0;
      streak.lastOkContest = String(c.id);
    } catch (e) {
      streak.listFailures++;
      // 保留原始 status / 异常文本 / 响应片段：只写「problem-list failed」时
      // 分不清是风控页、超时还是接口真的报错（2026-12-06 排查就卡在这里）。
      recordFailure('statements', {
        id: c.id || '?',
        url: PROBLEM_LIST_URL(c.id),
        reason: `problem-list: status=${r.status ?? 0} ${e.message}`,
        status: r.status ?? 0,
        body: text.slice(0, 120) || r.error || '',
      });
    }
  });
}

/**
 * `--only-ids a,b,c`：定向重抓指定题面（解析器修好后只补受影响的题，不整场重跑）。
 * id 必须是 `nc<contestId>p<index>`（与 data/nowcoder/problems 文件名一致）。
 */
async function runRefetch({ fetchInPage }) {
  const wanted = ONLY_IDS.map((raw) => {
    const m = /^nc(\d+)p([a-z]+)$/i.exec(String(raw));
    if (!m) return { raw, invalid: true };
    return { raw: String(raw), id: pidOf(m[1], m[2]), contestId: m[1], index: m[2].toUpperCase() };
  });
  wanted.filter((x) => x.invalid).forEach((x) => log('refetch', `跳过无法解析的 id：${x.raw}`));
  const valid = wanted.filter((x) => !x.invalid);
  if (!valid.length) return;

  log('refetch', `定向重抓 ${valid.length} 道题面（重抓后覆盖写盘，旧译文保留在 statementZhMd 里）`);
  const res = await fetchInPage(
    valid.map((x) => STMT_URL(x.contestId, x.index)),
    { concurrency: 3, gapMs: 500 },
  );

  res.forEach((r, i) => {
    const x = valid[i];
    try {
      const prev = loadProblem('nowcoder', x.id) || {};
      const st = parseNowcoderStatementHtml(r.text, r.url);
      // 标题沿用已入库值（页面 <title> 是「C-Cities_比赛名」，不好可靠切分）
      const title = prev.title ?? problemTitleFromPage(r.text) ?? x.index;
      // 重抓只更新题面；已有的机器译文由 mergeRefetchedProblem 原样搬回来
      const next = mergeRefetchedProblem(
        prev,
        buildProblem(x.contestId, { index: x.index, title }, st, r.url),
      );
      if (next.statementZhMd && next.statementZhMd === prev.statementZhMd) {
        log('refetch', `  ${x.id} 保留已有译文（${prev.translateModel || '未知模型'}）`);
      }
      saveProblem('nowcoder', next);
      stats.statements.saved++;
      log(
        'refetch',
        `✓ ${x.id} lang=${st.language} md=${st.statementMd.length} 字 ` +
          `残留$${/\$\$/.test(st.statementMd) ? '有' : '无'}相邻公式`,
      );
    } catch (e) {
      stats.statements.failed++;
      recordFailure('statements', { id: x.id, url: r.url, reason: e.message, status: r.status });
      log('refetch', `✗ ${x.id} ${e.message}`);
    }
  });
}

/** 题目页 <title> 形如「C-Cities_第 45 届…」→ Cities。 */
function problemTitleFromPage(html) {
  const m = /<title>([^<]*)<\/title>/.exec(String(html || ''));
  if (!m) return null;
  const head = m[1].split('_')[0];
  const dash = head.indexOf('-');
  if (dash < 0) return head.trim() || null;
  return head.slice(dash + 1).trim() || null;
}

async function runStatements({ fetchInPage }) {
  const order = contestOrder([...byId.values()]);
  log(
    'statements',
    `按比赛时间倒序遍历 ${order.length} 场（付费 ${paidContests.size} / 需报名 ${signupContests.size} 已记账跳过），本轮预算 ${BUDGET} 题`,
  );

  // 单场决策（纯函数在 lib/nowcoder-state.mjs）：整场已完整就不需要题单，任何请求都不发
  const planOf = (c) =>
    planContest({
      problems: c.problems || [],
      isComplete: (pid) => problemComplete('nowcoder', pid),
      hasFreshList: Boolean(freshCachedList(c)),
    });

  for (let oi = 0; oi < order.length; oi++) {
    const c = order[oi];
    if (outOfTime() || stats.statements.saved >= BUDGET) break;
    if (paidContests.has(String(c.id))) {
      stats.statements.skippedPaid++;
      continue;
    }
    if (signupContests.has(String(c.id))) {
      stats.statements.skippedSignup++;
      continue;
    }

    let cached = freshCachedList(c);
    const plan = planOf(c);
    if (plan === 'complete' || plan === 'empty') {
      // 题单里的题已全部入库（或题单为空）：整场 0 请求。历史比赛题单不会变，
      // 也不依赖 .cache/lists.json——CI 干净 checkout 时同样不发请求。
      stats.statements.skippedCompleteContests++;
      continue;
    }

    if (!cached) {
      const batch = [c];
      for (let j = oi + 1; j < order.length && batch.length < LIST_BATCH; j++) {
        const o = order[j];
        if (restricted(o.id)) continue;
        if (freshCachedList(o)) continue;
        // 已完整/空题单的场次不需要题单：别把预算浪费在为它们预取列表上
        const op = planOf(o);
        if (op === 'complete' || op === 'empty') continue;
        batch.push(o);
      }
      await fetchListsBatch(fetchInPage, batch);
      // 熔断：连续失败说明浏览器上下文已经坏了（或站点在风控），继续跑只会刷失败账本
      const action = nextBreakerAction(streak.listFailures, BREAKER);
      if (action === 'stop') {
        flushContests();
        if (listCacheDirty) {
          saveLists();
          listCacheDirty = false;
        }
        throw new StopRun(
          `连续 ${streak.listFailures} 场题单失败（最后成功比赛 #${streak.lastOkContest ?? '无'}）`,
        );
      }
      if (action === 'rebuild') {
        flushContests();
        if (listCacheDirty) {
          saveLists();
          listCacheDirty = false;
        }
        throw new NeedRebuild(
          `连续 ${streak.listFailures} 场题单失败（最后成功比赛 #${streak.lastOkContest ?? '无'}）`,
        );
      }
      cached = freshCachedList(c);
      if (!cached) continue; // 题单抓取失败：已记账，下轮重试
    } else {
      stats.statements.cachedLists++;
    }

    const list = cached;
    if (list.length) mergeContest({ id: c.id, problems: list.map((x) => pidOf(c.id, x.index)) });

    const missing = list.filter((p) => !problemComplete('nowcoder', pidOf(c.id, p.index)));
    stats.statements.skippedComplete += list.length - missing.length;
    if (!missing.length) {
      // 题单为空且不是已知空条目：记进账本（课程习题集），下次连题单都不再请求
      if (!list.length && !knownEmpty(c.id)) {
        markEmpty(c.id, 'empty problem-list');
        log('statements', `记录空题单 #${c.id} ${c.title || ''}`.trim());
      }
      listCache[String(c.id)] = { at: new Date().toISOString(), problems: list };
      listCacheDirty = true;
      continue;
    }

    const take = missing.slice(0, Math.max(0, BUDGET - stats.statements.saved));
    const res = await fetchInPage(
      take.map((p) => STMT_URL(c.id, p.index)),
      { concurrency: STMT_CONCURRENCY, gapMs: 300 },
    );

    // 付费比赛：整场题面都不可见，记一次失败并加入跳过表，别把预算烧在逐题重试上
    if (res.some((r) => isPaidNowcoderStatement(r.text))) {
      markPaid(c.id);
      stats.statements.skippedPaid++;
      recordFailure('statements', {
        id: c.id,
        url: nowcoderContestUrl(c.id),
        reason: 'paid-contest',
      });
      log('statements', `跳过付费比赛 #${c.id} ${c.title}`);
      continue;
    }

    // 需要报名的比赛：匿名只能拿到「报名后才能查看题目」提示页，同样整场记账跳过
    if (res.some((r) => isSignupRequiredStatement(r.text))) {
      markSignup(c.id);
      stats.statements.skippedSignup++;
      recordFailure('statements', {
        id: c.id,
        url: nowcoderContestUrl(c.id),
        reason: 'signup-required',
      });
      log('statements', `跳过需报名比赛 #${c.id} ${c.title}`);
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
    if (listCacheDirty) {
      saveLists();
      listCacheDirty = false;
    }
    if (stats.statements.saved % 25 < take.length) {
      log(
        'statements',
        `已保存 ${stats.statements.saved}/${BUDGET}，失败 ${stats.statements.failed}（最近比赛 #${c.id}）`,
      );
    }
    await sleep(rnd(150, 400));
  }
  if (listCacheDirty) {
    saveLists();
    listCacheDirty = false;
  }
  log(
    'statements',
    `本轮保存题面 ${stats.statements.saved} 道，失败 ${stats.statements.failed} 道；` +
      `本轮请求 ${stats.requests.pages} 次；` +
      `题单请求 ${stats.statements.listRequests}、命中缓存 ${stats.statements.cachedLists}、` +
      `整场已完整跳过 ${stats.statements.skippedCompleteContests}、付费跳过 ${stats.statements.skippedPaid}、` +
      `需报名跳过 ${stats.statements.skippedSignup}`,
  );
}

// ---------- --status ----------

function printStatus() {
  const contests = loadContests('nowcoder');
  const referenced = new Set(contests.flatMap((c) => c.problems || []));
  const complete = [...referenced].filter((pid) => problemComplete('nowcoder', pid));
  const reachable = new Set(
    contests.filter((c) => !restricted(c.id)).flatMap((c) => c.problems || []),
  );
  const missingReachable = [...reachable].filter((pid) => !problemComplete('nowcoder', pid)).length;
  const { state, source } = readHistoryState();
  const fail = readJson(FAIL_FILE) || {};
  const stopped = fs.existsSync(STOPPED_FILE);
  console.log(
    JSON.stringify(
      {
        contests: contests.length,
        contestsWithoutStartTime: contests.filter((c) => !c.startTime).length,
        contestsWithoutDuration: contests.filter((c) => !c.durationSeconds).length,
        referencedProblems: referenced.size,
        completeStatements: complete.length,
        missingStatements: referenced.size - complete.length,
        pending: referenced.size - complete.length,
        // 付费 / 需报名的比赛题号永远补不上，扣掉才是真实待抓量
        pendingExcludingRestricted: missingReachable,
        // 匿名不可见场次账本（入库文件 access-state.json）
        restricted: {
          ...accessCounts(access),
          // 这三类各自挡住的题号数（比赛题号并集去重后）
          paidProblems: new Set(
            contests.filter((c) => paidContests.has(String(c.id))).flatMap((c) => c.problems || []),
          ).size,
          signupProblems: new Set(
            contests.filter((c) => signupContests.has(String(c.id))).flatMap((c) => c.problems || []),
          ).size,
        },
        accessState: {
          path: path.relative(process.cwd(), ACCESS_STATE_PATH),
          source: accessBoot.source,
          migratedFromCache: accessBoot.migrated,
        },
        paidContests: paidContests.size,
        signupContests: signupContests.size,
        nonContestEntries: Object.keys(emptyContests).length,
        cachedLists: Object.keys(listCache).length,
        scanState: state,
        scanStateSource: source,
        stopped,
        failures: Object.fromEntries(Object.entries(fail).map(([k, v]) => [k, (v || []).length])),
      },
      null,
      2,
    ),
  );
}

/**
 * 健康检查：用已知可用的比赛 id 取一次题单，能解析出至少一道题才算通过。
 * 放在重建 context 之后、继续抓之前——避免刚重建就被同一波风控继续打。
 */
async function healthCheck(fetchInPage) {
  const res = await fetchInPage([PROBLEM_LIST_URL(BREAKER.healthId)], { concurrency: 1, gapMs: 0 });
  const text = (res[0]?.text || '').replace(/^\uFEFF/, '');
  try {
    const list = parseNowcoderProblemList(jsonOrNull(text) ?? { code: -1 });
    if (list.length) return true;
    recordFailure('statements', {
      id: BREAKER.healthId,
      url: PROBLEM_LIST_URL(BREAKER.healthId),
      reason: `health-check: status=${res[0]?.status ?? 0} empty-list`,
      status: res[0]?.status ?? 0,
      body: text.slice(0, 120),
    });
    return false;
  } catch (e) {
    recordFailure('statements', {
      id: BREAKER.healthId,
      url: PROBLEM_LIST_URL(BREAKER.healthId),
      reason: `health-check: status=${res[0]?.status ?? 0} ${e.message}`,
      status: res[0]?.status ?? 0,
      body: text.slice(0, 120),
    });
    return false;
  }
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
  if (HEALTH_ONLY) {
    // 运维/CI 冒烟：用一个已知可用的比赛 id 验证题单接口与匿名上下文是否正常
    await withNowcoderBrowser(async ({ fetchInPage }) => {
      const ok = await healthCheck(fetchInPage);
      console.log(JSON.stringify({ ok, healthId: BREAKER.healthId }));
      process.exitCode = ok ? 0 : 1;
    });
    return;
  }
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.writeFileSync(PID_FILE, `${process.pid}\n`);
  // 新一轮开始：清掉上一轮的熔断标记（loop.sh 靠它决定是否还能重启）
  if (fs.existsSync(STOPPED_FILE)) fs.unlinkSync(STOPPED_FILE);
  const boot = readHistoryState();
  log(
    'state',
    `游标 ${path.relative(process.cwd(), HISTORY_STATE_PATH)}（source=${boot.source}` +
      `${boot.migrated ? '，已从 .cache/scan.json 迁移' : ''}）：列表第 ${boot.state.listNextPage} 页` +
      `${boot.state.lastPage ? ` / 共 ${boot.state.lastPage} 页` : ''}，ID 游标 ${boot.state.nextId ?? '未设置'}`,
  );
  const ac = accessCounts(access);
  log(
    'access',
    `不可见场次账本 ${path.relative(process.cwd(), ACCESS_STATE_PATH)}（source=${accessBoot.source}` +
      `${accessBoot.migrated ? '，已从 .cache 迁移' : ''}）：付费 ${ac.paid} / 需报名 ${ac.signup} / 空题单 ${ac.empty}`,
  );
  log(
    'nowcoder-history',
    `模式 ${stats.modes.join('+')}${MINUTES ? `，时限 ${MINUTES} 分钟` : ''}（匿名浏览器，无账号凭据）`,
  );
  flushContests(); // 先落一次初始状态，保证中途失败也有基线

  let runError = null;
  let halted = null;
  for (let attempt = 0; ; attempt++) {
    try {
      await withNowcoderBrowser(
        async (rawCtx) => {
          const ctx = {
            ...rawCtx,
            fetchInPage: (urls, opts) => {
              stats.requests.pages += Array.isArray(urls) ? urls.length : 1;
              return rawCtx.fetchInPage(urls, opts);
            },
            goto: (url, opts) => {
              stats.requests.pages += 1;
              return rawCtx.goto(url, opts);
            },
          };
          // 重建后的健康检查：已知可用的比赛 id 能正常取到题单才继续
          if (attempt > 0) {
            const ok = await healthCheck(ctx.fetchInPage);
            if (!ok) {
              throw new NeedRebuild(`健康检查失败（#${BREAKER.healthId} 取不到题单）`);
            }
            log('rebuild', `健康检查通过（#${BREAKER.healthId}），继续本轮`);
            streak.listFailures = 0;
          }
          if (ONLY_IDS.length) {
            await runRefetch(ctx);
          } else {
            if (MODES.scan) await runScan(ctx);
            if (!outOfTime() && MODES.times) await runTimes(ctx);
            if (!outOfTime() && MODES.statements) await runStatements(ctx);
          }
        },
        {
          onBlocked: (url) => recordFailure('scan', { url, reason: 'blocked' }),
        },
      );
      break;
    } catch (e) {
      if (e instanceof StopRun) {
        halted = e;
        writeJson(STOPPED_FILE, {
          at: new Date().toISOString(),
          reason: e.message,
          lastOkContest: streak.lastOkContest,
          saved: stats.statements.saved,
          failures: stats.statements.failed,
          pid: process.pid,
        });
        log('nowcoder-history', `✗ 熔断停止：${e.message}；已写 .cache/nowcoder-history/STOPPED`);
        break;
      }
      if (e instanceof NeedRebuild && attempt < BREAKER.maxRebuilds) {
        streak.rebuilds++;
        log(
          'rebuild',
          `${e.message} → 关闭浏览器，60s 后用全新匿名上下文重试（第 ${attempt + 1}/${BREAKER.maxRebuilds} 次）`,
        );
        await sleep(60000);
        if (outOfTime()) break;
        continue;
      }
      if (e instanceof NeedRebuild) {
        halted = new StopRun(`重建 ${BREAKER.maxRebuilds} 次后仍然失败：${e.message}`);
        writeJson(STOPPED_FILE, {
          at: new Date().toISOString(),
          reason: halted.message,
          lastOkContest: streak.lastOkContest,
          saved: stats.statements.saved,
          failures: stats.statements.failed,
          pid: process.pid,
        });
        log('nowcoder-history', `✗ ${halted.message}；已写 .cache/nowcoder-history/STOPPED`);
        break;
      }
      // SIGTERM/到点中断时浏览器被关闭，在途请求会抛错——这不是失败，正常存档退出
      runError = e;
      log('nowcoder-history', stopRequested ? '收到中断信号，已存档退出' : `✗ 中断：${e.message}`);
      break;
    }
  }

  flushContests();
  saveFailures();
  const referenced = new Set([...byId.values()].flatMap((c) => c.problems || []));
  const pending = [...referenced].filter((pid) => !problemComplete('nowcoder', pid)).length;
  const reachable = new Set(
    [...byId.values()].filter((c) => !restricted(c.id)).flatMap((c) => c.problems || []),
  );
  const pendingExcludingRestricted = [...reachable].filter((pid) => !problemComplete('nowcoder', pid)).length;
  const summary = {
    ...stats,
    finishedAt: new Date().toISOString(),
    elapsedSeconds: Math.round((Date.now() - Date.parse(stats.startedAt)) / 1000),
    contestsTotal: byId.size,
    referencedProblems: referenced.size,
    pending,
    pendingExcludingRestricted,
    stoppedEarly: Boolean(runError || halted),
    halted: halted ? halted.message : null,
    breaker: { ...streak, thresholds: BREAKER },
  };
  writeJson(RUN_FILE, summary);
  log(
    'nowcoder-history',
    `完成：新增比赛 ${stats.scan.added}，补时间 ${stats.times.filled}，题面 ${stats.statements.saved}，失败 ${stats.statements.failed}`,
  );
  console.log(JSON.stringify(summary, null, 2));
  // 熔断也写入库游标的统计，CI 能看出这轮为什么停下
  writeHistoryState({
    stats: {
      contests: byId.size,
      savedStatements: readHistoryState().state.stats.savedStatements + stats.statements.saved,
      lastListOkContest: streak.lastOkContest,
    },
  });
  if (halted) process.exitCode = 2;
  else if (runError && !stopRequested) process.exitCode = 1;
  else if (!stopRequested && stats.statements.saved) {
    loadEnv();
    const { judgeFetchedProblems } = await import('./lib/judges.mjs');
    await judgeFetchedProblems();
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
