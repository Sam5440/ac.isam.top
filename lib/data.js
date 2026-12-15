import fs from 'node:fs';
import path from 'node:path';

import { PLATFORMS } from './platforms.js';
import { isSafeProblemId, problemFileName } from './problem-id.mjs';
import { plainTitled } from './problem-title.mjs';
import { recentProblemLimit, selectRecentlyFetched, summarizeProblem } from './recent-problems.mjs';
import { getIndexData, getProblemSummaries } from './problem-index.js';

export { PLATFORMS, platformOf } from './platforms.js';
export { getAllContests, getContest, getContests } from './contest-data.mjs';

const DATA_ROOT = path.join(process.cwd(), 'data');

function readJsonSafe(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

export function getProblem(platform, problemId) {
  // id 白名单与文件名口径共用 lib/problem-id.mjs：只接受 Windows 安全字符集，
  // 并排除保留设备名（con/nul/...）。非法 id 直接 null，避免拼出带 '?' 的路径。
  if (!PLATFORMS.some((p) => p.id === platform) || !isSafeProblemId(problemId)) return null;
  const file = path.join(DATA_ROOT, platform, 'problems', `${problemFileName(problemId)}.json`);
  // 题名统一拍平成纯文本（口径见 lib/problem-title.mjs）：详情页的 document.title、
  // 面包屑、复制题目、下拉项都用裸 title/titleZh，留着 $…$ 会显示 LaTeX 源码。
  return plainTitled(readJsonSafe(file));
}

/** 复用题目的题面与样例，供题目页及客户端单题接口共用。 */
export function getProblemWithReuse(platform, problemId) {
  const problem = getProblem(platform, problemId);
  if (!problem?.reuseOf) return problem;
  const source = getProblem('codeforces', problem.reuseOf);
  if (!source) return problem;
  return {
    ...problem,
    titleZh: problem.titleZh ?? source.titleZh ?? null,
    statementMd: source.statementMd ?? null,
    statementZhMd: source.statementZhMd ?? null,
    samples: source.samples ?? [],
    judge: problem.judge ?? source.judge ?? null,
    timeLimitMs: problem.timeLimitMs ?? source.timeLimitMs ?? null,
    memoryLimitMb: problem.memoryLimitMb ?? source.memoryLimitMb ?? null,
    tags: problem.tags?.length ? problem.tags : (source.tags ?? []),
    translateModel: problem.translateModel ?? source.translateModel ?? null,
  };
}

let indexedProblems;
let problemLookup;
function getProblemLookup(problems) {
  if (problems !== indexedProblems) {
    indexedProblems = problems;
    problemLookup = new Map(problems.map((p) => [`${p.platform}:${String(p.id).toLowerCase()}`, p]));
  }
  return problemLookup;
}

export function findProblemSummary(platform, problemId, summaries = getProblemSummaries()) {
  return getProblemLookup(summaries).get(`${platform}:${String(problemId).toLowerCase()}`) ?? null;
}

function contestSummaries(contest, fillMissing) {
  if (!contest?.problems?.length) return [];
  const summaries = getProblemSummaries();
  return contest.problems
    .map((id) => {
      const summary = findProblemSummary(contest.platform, id, summaries);
      if (summary || !fillMissing) return summary;
      const problem = getProblem(contest.platform, id);
      return problem?.id ? summarizeProblem(problem) : null;
    })
    .filter(Boolean)
    .sort((left, right) => String(left.index ?? '').localeCompare(String(right.index ?? ''), undefined, { numeric: true }));
}

export function getContestNavigation(contest) {
  return contestSummaries(contest, false);
}

export function getContestProblemSummaries(contest) {
  return contestSummaries(contest, true);
}

export function getProblemsOfContest(contest) {
  const out = [];
  for (const pid of contest.problems ?? []) {
    const p = getProblem(contest.platform, pid);
    if (p) out.push(p);
  }
  out.sort((a, b) => a.index.localeCompare(b.index, undefined, { numeric: true }));
  return out;
}

/** 轻量题目索引（data/index.json，由 scripts/build-index.mjs 生成）。 */
export function getIndex() {
  return getIndexData();
}

export function getRecentlyFetchedProblems(limit = 40) {
  const indexed = getIndex()?.recentFetchedProblems;
  if (Array.isArray(indexed)) return indexed.slice(0, recentProblemLimit(limit));

  const all = [];
  for (const p of PLATFORMS) {
    const dir = path.join(DATA_ROOT, p.id, 'problems');
    let files = [];
    try {
      files = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      const problem = readJsonSafe(path.join(dir, f));
      if (!problem?.id || !problem.fetchedAt || !isSafeProblemId(String(problem.id))) continue;
      all.push(summarizeProblem(problem));
    }
  }
  return selectRecentlyFetched(all, limit);
}

/** 全量题目列表（索引缺失时从文件系统现场收集，供构建兜底）。 */
export function getAllProblems() {
  const summaries = getProblemSummaries();
  if (summaries.length) return summaries;
  const all = [];
  for (const p of PLATFORMS) {
    const dir = path.join(DATA_ROOT, p.id, 'problems');
    let files = [];
    try {
      files = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      const p2 = readJsonSafe(path.join(dir, f));
      if (p2) all.push(p2);
    }
  }
  return all;
}
