import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { problemFileName } from '../../lib/problem-id.mjs';
import { readJson, writeJson } from './util.mjs';

const DATA_ROOT = path.resolve(process.cwd(), 'data');

export const contestFile = (platform) => path.join(DATA_ROOT, platform, 'contests.json');
// 文件名一律经 problemFileName 归一（剥 URL 查询串 + 剔 Windows 非法字符 + 小写）：
// 历史事故是 gym 题号带 "?statementsLocale=ru" 直接落盘，'?' 让文件在 Windows 上
// 永远 checkout 不出来。口径见 lib/problem-id.mjs（纯函数，有回归测试）。
export const problemFile = (platform, id) =>
  path.join(DATA_ROOT, platform, 'problems', `${problemFileName(id)}.json`);

export function loadContests(platform) {
  return readJson(contestFile(platform)) ?? [];
}

export function saveContests(platform, contests) {
  // startTime 为 null/无效字符串时 Date 构造出 NaN,比较器返回 NaN 会让排序
  // 结果不稳定 —— 与 build-index.mjs 的 t(c)||0 口径一致
  const t = (x) => {
    const ms = new Date(x?.startTime).getTime();
    return Number.isFinite(ms) ? ms : 0;
  };
  contests.sort((a, b) => t(b) - t(a));
  writeJson(contestFile(platform), contests);
}

export function upsertContest(platform, contest) {
  const list = loadContests(platform);
  const i = list.findIndex((c) => String(c.id) === String(contest.id));
  if (i >= 0) list[i] = { ...list[i], ...contest };
  else list.push(contest);
  saveContests(platform, list);
  return i < 0;
}

export function loadProblem(platform, id) {
  return readJson(problemFile(platform, id));
}

export const pendingJudges = new Map();

export function judgeFingerprint(problem) {
  const samples = (problem.samples ?? []).map(({ input, output }) => [input, output]);
  const text = JSON.stringify([problem.statementMd || problem.statementZhMd, samples]);
  return createHash('sha256').update(text).digest('hex').slice(0, 24);
}

export function saveProblem(platform, problem) {
  const key = `${platform}:${problem.id}`;
  if (problem.reuseOf || !(problem.statementMd || problem.statementZhMd)) {
    pendingJudges.delete(key);
  } else {
    const previous = loadProblem(platform, problem.id);
    const fingerprint = judgeFingerprint(problem);
    const judge = problem.judge ?? previous?.judge;
    if (judge?.fingerprint === fingerprint) {
      problem = { ...problem, judge };
      pendingJudges.delete(key);
    } else {
      if (problem.judge) problem = { ...problem, judge: undefined };
      if (!previous || judge || judgeFingerprint(previous) !== fingerprint) {
        pendingJudges.set(key, { platform, id: problem.id });
      }
    }
  }
  writeJson(problemFile(platform, problem.id), problem);
}

export function problemExists(platform, id) {
  return fs.existsSync(problemFile(platform, id));
}

/** 文件存在且题面完整才算已收录。
 *  - 普通题：statementMd 非空；
 *  - 复用题（站内 codeforces 题库同名题）：reuseOf 存根即视为已收录，题面由站点
 *    在渲染时从原题记录读取，不重复保存；
 *  - PDF 题面（ICPC gym 常见）：仓库只存提取文字，PDF 原件是远端原站地址，
 *    不落任何文件 —— statementPdf 非空即可展示（文字提取可能为空）。 */
export function problemComplete(platform, id) {
  const p = loadProblem(platform, id);
  if (!p) return false;
  if (p.statementMd || p.reuseOf) return true;
  return Boolean(p.statementPdf);
}
