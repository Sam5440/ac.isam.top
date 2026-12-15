import { problemJudgeType } from './judge-types.mjs';
import { PLATFORMS } from './platforms.js';

export const PROBLEM_PAGE_SIZE = 50;
export const PROBLEM_BANDS = ['all', '0-1199', '1200-1599', '1600-2099', '2100-2399', '2400-9999', 'unrated'];
const platformIds = PLATFORMS.map(({ id }) => id);
const snapshots = new WeakMap();
const MAX_FILTERS_PER_SNAPSHOT = 8;
const bandBounds = new Map(PROBLEM_BANDS
  .filter((band) => band.includes('-'))
  .map((band) => [band, band.split('-').map(Number)]));

export function normalizeProblemQuery(input = {}) {
  const get = (name) => typeof input.get === 'function' ? input.get(name) : input[name];
  const page = Number(get('page'));
  return {
    platform: platformIds.includes(get('platform')) ? get('platform') : 'all',
    band: PROBLEM_BANDS.includes(get('band')) ? get('band') : 'all',
    q: String(get('q') || '').trim().slice(0, 200),
    page: Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1,
  };
}

export function problemQueryString(input) {
  const query = normalizeProblemQuery(input);
  const params = new URLSearchParams();
  if (query.platform !== 'all') params.set('platform', query.platform);
  if (query.band !== 'all') params.set('band', query.band);
  if (query.q) params.set('q', query.q);
  if (query.page > 1) params.set('page', String(query.page));
  return params.toString();
}

export function matchesProblemBand(difficulty, band) {
  if (band === 'all') return true;
  if (band === 'unrated') return difficulty == null;
  if (difficulty == null) return false;
  const value = Math.max(0, Math.round(difficulty));
  const [low, high] = bandBounds.get(band) ?? band.split('-').map(Number);
  return value >= low && value <= high;
}

function problemSnapshot(problems) {
  const cached = snapshots.get(problems);
  if (cached) return cached;
  const { compare } = new Intl.Collator(undefined, { numeric: true });
  const sorted = problems.slice().sort((first, second) =>
    platformIds.indexOf(first.platform) - platformIds.indexOf(second.platform)
    || compare(String(second.contestId), String(first.contestId))
    || compare(String(first.index), String(second.index)),
  );
  const snapshot = { sorted, filters: new Map() };
  snapshots.set(problems, snapshot);
  return snapshot;
}

function filteredProblems(problems, query) {
  const { sorted, filters } = problemSnapshot(problems);
  const keyword = query.q.toLowerCase();
  if (query.platform === 'all' && query.band === 'all' && !keyword) return sorted;

  const key = JSON.stringify([query.platform, query.band, keyword]);
  const cached = filters.get(key);
  if (cached) {
    filters.delete(key);
    filters.set(key, cached);
    return cached;
  }
  const filtered = sorted.filter((problem) =>
    (query.platform === 'all' || problem.platform === query.platform)
    && matchesProblemBand(problem.difficulty, query.band)
    && (!keyword || [problem.title, problem.titleZh, problem.id, problem.contestId]
      .some((value) => String(value ?? '').toLowerCase().includes(keyword))),
  );
  if (filters.size >= MAX_FILTERS_PER_SNAPSHOT) filters.delete(filters.keys().next().value);
  filters.set(key, filtered);
  return filtered;
}

export function queryProblems(problems, input = {}) {
  const query = normalizeProblemQuery(input);
  const filtered = filteredProblems(problems, query);
  const pages = Math.max(1, Math.ceil(filtered.length / PROBLEM_PAGE_SIZE));
  const page = Math.min(query.page, pages);
  return {
    page, pages, pageSize: PROBLEM_PAGE_SIZE, total: filtered.length,
    items: filtered.slice((page - 1) * PROBLEM_PAGE_SIZE, page * PROBLEM_PAGE_SIZE).map((problem) => ({
      id: problem.id, platform: problem.platform, contestId: problem.contestId, index: problem.index,
      title: problem.title, titleZh: problem.titleZh ?? null, difficulty: problem.difficulty ?? null,
      judgeType: problemJudgeType(problem),
      translated: Boolean(problem.translated ?? problem.statementZhMd),
    })),
  };
}
