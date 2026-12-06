#!/usr/bin/env node
/**
 * 洛谷抓取（独立管线，不并入 scripts/fetch.mjs 主流程）。
 *
 *   node scripts/fetch-luogu.mjs --problems --target 2500 --minutes 120
 *   node scripts/fetch-luogu.mjs --contests --pages 20 --problem-budget 300 --minutes 30
 *   node scripts/fetch-luogu.mjs --status
 *
 * 语义：
 *  - --problems：从 P1000 起递增探测题号，跳过不存在 / 空题面，直到成功写入
 *    --target 道完整题面（默认 2500）。已完整题直接跳过但计入目标。游标存在
 *    .cache/luogu-state.json（.cache/ 已 gitignore），断点续跑；每 25 题打印进度。
 *  - --contests：翻比赛列表页（默认 20 页，取每页的已结束公开赛），逐场打开
 *    详情拿题单，写 data/luogu/contests.json；题目题面复用同一抓取逻辑，最多再抓
 *    --problem-budget 道（默认 300）。默认最多处理 --max-contests 场（默认 60）。
 *  - --status：打印进度统计。
 *
 * 抓取必须匿名（全新 context，不登录、不使用任何用户 profile）。失败记入
 * .cache/luogu-failures.json，下轮开头优先重试；绝不删除已有完整数据。
 */

import fs from 'node:fs';
import path from 'node:path';

import {
  createLuoguSession,
  fetchLuoguContestContext,
  fetchLuoguContestListPage,
  fetchLuoguProblemContext,
  fetchLuoguTags,
  normalizeLuoguContest,
  normalizeLuoguProblem,
} from './lib/luogu.mjs';
import { loadProblem, problemComplete, saveProblem, upsertContest } from './lib/store.mjs';
import { log, parseArgs, readJson, rnd, sleep, writeJson } from './lib/util.mjs';

const args = parseArgs(process.argv.slice(2));
const DATA_ROOT = path.resolve(process.cwd(), 'data');
const CACHE_DIR = path.resolve(process.cwd(), '.cache');
const STATE_FILE = path.join(CACHE_DIR, 'luogu-state.json');
const FAIL_FILE = path.join(CACHE_DIR, 'luogu-failures.json');
const MISS_FILE = path.join(CACHE_DIR, 'luogu-missing.json');

const START_ID = args.start != null ? Number(args.start) : 1000;
const TARGET = args.target != null ? Number(args.target) : 2500;
const MINUTES = args.minutes != null ? Number(args.minutes) : 120;
const PAGES = args.pages != null ? Number(args.pages) : 20;
const MAX_CONTESTS = args.maxContests != null ? Number(args.maxContests) : 60;
const PROBLEM_BUDGET = args.problemBudget != null ? Number(args.problemBudget) : 300;

const MODE_PROBLEMS = Boolean(args.problems);
const MODE_CONTESTS = Boolean(args.contests);
const MODE_STATUS = Boolean(args.status);

const deadline = Date.now() + Math.max(1, MINUTES) * 60_000;
const timeLeft = () => Date.now() < deadline;

/* ------------------------------ 磁盘统计 ------------------------------ */

function countCompleteProblems() {
  const dir = path.join(DATA_ROOT, 'luogu', 'problems');
  let files = [];
  try {
    files = fs.readdirSync(dir);
  } catch {
    return 0;
  }
  let n = 0;
  for (const f of files) {
    if (!f.endsWith('.json')) continue;
    const p = readJson(path.join(dir, f));
    if (p?.id && (p.statementMd || p.reuseOf || p.statementPdf)) n++;
  }
  return n;
}

function countContests() {
  const list = readJson(path.join(DATA_ROOT, 'luogu', 'contests.json'));
  return Array.isArray(list) ? list.length : 0;
}

/* ------------------------------ 状态文件 ------------------------------ */

