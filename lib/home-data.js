import path from 'node:path';
import { getAllContests } from './contest-data.mjs';
import { jsonSnapshot } from './json-snapshot.mjs';
import { clistTimestamp } from './clist-snapshot.mjs';
import { homeClistRange } from './home-upcoming.mjs';
import { getIndexData } from './problem-index.js';

const getClistSnapshot = jsonSnapshot(path.join(process.cwd(), 'data', 'clist.json'));

function publicContest(contest) {
  return {
    id: contest.id,
    platform: contest.platform,
    title: contest.title,
    titleZh: contest.titleZh ?? null,
    startTime: contest.startTime ?? null,
    durationSeconds: contest.durationSeconds ?? null,
    contestType: contest.contestType ?? null,
    problemCount: (contest.problems ?? []).length,
  };
}

export async function getHomeData() {
  const index = getIndexData();
  if (!index?.stats?.problems) return null;
  const now = Date.now();
  const clist = getClistSnapshot();
  const { start: scheduleStart, end: scheduleEnd } = homeClistRange(now, 60);
  const scheduleContests = (clist?.contests ?? [])
    .filter((contest) => {
      const start = Date.parse(clistTimestamp(contest.start));
      return start >= scheduleStart && start < scheduleEnd;
    })
    .map((contest) => ({ ...contest, start: clistTimestamp(contest.start), end: clistTimestamp(contest.end) }));
  const time = (contest) => new Date(contest.startTime ?? 0).getTime() || 0;
  const all = getAllContests().sort((first, second) => time(second) - time(first));
  const recent = all.filter((contest) => time(contest) <= now).slice(0, 60);
  const upcoming = all
    .filter((contest) => time(contest) > now)
    .sort((a, b) => time(a) - time(b))
    .slice(0, 60);
  const contests = [...upcoming, ...recent].map(publicContest);
  const lookup = new Map(all.map((contest) => [`${contest.platform}:${contest.id}`, contest]));
  let fetchedProblems = Array.isArray(index.recentFetchedProblems)
    ? index.recentFetchedProblems.slice(0, 60)
    : [];
  if (!Array.isArray(index.recentFetchedProblems) && (index.schemaVersion ?? 1) < 2) {
    const { readLegacyRecentlyFetchedProblems } = await import('./legacy-recent-problems.mjs');
    fetchedProblems = readLegacyRecentlyFetchedProblems();
  }
  const fetchedContests = [];
  const seen = new Set();
  for (const problem of fetchedProblems) {
    const key = `${problem.platform}:${problem.contestId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const contest = lookup.get(key);
    fetchedContests.push({
      ...(contest ? publicContest(contest) : {
        id: problem.contestId,
        platform: problem.platform,
        title: `${problem.platform} · ${problem.contestId}`,
        titleZh: null,
        startTime: null,
        problemCount: 0,
      }),
      fetchedAt: problem.fetchedAt,
    });
    if (fetchedContests.length >= 30) break;
  }
  return {
    generatedAt: index.generatedAt ?? null,
    scheduleFetchedAt: clist?.fetchedAt ?? null,
    scheduleContests,
    renderedAt: new Date().toISOString(),
    stats: index.stats,
    contests,
    fetchedContests,
    recentProblems: index.recentProblems ?? [],
    fetchedProblems,
  };
}
