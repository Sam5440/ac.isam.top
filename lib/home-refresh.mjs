export const HOME_DATA_CACHE_KEY = 'ac-home-data-v1';
export const HOME_REFRESH_EVENT = 'ac-home-refresh';

let pendingRefresh;
let pendingController;

function timestamp(value) {
  const parsed = Date.parse(String(value ?? ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

export function isHomeData(value) {
  return Boolean(value && typeof value === 'object' && value.stats && Array.isArray(value.contests)
    && Array.isArray(value.fetchedContests) && Array.isArray(value.recentProblems) && Array.isArray(value.fetchedProblems));
}

export function isNewerHomeData(next, current) {
  if (!isHomeData(next)) return false;
  if (!isHomeData(current)) return true;
  const [nextIndex, nextSchedule] = homeDataVersion(next);
  const [currentIndex, currentSchedule] = homeDataVersion(current);
  return nextIndex > currentIndex || nextSchedule > currentSchedule;
}

function homeDataVersion(data) {
  return [timestamp(data?.generatedAt), timestamp(data?.scheduleFetchedAt)];
}

export function mergeHomeData(next, current) {
  if (!isHomeData(current)) return next;
  if (!isHomeData(next)) return current;
  const useNextIndex = timestamp(next.generatedAt) > timestamp(current.generatedAt);
  const useNextSchedule = timestamp(next.scheduleFetchedAt) > timestamp(current.scheduleFetchedAt)
    || !Array.isArray(current.scheduleContests);
  return {
    ...current,
    ...(useNextIndex ? {
      generatedAt: next.generatedAt,
      stats: next.stats,
      contests: next.contests,
      fetchedContests: next.fetchedContests,
      recentProblems: next.recentProblems,
      fetchedProblems: next.fetchedProblems,
    } : {}),
    ...(useNextSchedule ? {
      scheduleFetchedAt: next.scheduleFetchedAt,
      scheduleContests: next.scheduleContests ?? [],
    } : {}),
    renderedAt: useNextIndex ? next.renderedAt : current.renderedAt,
  };
}

export function refreshHomeData(force = false) {
  if (pendingRefresh && !force) return pendingRefresh;
  if (force) pendingController?.abort();
  const controller = new AbortController();
  const request = fetch('/api/home?refresh=' + Date.now(), { cache: 'no-store', signal: controller.signal })
    .then(async (response) => {
      if (!response.ok) throw new Error('首页数据加载失败（HTTP ' + response.status + '）');
      const data = await response.json();
      if (!isHomeData(data)) throw new Error('首页数据格式无效');
      return data;
    })
    .finally(() => {
      if (pendingRefresh === request) {
        pendingRefresh = null;
        pendingController = null;
      }
    });
  pendingRefresh = request;
  pendingController = controller;
  return request;
}