function loadState() {
  return readJson(STATE_FILE) ?? { nextId: START_ID, saved: 0, updatedAt: null };
}
function saveState(state) {
  state.updatedAt = new Date().toISOString();
  writeJson(STATE_FILE, state);
}
function loadFailures() {
  return readJson(FAIL_FILE) ?? {};
}
function saveFailures(map) {
  // 只保留最近 800 条，避免长期积累
  const entries = Object.entries(map).slice(-800);
  writeJson(FAIL_FILE, Object.fromEntries(entries));
}
function loadMissing() {
  const arr = readJson(MISS_FILE);
  return new Set(Array.isArray(arr) ? arr : []);
}
function saveMissing(set) {
  writeJson(MISS_FILE, [...set].slice(-5000));
}

/* ------------------------------ 会话管理 ------------------------------ */

const sessionRef = { session: null };

async function ensureSession() {
  if (!sessionRef.session) {
    log('luogu', '启动 Chromium 会话…');
    sessionRef.session = await createLuoguSession({ headless: process.env.LUOGU_HEADLESS !== '0' });
  }
  return sessionRef.session;
}

async function rebuildSession() {
  if (sessionRef.session) await sessionRef.session.close().catch(() => {});
  sessionRef.session = null;
  return ensureSession();
}

async function closeSession() {
  if (sessionRef.session) {
    await sessionRef.session.close().catch(() => {});
    sessionRef.session = null;
  }
}

/** 抓取算法标签表；失败时退化为空表（tags 字段留空，不影响题面保存）。 */
async function safeTags(session) {
  try {
    return await fetchLuoguTags(session);
  } catch (e) {
    log('luogu', `⚠ 算法标签表抓取失败（tags 留空）：${String(e?.message || e).slice(0, 120)}`);
    return new Map();
  }
}

/* ------------------------------ 单题抓取 ------------------------------ */

/**
 * 抓取并保存单题（带一次会话重建重试）。
 * 返回 { ok:true } / { missing:true } / { ok:false, error }。
 */
async function attemptProblem(pid, tagMap, { contestId = null, index = null } = {}) {
  const run = async (session) => {
    const { found, ctx } = await fetchLuoguProblemContext(session, pid);
    if (!found) return { missing: true };
    const record = normalizeLuoguProblem(ctx, { tagMap, contestId, index });
    if (!record) return { missing: true };
    saveProblem('luogu', record);
    return { ok: true, record };
  };
  try {
    const session = await ensureSession();
    return await run(session);
  } catch (e) {
    try {
      const session = await rebuildSession();
      return await run(session);
    } catch (e2) {
      return { ok: false, error: String(e2?.message || e2).slice(0, 200) };
    }
  }
}

/** 题目已完整但缺比赛归属时，补写 contestId / index（只补不清，保留其余字段）。 */
function attachContest(pid, contestId, index) {
  const existing = loadProblem('luogu', pid);
  if (!existing || existing.contestId) return false;
  saveProblem('luogu', { ...existing, contestId: String(contestId), index: String(index) });
  return true;
}

/* ------------------------------ --problems ------------------------------ */

