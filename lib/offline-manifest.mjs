export function indexContestProblems(summaries) {
  const byProblem = new Map();
  for (const summary of summaries) {
    byProblem.set(`${summary.platform}:${String(summary.id).toLowerCase()}`, summary);
  }
  return byProblem;
}

export function contestProblemLinks(contest, byProblem) {
  return (contest.problems ?? [])
    .map((id) => byProblem.get(`${contest.platform}:${String(id).toLowerCase()}`))
    .filter(Boolean)
    .sort((first, second) => String(first.index ?? '').localeCompare(String(second.index ?? ''), undefined, { numeric: true }))
    .map((problem) => ({
      platform: contest.platform,
      id: problem.id,
      page: `/problems/${contest.platform}/${encodeURIComponent(String(problem.id))}`,
    }));
}
