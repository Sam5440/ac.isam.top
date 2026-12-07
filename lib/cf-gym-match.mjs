/**
 * CF Gym 标题 / 年份过滤（纯函数，无副作用，Node 与浏览器均可导入）。
 *
 * 背景（2026-12-07）：`fetch-cf-gyms.mjs` 默认按「官方发起 或 一题通过数 > 100」
 * 决定是否拉题面，会把大量非官方 ICPC/CCPC 场次挡掉。需要一次「抓全部 ICPC/CCPC」
 * 的定向回填时，用 `--title-match <regex> [--since <date>]` 显式覆盖这条准入规则。
 *
 * 约定：
 *  - 标题命中不区分大小写（`icpc|ccpc` 同时命中 ICPC/CCPC 与连字符写法）；
 *  - include（`--title-match`）与 exclude（`--exclude-title-match`）可组合：
 *    先要求命中 include（若有），再排除命中 exclude（若有）；
 *  - `cnXcpc`（`--cn-xcpc`）用 `lib/cn-xcpc.mjs` 的三级判定替代正则 include，
 *    只收中国大陆 + 港澳台的 XCPC（core + provincial；`--cn-xcpc-tier` 可换档）；
 *    正则 include 与 cnXcpc 同时给时两者都要满足；
 *  - 有 `startTime` 且早于 `since` 的场次排除；`startTime` 为 null（隐藏 gym 无权威
 *    时间）保留 —— 不能因为拿不到时间就漏掉隐藏场次；
 *  - 排序：有时间按开始时间降序，null 排在有时间的之后，再按 id 数值降序兜底。
 *
 * 只做判定与排序，不读写文件、不联网；测试见 `test/cf-gym-match.test.mjs`。
 */

import { classifyCnXcpc, tierMatches } from './cn-xcpc.mjs';

/** 去掉首尾空白后校验：日期部分必须是合法的 YYYY-MM-DD（防止 2026-02-31 被 Date 归一化）。 */
function parseDatePart(y, mo, d) {
  const ms = Date.UTC(y, mo - 1, d);
  const cd = new Date(ms);
  if (cd.getUTCFullYear() !== y || cd.getUTCMonth() !== mo - 1 || cd.getUTCDate() !== d) return NaN;
  return ms;
}

/**
 * 把 `YYYY-MM-DD` 或 ISO 8601 字符串解析为毫秒时间戳。
 * 不带时区的时间部分按 UTC 解释，保证结果与运行机器时区无关。
 * 非法输入抛可读错误（CLI 侧捕获后以退出码结束）。
 */
export function parseSince(input) {
  if (typeof input !== 'string' || !input.trim()) {
    throw new Error(`非法的 since 日期：${JSON.stringify(input)}（应为 YYYY-MM-DD 或 ISO 8601）`);
  }
  const s = input.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(s);
  if (!m) {
    throw new Error(`非法的 since 日期：${JSON.stringify(input)}（应为 YYYY-MM-DD 或 ISO 8601）`);
  }
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dayMs = parseDatePart(y, mo, d);
  if (!Number.isFinite(dayMs)) {
    throw new Error(`非法的 since 日期：${JSON.stringify(input)}（日期不存在）`);
  }
  // 仅日期：UTC 零点；带时间：无时区按 UTC，有时区按 Date.parse 的完整语义
  if (m[4] == null) return dayMs;
  const tz = m[8];
  if (!tz) return Date.UTC(y, mo - 1, d, Number(m[4]), Number(m[5]), Number(m[6] ?? 0), Number((m[7] ?? '0').padEnd(3, '0')));
  const parsed = Date.parse(s.replace(' ', 'T'));
  if (!Number.isFinite(parsed)) {
    throw new Error(`非法的 since 日期：${JSON.stringify(input)}（ISO 8601 无法解析）`);
  }
  return parsed;
}

/**
 * 编译一个可复用的过滤器。
 * @param {{ titlePattern?: string|RegExp|null, excludePattern?: string|RegExp|null,
 *           since?: string|null, cnXcpc?: boolean|string|null }} opts
 *   - titlePattern：只保留标题命中的 gym（include）；
 *   - excludePattern：排除标题命中的 gym（exclude，可与 include 组合）；
 *   - since：排除开始时间早于该日期的 gym（无 startTime 的隐藏 gym 保留）；
 *   - cnXcpc：用 `lib/cn-xcpc.mjs` 判定中国 XCPC。`true` 等价于 `'xcpc'`
 *     （core + provincial）；也可传 `'core'` / `'provincial'` / `'school'` / `'all'`。
 * @returns {{ regex: RegExp|null, excludeRegex: RegExp|null, titlePattern: string|null,
 *            excludePattern: string|null, since: string|null, sinceMs: number|null,
 *            cnXcpcTier: string|null }}
 */