async function runProblems() {
  const tagMap = await safeTags(await ensureSession());
  log('luogu', `算法标签 ${tagMap.size} 个；目标 ${TARGET} 道，起点 P${START_ID}`);
  let complete = countCompleteProblems();
  log('luogu', `磁盘已有完整题面 ${complete} 道`);
  if (complete >= TARGET) {
    log('luogu', `已达目标 ${TARGET}，无需抓取`);
    return { complete, saved: 0 };
  }

  const state = loadState();
  let nextId = Math.max(START_ID, Number(state.nextId) || START_ID);
  const failures = loadFailures();
  const missing = loadMissing();

  // 1) 先重试上轮失败（可能是瞬时网络/挑战），命中即删除失败记录
  let saved = 0;
  const failedPids = Object.keys(failures);
  if (failedPids.length) log('luogu', `重试上轮失败 ${failedPids.length} 道…`);
  for (const pid of failedPids) {
    if (!timeLeft() || complete >= TARGET) break;
    const r = await attemptProblem(pid, tagMap);
    if (r.ok) {
      complete++;
      saved++;
      delete failures[pid];
    } else if (r.missing) {
      delete failures[pid];
      missing.add(pid);
    }
    await sleep(rnd(300, 800));
  }

  // 2) 主序列探测
  let probes = 0;
  while (complete < TARGET && timeLeft()) {
    const pid = `P${nextId}`;
    if (problemComplete('luogu', pid)) {
      // 已完整（可能来自比赛抓取）：计入目标，跳过
      nextId++;
      state.nextId = nextId;
      continue;
    }
    const r = await attemptProblem(pid, tagMap);
    nextId++;
    state.nextId = nextId;
    if (r.ok) {
      complete++;
      saved++;
      delete failures[pid];
    } else if (r.missing) {
      missing.add(pid);
    } else {
      failures[pid] = { error: r.error, at: new Date().toISOString() };
      log('luogu', `✗ ${pid} — ${r.error}`);
    }
    probes++;
    if (probes % 25 === 0) {
      state.saved = complete;
      saveState(state);
      saveFailures(failures);
      const pct = ((complete / TARGET) * 100).toFixed(1);
      log('luogu', `进度 ${complete}/${TARGET} (${pct}%) — 已探测到 P${nextId - 1}，本轮新增 ${saved}`);
    }
    await sleep(rnd(300, 900));
  }

  state.saved = complete;
  saveState(state);
  saveFailures(failures);
  saveMissing(missing);
  log('luogu', `problems 阶段结束：完整 ${complete}/${TARGET}，本轮新增 ${saved}，最后探测 P${nextId - 1}`);
  return { complete, saved };
}

/* ------------------------------ --contests ------------------------------ */

async function runContests() {
  const session = await ensureSession();
  const tagMap = await safeTags(session);
  const nowSec = Math.floor(Date.now() / 1000);
  const state = loadState();
  const startPage = Math.max(1, Number(state.listPage) || 1);
  log('luogu', `比赛列表：从第 ${startPage} 页起扫描 ${PAGES} 页，最多处理 ${MAX_CONTESTS} 场`);

  // 1) 扫列表页，收集已结束比赛
  const summaries = [];
  const seen = new Set();
  for (let p = startPage; p < startPage + PAGES && timeLeft(); p++) {
    let rows = [];
    try {
      rows = await fetchLuoguContestListPage(session, p);
    } catch (e) {
      log('luogu', `✗ 列表第 ${p} 页 — ${String(e?.message || e).slice(0, 120)}`);
      await rebuildSession();
      continue;
    }
    if (!rows.length) {
      log('luogu', `列表第 ${p} 页为空，结束翻页`);
      break;
    }
    for (const c of rows) {
      if (c.endTime && c.endTime < nowSec && !seen.has(c.id)) {
        seen.add(c.id);
        summaries.push(c);
      }
    }
    state.listPage = p + 1;
    saveState(state);
    await sleep(rnd(300, 700));
  }
  summaries.sort((a, b) => (b.startTime || 0) - (a.startTime || 0));
  const selected = summaries.slice(0, MAX_CONTESTS);
  log('luogu', `已结束公开候选 ${summaries.length} 场，选取最新 ${selected.length} 场`);

  // 2) 逐场抓详情 + 题单，按预算补题面
  let budget = PROBLEM_BUDGET;
  let savedProblems = 0;
  let savedContests = 0;
  const skipped = [];
  for (const c of selected) {
    if (!timeLeft()) break;
    if (!c.problemCount) {
      skipped.push({ id: c.id, reason: 'problemCount=0' });
      continue;
    }
    let detail;
    try {
      detail = await fetchLuoguContestContext(await ensureSession(), c.id);
    } catch (e) {
      log('luogu', `✗ 比赛 ${c.id} 详情 — ${String(e?.message || e).slice(0, 120)}`);
      await rebuildSession();
      skipped.push({ id: c.id, reason: 'detail fetch failed' });
      continue;
    }
    if (!detail.found) {
      skipped.push({ id: c.id, reason: 'not found' });
      continue;
    }
    const norm = normalizeLuoguContest(detail.ctx);
    if (!norm || norm.problems.length === 0) {
      skipped.push({ id: c.id, reason: 'no public problems (private / not started)' });
      continue;
    }
    const isNew = upsertContest('luogu', norm.meta);
    if (isNew) savedContests++;
    log('luogu', `${isNew ? '+' : '·'} 比赛 ${c.id} — ${norm.meta.title}（${norm.problems.length} 题）`);

    for (const row of norm.problems) {
      if (!timeLeft() || budget <= 0) break;
      if (problemComplete('luogu', row.pid)) {
        attachContest(row.pid, c.id, row.index);
        continue;
      }
      const r = await attemptProblem(row.pid, tagMap, { contestId: c.id, index: row.index });
      if (r.ok) {
        savedProblems++;
        budget--;
      }
      await sleep(rnd(300, 800));
    }
    await sleep(rnd(300, 700));
  }

  log(
    'luogu',
    `contests 阶段结束：新增/更新比赛 ${savedContests}，新抓题面 ${savedProblems}（剩余题面预算 ${budget}，跳过 ${skipped.length} 场）`,
  );
  if (skipped.length) {
    for (const s of skipped.slice(0, 20)) log('luogu', `  跳过 ${s.id}: ${s.reason}`);
  }
  return { contests: savedContests, problems: savedProblems, skipped };
}

