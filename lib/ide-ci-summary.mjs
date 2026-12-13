function runSummary(run) {
  const stats = run.stats ?? {};
  return {
    startedAt: run.startedAt,
    durationMs: run.durationMs,
    stats: {
      new: stats.new ?? 0,
      updated: stats.updated ?? 0,
      translated: stats.translated ?? 0,
      failed: stats.failed ?? 0,
    },
  };
}

function rows(value) {
  return Array.isArray(value) ? value.filter((row) => row && typeof row === 'object') : [];
}

export function summarizeIdeCiRuns(input) {
  const runs = rows(input);
  const latest = runs[0];
  if (!latest) return { count: 0, latest: null, history: [] };

  const incomplete = rows(latest.incomplete);
  const nextPlan = rows(latest.nextPlan);
  const summary = runSummary(latest);
  if (typeof latest.stats?.pendingCount === 'number') summary.stats.pendingCount = latest.stats.pendingCount;

  return {
    count: runs.length,
    latest: {
      ...summary,
      trigger: latest.trigger,
      fetched: rows(latest.fetched).map(({ platform, problemId, title, status }) => ({ platform, problemId, title, status })),
      incompleteCount: incomplete.length,
      incomplete: incomplete.slice(0, 6).map(({ problemId, reason }) => ({ problemId, reason })),
      nextPlanCount: nextPlan.length,
      nextPlan: nextPlan.slice(0, 12).map(({ platform, problemId, attempts }) => ({ platform, problemId, attempts })),
      errors: rows(latest.errors).slice(0, 6).map(({ scope, message }) => ({ scope, message })),
    },
    history: runs.slice(1, 6).map(runSummary),
  };
}
