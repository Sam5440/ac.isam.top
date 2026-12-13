import { CONTEST_TYPES, contestType } from './contest-type.js';
import { ALL_PLATFORMS } from './platforms.js';

export const CONTEST_PAGE_SIZE = 50;

const PLATFORM_IDS = ALL_PLATFORMS.map(({ id }) => id);
const TYPE_IDS = new Set(CONTEST_TYPES.map(({ id }) => id));

function valueOf(input, name) {
  return typeof input?.get === 'function' ? input.get(name) : input?.[name];
}

export function normalizeContestQuery(input = {}) {
  const requestedPlatform = valueOf(input, 'platform');
  const platform = PLATFORM_IDS.includes(requestedPlatform) ? requestedPlatform : 'all';
  const requestedType = valueOf(input, 'type');
  let type = TYPE_IDS.has(requestedType) ? requestedType : 'all';
  if (type !== 'all' && platform !== 'all' && CONTEST_TYPES.find(({ id }) => id === type)?.platform !== platform) {
    type = 'all';
  }
  const parsedPage = Number(valueOf(input, 'page'));
  return {
    platform,
    type,
    q: String(valueOf(input, 'q') || '').trim().slice(0, 200),
    page: Number.isFinite(parsedPage) && parsedPage >= 1 ? Math.floor(parsedPage) : 1,
  };
}

export function contestQueryString(input) {
  const query = normalizeContestQuery(input);
  const params = new URLSearchParams();
  if (query.platform !== 'all') params.set('platform', query.platform);
  if (query.type !== 'all') params.set('type', query.type);
  if (query.q) params.set('q', query.q);
  if (query.page > 1) params.set('page', String(query.page));
  return params.toString();
}

export function contestStart(contest) {
  const value = contest.startTime ? new Date(contest.startTime).getTime() : 0;
  return Number.isFinite(value) ? value : 0;
}

export function compareContests(first, second) {
  return contestStart(second) - contestStart(first)
    || String(second.id).localeCompare(String(first.id), undefined, { numeric: true });
}

function publicContest(contest) {
  return {
    id: contest.id,
    platform: contest.platform,
    title: contest.title,
    titleZh: contest.titleZh ?? null,
    startTime: contest.startTime ?? null,
    ratedRange: contest.ratedRange ?? null,
    problemCount: contest.platform === 'private' ? null : (contest.problems ?? []).length,
    contestType: contest.contestType ?? null,
    locked: Boolean(contest.locked),
  };
}

export function queryContests(contests, input = {}, { sorted = false } = {}) {
  const query = normalizeContestQuery(input);
  const keyword = query.q.toLowerCase();
  const isUnfiltered = query.platform === 'all' && query.type === 'all' && !keyword;
  const filtered = sorted && isUnfiltered
    ? contests
    : contests.filter((contest) =>
      (query.platform === 'all' || contest.platform === query.platform)
      && (query.type === 'all' || contestType(contest) === query.type)
      && (!keyword || [contest.title, contest.titleZh, contest.id]
        .some((value) => String(value ?? '').toLowerCase().includes(keyword))),
    );
  if (!sorted) filtered.sort(compareContests);
  const pages = Math.max(1, Math.ceil(filtered.length / CONTEST_PAGE_SIZE));
  const page = Math.min(query.page, pages);
  return {
    page,
    pages,
    pageSize: CONTEST_PAGE_SIZE,
    total: filtered.length,
    items: filtered.slice((page - 1) * CONTEST_PAGE_SIZE, page * CONTEST_PAGE_SIZE).map(publicContest),
  };
}