/* ------------------------------ --status ------------------------------ */

function runStatus() {
  const state = loadState();
  const failures = loadFailures();
  const missing = loadMissing();
  const info = {
    completeProblems: countCompleteProblems(),
    contests: countContests(),
    state,
    failures: Object.keys(failures).length,
    missing: missing.size,
    target: TARGET,
  };
  console.log(JSON.stringify(info, null, 2));
  return info;
}

/* ------------------------------ 主流程 ------------------------------ */

async function main() {
  const mode = MODE_STATUS ? 'status' : MODE_CONTESTS && !MODE_PROBLEMS ? 'contests' : MODE_PROBLEMS && !MODE_CONTESTS ? 'problems' : MODE_PROBLEMS && MODE_CONTESTS ? 'both' : 'problems';
  if (MODE_STATUS) {
    runStatus();
    return;
  }
  log('luogu', `开始（mode=${mode}，minutes=${MINUTES}）`);
  try {
    if (mode === 'problems' || mode === 'both') await runProblems();
    if (mode === 'contests' || mode === 'both') await runContests();
    const summary = { completeProblems: countCompleteProblems(), contests: countContests() };
    log('luogu', `完成：${JSON.stringify(summary)}`);
    // 抓取后重建索引（只读 data，不影响其它平台逻辑）
    try {
      const { buildIndex } = await import('./build-index.mjs');
      const idx = buildIndex();
      log('luogu', `索引已重建：luogu=${JSON.stringify(idx.stats.byPlatform.luogu)}，总题数 ${idx.stats.problems}`);
    } catch (e) {
      log('luogu', `⚠ 索引重建失败（数据已落盘）：${String(e?.message || e).slice(0, 160)}`);
    }
  } finally {
    await closeSession();
  }
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    log('luogu', `${sig} — 保存状态并退出…`);
    const state = loadState();
    state.updatedAt = new Date().toISOString();
    saveState(state);
    await closeSession();
    process.exit(0);
  });
}

main().catch(async (e) => {
  console.error(e);
  await closeSession();
  process.exitCode = 1;
});
