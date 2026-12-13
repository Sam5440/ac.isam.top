import path from 'node:path';

import { compareContests, queryContests } from './contest-query.mjs';
import { PLATFORMS } from './platforms.js';
import { privateContestSummaries } from './private-data.mjs';
import { jsonSnapshot } from './json-snapshot.mjs';

const readers = new Map(PLATFORMS.map(({ id }) => [id, jsonSnapshot(path.join(process.cwd(), 'data', id, 'contests.json'))]));
const bySnapshot = new WeakMap();
const empty = Object.freeze([]);
let publicSnapshot;
let listSnapshot;

function readPlatform(platform) {
  const contests = readers.get(platform)?.();
  return Array.isArray(contests) ? contests : empty;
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
  return contestLookup(platform)(contestId);
}

export function contestLookup(platform) {
  const contests = readPlatform(platform);
  if (!bySnapshot.has(contests)) {
    const byId = new Map(contests.map((contest) => [String(contest.id).toLowerCase(), contest]));
    bySnapshot.set(contests, (contestId) => byId.get(String(contestId).toLowerCase()) ?? null);
  }
  return bySnapshot.get(contests);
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
