/**
 * 版本比较与更新变更范围计算（纯函数，可直接单测）。
 *
 * 用于全局版本更新弹窗：
 *  - 本地已看版本 `ac-seen-version-v1` 与当前运行版本 `APP_VERSION` 比较；
 *  - 或与线上 `/ac-version.json` 的最新版本比较；
 *  - 列出旧版本到最新版本之间的全部更新记录，不再漏掉中间跨过的版本。
 */

export const VERSION_SEEN_KEY = 'ac-seen-version-v1';

/** 本机已有使用痕迹的键：用于区分「全新访客」与「升级前的老用户」。 */
const PRIOR_USAGE_KEYS = [
  'stmt-settings-v1',
  'stmt-lang-v2',
  'ysc-cp-settings-v1',
  'ysc-vec-mdppy-i6',
  'ysc-tbs-kqmwjz-r9',
  'ac-simulator-contests-v1',
];

function parseVersion(raw) {
  const s = String(raw ?? '').trim().replace(/^v/i, '');
  if (!s || !/^\d+(?:\.\d+)*$/.test(s)) return null;
  return s.split('.').map((n) => Number.parseInt(n, 10));
}

/** 语义化点分版本比较：a > b 返回 1，a < b 返回 -1，相等或无效返回 0。 */
export function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return 0;
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

/**
 * 提取 `(fromVersion, toVersion]` 区间内的全部更新日志条目（按版本号降序）。
 * - `fromVersion` 为空时，仅返回 `toVersion` 本身（或最新 1 条）。
 */
export function changelogBetween(changelog, fromVersion, toVersion) {
  const list = Array.isArray(changelog) ? changelog.filter((e) => e && e.version) : [];
  if (!list.length) return [];
  const target = toVersion || list[0].version;
  if (!fromVersion || !parseVersion(fromVersion)) {
    const exact = list.filter((e) => compareVersions(e.version, target) === 0);
    return exact.length ? exact : list.slice(0, 1);
  }
  return list
    .filter(
      (e) =>
        compareVersions(e.version, fromVersion) > 0 &&
        compareVersions(e.version, target) <= 0,
    )
    .sort((a, b) => compareVersions(b.version, a.version));
}

/**
 * 判断是否需要弹出版本更新提示。
 *
 * 返回 `{ kind: 'available' | 'upgraded' | 'none', fromVersion, toVersion, entries }`：
 *  - `available`：线上 `/ac-version.json` 版本高于当前页面运行版本（需要清缓存更新）；
 *  - `upgraded`：当前页面已加载到高于本机上次已知版本的新版（展示这期间全部变更）；
 *  - `none`：无版本变化。
 */
export function detectVersionUpdate({
  currentVersion,
  seenVersion = null,
  onlineVersion = null,
  changelog = [],
  onlineChangelog = null,
  hasPriorData = false,
}) {
  const cur = String(currentVersion || '').trim();
  const seen = seenVersion ? String(seenVersion).trim() : null;
  const online = onlineVersion ? String(onlineVersion).trim() : null;

  if (online && cur && compareVersions(online, cur) > 0) {
    const base = seen && compareVersions(seen, cur) < 0 ? seen : cur;
    const source = Array.isArray(onlineChangelog) && onlineChangelog.length ? onlineChangelog : changelog;
    const entries = changelogBetween(source, base, online);
    return {
      kind: 'available',
      fromVersion: base,
      toVersion: online,
      entries,
    };
  }

  if (seen && cur && compareVersions(seen, cur) < 0) {
    const entries = changelogBetween(changelog, seen, cur);
    if (entries.length > 0) {
      return {
        kind: 'upgraded',
        fromVersion: seen,
        toVersion: cur,
        entries,
      };
    }
  }

  if (!seen && hasPriorData && cur) {
    const entries = changelogBetween(changelog, null, cur);
    if (entries.length > 0) {
      return {
        kind: 'upgraded',
        fromVersion: null,
        toVersion: cur,
        entries,
      };
    }
  }

  return {
    kind: 'none',
    fromVersion: seen || cur,
    toVersion: cur,
    entries: [],
  };
}

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function readSeenVersion(store = defaultStorage()) {
  try {
    const v = store?.getItem(VERSION_SEEN_KEY);
    return v ? String(v).trim() : null;
  } catch {
    return null;
  }
}

export function writeSeenVersion(version, store = defaultStorage()) {
  try {
    if (version) store?.setItem(VERSION_SEEN_KEY, String(version).trim());
  } catch {}
}

export function hasPriorSiteData(store = defaultStorage()) {
  if (!store) return false;
  try {
    return PRIOR_USAGE_KEYS.some((k) => store.getItem(k) != null);
  } catch {
    return false;
  }
}
