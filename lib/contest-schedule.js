import snapshot from '../data/clist.json';
import { clistTimestamp } from './clist-snapshot.mjs';

// 构建时打包 CI 快照；先标明 Clist 的 UTC 时区，再按浏览器本地日期展示。
const contests = snapshot.contests.map((contest) => ({
  ...contest, start: clistTimestamp(contest.start), end: clistTimestamp(contest.end),
}));

export const scheduleFetchedAt = snapshot.fetchedAt;
export const scheduleStart = snapshot.range ? Date.parse(snapshot.range.start) : Date.parse(scheduleFetchedAt) - 30 * 86_400_000;
export const scheduleEnd = snapshot.range ? Date.parse(snapshot.range.end) : Date.parse(scheduleFetchedAt) + 61 * 86_400_000;
export const scheduleSites = [...new Set(contests.map((contest) => contest.resource))].sort();

export function contestsInRange(start, endExclusive, source = contests) {
  return (Array.isArray(source) ? source : []).filter((contest) => {
    const time = Date.parse(contest.start);
    return time >= start && time < endExclusive;
  });
}
