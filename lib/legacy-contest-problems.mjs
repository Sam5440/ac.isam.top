import fs from 'node:fs';
import path from 'node:path';

import { isSafeProblemId, problemFileName } from './problem-id.mjs';
import { PLATFORMS } from './platforms.js';
import { summarizeProblem } from './recent-problems.mjs';

const DATA_ROOT = path.join(process.cwd(), 'data');

function getProblem(dataRoot, platform, problemId) {
  if (!PLATFORMS.some((entry) => entry.id === platform) || !isSafeProblemId(String(problemId))) return null;
  try {
    const file = path.join(dataRoot, platform, 'problems', `${problemFileName(problemId)}.json`);
    const problem = JSON.parse(fs.readFileSync(file, 'utf8'));
    return problem?.id ? problem : null;
  } catch {
    return null;
  }
}

export function legacyContestProblemSummaries(contest, byProblem, dataRoot = DATA_ROOT) {
  const seen = new Set();
  return (contest.problems ?? [])
    .map((id) => {
      const key = `${contest.platform}:${String(id).toLowerCase()}`;
      const problem = byProblem.get(key);
      if (problem) return problem;
      if (seen.has(key)) return null;
      seen.add(key);
      const fullProblem = getProblem(dataRoot, contest.platform, id);
      return fullProblem ? summarizeProblem(fullProblem) : null;
    })
    .filter((problem) => problem.id)
    .sort((first, second) => String(first.index ?? '').localeCompare(String(second.index ?? ''), undefined, { numeric: true }));
}