export function buildGymMatcher({ titlePattern, excludePattern, since, cnXcpc } = {}) {
  const compile = (pattern, label) => {
    if (pattern == null || pattern === '') return null;
    if (pattern instanceof RegExp) return pattern;
    try {
      return new RegExp(String(pattern), 'i');
    } catch (e) {
      throw new Error(`非法的${label}正则 ${JSON.stringify(String(pattern))}：${e.message}`);
    }
  };
  const regex = compile(titlePattern, '标题');
  const excludeRegex = compile(excludePattern, '排除');
  let sinceMs = null;
  if (since != null && since !== '') {
    sinceMs = parseSince(since);
  }
  let cnXcpcTier = null;
  if (cnXcpc != null && cnXcpc !== false && cnXcpc !== 'false') {
    cnXcpcTier = cnXcpc === true || cnXcpc === 'true' || cnXcpc === 'xcpc' ? 'xcpc' : String(cnXcpc);
    const valid = ['xcpc', 'core', 'provincial', 'school', 'all'];
    if (!valid.includes(cnXcpcTier)) {
      throw new Error(`非法的 --cn-xcpc 档位 ${JSON.stringify(cnXcpcTier)}（可选：${valid.join(' / ')}）`);
    }
  }
  return {
    regex,
    excludeRegex,
    titlePattern: regex ? String(titlePattern) : null,
    excludePattern: excludeRegex ? String(excludeRegex) : null,
    since: since ?? null,
    sinceMs,
    cnXcpcTier,
  };
}

/** cnXcpc 档位判定：`xcpc` = core + provincial（校赛不算 XCPC）。
 *  传入整场对象而不是只传 title，这样 CF API 的权威 `country` 字段能参与判定。 */
function matchesCnXcpc(contest, tier) {
  const { tier: t } = classifyCnXcpc(contest);
  if (tier === 'xcpc') return t === 'core' || t === 'provincial';
  return tierMatches(t, tier);
}

/**
 * 单场判定：标题命中 include（若有）；标题命中 exclude（若有）则排除；
 * 有明确 startTime 且早于 since 则排除。`startTime` 缺失/非法（隐藏 gym）保留。
 */
export function isMatchedGym(contest, matcher) {
  if (!matcher) return true;
  const title = contest?.title;
  if (matcher.regex) {
    if (typeof title !== 'string' || !matcher.regex.test(title)) return false;
  }
  if (matcher.cnXcpcTier) {
    if (typeof title !== 'string' || !matchesCnXcpc(contest, matcher.cnXcpcTier)) return false;
  }
  if (matcher.excludeRegex) {
    if (typeof title === 'string' && matcher.excludeRegex.test(title)) return false;
  }
  if (matcher.sinceMs != null && contest?.startTime) {
    const ms = new Date(contest.startTime).getTime();
    if (Number.isFinite(ms) && ms < matcher.sinceMs) return false;
  }
  return true;
}

/** 时间戳：开始时间有效返回毫秒，否则 null（用于把 null 排到最后）。 */
function startMs(contest) {
  if (!contest?.startTime) return null;
  const ms = new Date(contest.startTime).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/**
 * 命中场次排序：开始时间降序；时间缺失排在有时间之后；同时间的按 id 数值降序。
 * 返回新数组，不修改入参（稳定排序语义由显式比较器保证）。
 */
export function sortGymJobs(list) {
  return [...(list ?? [])].sort((a, b) => {
    const ta = startMs(a);
    const tb = startMs(b);
    if (ta != null && tb != null) {
      if (tb !== ta) return tb - ta;
    } else if (ta != null) {
      return -1;
    } else if (tb != null) {
      return 1;
    }
    return (Number(b?.id) || 0) - (Number(a?.id) || 0);
  });
}

/** 便捷入口：过滤 + 排序。未传 matcher 时仅排序（保持与 CLI 默认一致的语义）。 */
export function matchGymJobs(list, matcher) {
  const filtered = matcher ? (list ?? []).filter((c) => isMatchedGym(c, matcher)) : [...(list ?? [])];
  return sortGymJobs(filtered);
}
