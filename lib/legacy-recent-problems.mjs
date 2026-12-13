import fs from 'node:fs';
import path from 'node:path';

import { PLATFORMS } from './platforms.js';
import { isSafeProblemId } from './problem-id.mjs';
import { selectRecentlyFetched, summarizeProblem } from './recent-problems.mjs';

function readJsonSafe(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

export function readLegacyRecentlyFetchedProblems(dataRoot = path.resolve('data'), limit = 60) {
  const problems = [];
  for (const { id: platform } of PLATFORMS) {
    const directory = path.join(dataRoot, platform, 'problems');
    let files;
    try {
      files = fs.readdirSync(directory);
    } catch {
      continue;
    }
    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      const problem = readJsonSafe(path.join(directory, file));
      if (!problem?.id || !problem.fetchedAt || !isSafeProblemId(String(problem.id))) continue;
      problems.push(summarizeProblem(problem));
    }
  }
  return selectRecentlyFetched(problems, limit);
}
