import { problemJudgeType } from './judge-types.mjs';
import { plainTitled } from './problem-title.mjs';

export const MAX_RECENT_FETCHED_PROBLEMS = 200;

export function recentProblemLimit(limit) {
  return Math.max(1, Math.min(MAX_RECENT_FETCHED_PROBLEMS, Number(limit) || 40));
}

export function summarizeProblem(problem) {
  const judgeType = problemJudgeType(problem);
  return plainTitled({
    id: problem.id,
    platform: problem.platform,
    contestId: problem.contestId,
    index: problem.index,
    title: problem.title,
    titleZh: problem.titleZh ?? null,
    difficulty: problem.difficulty ?? null,
    ...(judgeType && { judgeType }),
    translated: Boolean(problem.statementZhMd),
    fetched: Boolean(problem.statementMd || problem.statementZhMd || problem.statementPdf),
    reuseOf: problem.reuseOf ?? null,
    fetchedAt: problem.fetchedAt,
  });
}

export function selectRecentlyFetched(summaries, limit = MAX_RECENT_FETCHED_PROBLEMS) {
  return summaries
    .filter((problem) => problem.fetchedAt)
    .sort((first, second) => String(second.fetchedAt).localeCompare(String(first.fetchedAt)))
    .slice(0, recentProblemLimit(limit));
}
