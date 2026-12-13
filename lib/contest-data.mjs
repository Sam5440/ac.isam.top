import fs from 'node:fs';
import path from 'node:path';

import { compareContests, queryContests } from './contest-query.mjs';
import { PLATFORMS } from './platforms.js';
import { privateContestSummaries } from './private-data.mjs';

const files = new Map(PLATFORMS.map(({ id }) => [id, path.join(process.cwd(), 'data', id, 'contests.json')]));
const cache = new Map();
const empty = Object.freeze([]);
let publicSnapshot;
let listSnapshot;

function readPlatform(platform) {
  const file = files.get(platform);
  if (!file) return empty;
  try {
    const stat = fs.statSync(file);
    const version = `${stat.mtimeMs}:${stat.size}`;
    const previous = cache.get(platform);
    if (previous?.version === version) return previous.contests;
    const contests = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(contests)) return empty;
    cache.set(platform, { version, contests });
    return contests;
  } catch {
    cache.delete(platform);
    return empty;
  }
}

function publicContests() {
  const sources = PLATFORMS.map(({ id }) => readPlatform(id));
  if (!publicSnapshot || sources.some((source, index) => source !== publicSnapshot.sources[index])) {
    publicSnapshot = { sources, contests: sources.flat().sort(compareContests) };
  }
  return publicSnapshot.contests;
}

export function getAllContests() {
  return publicContests().slice();
}

export function getContests(platform) {
  return readPlatform(platform).slice().sort(compareContests);
}

export function getContest(platform, contestId) {
  const key = String(contestId).toLowerCase();
  return readPlatform(platform).find((contest) => String(contest.id).toLowerCase() === key) ?? null;
}

export function getContestPage(input) {
  const contests = publicContests();
  const locked = privateContestSummaries();
  const signature = JSON.stringify(locked);
  if (listSnapshot?.contests !== contests || listSnapshot.signature !== signature) {
    const ordered = locked.length ? contests.concat(locked).sort(compareContests) : contests;
    listSnapshot = { contests, signature, ordered };
  }
  return queryContests(listSnapshot.ordered, input, { sorted: true });
}
