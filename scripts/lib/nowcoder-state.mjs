/**
 * 牛客历史补抓的两份**入库状态**（`data/nowcoder/`）：
 *  - `history-state.json`：断点续跑游标（本文件上半部分）；
 *  - `access-state.json`：匿名不可见场次账本（付费 / 需报名 / 空题单，本文件下半部分）。
 *
 * 为什么必须入库：CI 每天是干净 checkout，游标只放 `.cache/` 就等于每次都从
 * 列表第 1 页重扫 46 页 / 从最大 id 重新探测。这里只存体积很小、且对续跑必要的
 * 字段；失败账本仍然是瞬态（留在 `.cache/nowcoder-history/failures.json`）。
 *
 * 读取优先级：`data/nowcoder/history-state.json` → 旧版 `.cache/.../scan.json`
 * （读到就迁移一次并落盘）→ 默认值。写盘统一走 `scripts/lib/util.mjs` 的 `writeJson`
 * （tmp + rename 原子写）。
 *
 * 纯函数（`normalizeState` / `mergeState`）与 IO 分开，便于单测。
 */

import fs from 'node:fs';
import path from 'node:path';

import { writeJson } from './util.mjs';

export const STATE_FORMAT = 'ac-nowcoder-history-state';
export const STATE_VERSION = 1;
export const DEFAULT_FLOOR = 10000;

export const HISTORY_STATE_PATH = path.resolve(process.cwd(), 'data/nowcoder/history-state.json');
export const LEGACY_SCAN_STATE_PATH = path.resolve(process.cwd(), '.cache/nowcoder-history/scan.json');

const intOr = (v, dflt) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : dflt;
};
const posInt = (v, dflt) => Math.max(1, intOr(v, dflt));
/** 正整数或 null：垃圾值不能瞎写成 1（否则 `--scan` 会把「总页数」当成 1 页，从第 1 页重扫）。 */
const posIntOrNull = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 1 ? Math.trunc(n) : null;
};
const nonNeg = (v, dflt = 0) => Math.max(0, intOr(v, dflt));
const strOr = (v) => (typeof v === 'string' && v ? v : null);

/** 任意输入（缺失 / 旧版 / 半截 JSON）→ 结构完整的游标状态。 */
export function normalizeState(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const st = s.stats && typeof s.stats === 'object' ? s.stats : {};
  return {
    format: STATE_FORMAT,
    version: STATE_VERSION,
    // 列表模式游标（1 起）：扫到第几页、总页数、完整扫完的时间
    listNextPage: posInt(s.listNextPage, 1),
    lastPage: posIntOrNull(s.lastPage),
    lastCompletedAt: strOr(s.lastCompletedAt),
    // ID 探测回退（列表不可用时）
    nextId: s.nextId == null ? null : intOr(s.nextId, null),
    floor: intOr(s.floor, DEFAULT_FLOOR),
    idScanStartedAt: s.idScanStartedAt == null ? null : intOr(s.idScanStartedAt, null),
    idScanned: nonNeg(s.idScanned),
    updatedAt: strOr(s.updatedAt),
    stats: {
      scannedPages: nonNeg(st.scannedPages),
      contests: nonNeg(st.contests),
      savedStatements: nonNeg(st.savedStatements),
      // 最近一次「题单抓取成功」的比赛 id（不是「保存题面成功」，CI 排障时看这个）。
      // 早期版本写的字段名是 lastSavedContest，这里只读兼容、不再回写。
      lastListOkContest:
        st.lastListOkContest != null
          ? String(st.lastListOkContest)
          : st.lastSavedContest == null
            ? null
            : String(st.lastSavedContest),
    },
  };
}

/** 合并补丁（stats 逐字段合并，其余覆盖）。null/undefined 视为「不动」。 */
export function mergeState(prev, patch = {}) {
  const base = normalizeState(prev);
  const p = patch && typeof patch === 'object' ? patch : {};
  const out = { ...base };
  for (const [k, v] of Object.entries(p)) {
    if (k === 'stats') continue;
    if (v !== null && v !== undefined) out[k] = v;
  }
  if (p.stats && typeof p.stats === 'object') {
    out.stats = { ...base.stats };
    for (const [k, v] of Object.entries(p.stats)) {
      if (v !== null && v !== undefined) out.stats[k] = v;
    }
  }
  return normalizeState(out);
}

/**
 * 单场比赛在 `--statements` 里的下一步（纯函数，便于单测）。
 *
 * 关键点：**「整场已完整」不看题单缓存**。`.cache` 是瞬态的，CI 每次干净 checkout
 * 都会丢 `lists.json`；如果只有「缓存新鲜 + 已完整」才跳过，那么 CI 每轮都要为
 * 1163 场已经完整的比赛重发 problem-list 请求（2026-12-06 实测 584 次/3 分钟）。
 * 缓存只在「有缺题」时才需要——缺题时必须知道完整题单才能补齐。
 *
 *  - 'empty'      ：题单为空（课程习题集等），不请求
 *  - 'complete'   ：题单里的题全部已入库，整场 0 请求
 *  - 'use-list'   ：有缺题且题单缓存新鲜 → 直接用缓存
 *  - 'fetch-list' ：有缺题且没有新鲜缓存 → 先取题单
 */
export function planContest({ problems, isComplete, hasFreshList }) {
  const list = Array.isArray(problems) ? problems : [];
  if (!list.length) return 'empty';
  if (list.every((pid) => isComplete(pid))) return 'complete';
  return hasFreshList ? 'use-list' : 'fetch-list';
}

/**
 * 定向重抓后的合并：新题面覆盖，但**已有的机器译文必须原样保留**。
 *
 * 英文题的 `buildProblem` 会把 `statementZhMd` 置 null（交给翻译队列），重抓直接
 * 覆盖就等于清掉已翻译好的译文（`repair-formulas` 踩过一次：24 道 ICPC 题丢译文）。
 * 这里只在「新结果没有译文、旧记录有译文」时搬运旧字段，其余一律用新结果。
 */
export function mergeRefetchedProblem(prev, next) {
  const old = prev && typeof prev === 'object' ? prev : null;
  if (!old || !old.statementZhMd || next.statementZhMd) return next;
  return {
    ...next,
    statementZhMd: old.statementZhMd,
    titleZh: old.titleZh ?? next.titleZh ?? null,
    ...(old.translateModel ? { translateModel: old.translateModel } : {}),
    ...(old.translatedAt ? { translatedAt: old.translatedAt } : {}),
  };
}

export function readJsonFile(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * 读入库游标。返回 `{ state, source, migrated }`：
 *  - source = 'data' | 'legacy-cache' | 'default'
 *  - migrated = true 表示这次把旧 `.cache/scan.json` 迁移进了仓库文件
 */
export function readHistoryState({ statePath = HISTORY_STATE_PATH, legacyPath = LEGACY_SCAN_STATE_PATH } = {}) {
  const fromData = readJsonFile(statePath);
  if (fromData) return { state: normalizeState(fromData), source: 'data', migrated: false };

  const legacy = readJsonFile(legacyPath);
  if (legacy) {
    const state = normalizeState({ ...legacy, updatedAt: new Date().toISOString() });
    writeJson(statePath, state);
    return { state, source: 'legacy-cache', migrated: true };
  }
  return { state: normalizeState({}), source: 'default', migrated: false };
}

/** 读 → 合并补丁 → 原子写盘。返回写入后的完整状态。 */
export function writeHistoryState(patch, { statePath = HISTORY_STATE_PATH } = {}) {
  const cur = readHistoryState({ statePath }).state;
  const next = mergeState(cur, patch);
  next.updatedAt = new Date().toISOString();
  writeJson(statePath, next);
  return next;
}


// ===========================================================================
// access-state：匿名不可见场次的账本（`data/nowcoder/access-state.json`）
// ===========================================================================
//
// 为什么入库：`.cache/nowcoder-history/{paid,signup,empty-contests}.json` 是瞬态的，
// CI 每次干净 checkout 后都要重新探测 275 场（付费 188 + 需报名 73 + 空题单 14），
// 每场至少 1 次 problem-list + 1 次题面请求。入库后这些请求直接省掉。
//
// 只存 id + 原因 + 时间，不含题面（体积 < 50KB）。读取优先仓库文件，缺失时从
// `.cache` 的三个旧账本合并迁移一次；之后写盘只写仓库文件（写两个地方必然打架）。

export const ACCESS_FORMAT = 'ac-nowcoder-access-state';
export const ACCESS_VERSION = 1;

export const ACCESS_STATE_PATH = path.resolve(process.cwd(), 'data/nowcoder/access-state.json');
export const LEGACY_ACCESS_PATHS = {
  paid: path.resolve(process.cwd(), '.cache/nowcoder-history/paid.json'),
  signup: path.resolve(process.cwd(), '.cache/nowcoder-history/signup.json'),
  empty: path.resolve(process.cwd(), '.cache/nowcoder-history/empty-contests.json'),
};

/** 账本键：只认纯数字比赛 id（与 contests.json 的 id 口径一致）。 */
const isContestId = (v) => /^\d{3,}$/.test(String(v));

function normalizeEntries(raw) {
  const out = {};
  if (Array.isArray(raw)) {
    // 旧版格式：`['133885', '133884']`
    for (const id of raw) if (isContestId(id)) out[String(id)] = { at: null };
    return out;
  }
  if (!raw || typeof raw !== 'object') return out;
  for (const [id, v] of Object.entries(raw)) {
    if (!isContestId(id)) continue;
    const e = v && typeof v === 'object' ? v : {};
    out[String(id)] = {
      at: typeof e.at === 'string' && e.at ? e.at : null,
      ...(typeof e.reason === 'string' && e.reason ? { reason: e.reason } : {}),
    };
  }
  return out;
}

/** 任意输入（缺失 / 旧版数组 / 半截 JSON）→ 结构完整的账本。 */
export function normalizeAccess(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    format: ACCESS_FORMAT,
    version: ACCESS_VERSION,
    updatedAt: typeof src.updatedAt === 'string' && src.updatedAt ? src.updatedAt : null,
    paid: normalizeEntries(src.paid),
    signup: normalizeEntries(src.signup),
    empty: normalizeEntries(src.empty),
  };
}

/** 三类账本合并（同 id 取先出现的 at/reason；用于「仓库文件 + .cache 旧账本」求并集）。 */
export function mergeAccess(...states) {
  const list = states.filter(Boolean).map(normalizeAccess);
  const out = normalizeAccess(null);
  for (const st of list) {
    for (const kind of ['paid', 'signup', 'empty']) {
      for (const [id, e] of Object.entries(st[kind])) {
        const prev = out[kind][id];
        if (!prev) {
          out[kind][id] = e;
          continue;
        }
        out[kind][id] = {
          at: prev.at || e.at,
          ...(prev.reason || e.reason ? { reason: prev.reason || e.reason } : {}),
        };
      }
    }
  }
  return out;
}

/** 幂等的并集比较：返回 true 表示 b 相比 a 带来了新条目（需要落盘）。 */
export function accessChanged(a, b) {
  const x = normalizeAccess(a);
  const y = normalizeAccess(b);
  return ['paid', 'signup', 'empty'].some((k) => {
    const ka = Object.keys(x[k]);
    const ky = Object.keys(y[k]);
    return ky.length !== ka.length || ky.some((id) => !(id in x[k]));
  });
}

export function accessCounts(state) {
  const s = normalizeAccess(state);
  return {
    paid: Object.keys(s.paid).length,
    signup: Object.keys(s.signup).length,
    empty: Object.keys(s.empty).length,
  };
}

/**
 * 读账本：仓库文件 → `.cache` 三个旧账本（不存在则空）。
 * 返回 `{ state, source, migrated }`：
 *  - source = 'data' | 'legacy-cache' | 'default'
 *  - migrated = 本次把 `.cache` 旧账本并进仓库文件并落盘
 *  - mergedFromCache = 并集里是否有 `.cache` 贡献（仓库文件已存在时也可能为 true）
 */
export function readAccessState({
  statePath = ACCESS_STATE_PATH,
  legacyPaths = LEGACY_ACCESS_PATHS,
  persist = true,
} = {}) {
  const fromData = readJsonFile(statePath);
  const legacy = {
    paid: readJsonFile(legacyPaths.paid),
    signup: readJsonFile(legacyPaths.signup),
    empty: readJsonFile(legacyPaths.empty),
  };
  const hasLegacy = ['paid', 'signup', 'empty'].some((k) => legacy[k] != null);
  const legacyState = hasLegacy ? normalizeAccess(legacy) : null;
  const base = fromData ? normalizeAccess(fromData) : normalizeAccess(null);
  const merged = mergeAccess(base, legacyState);
  const mergedFromCache = accessChanged(base, merged);
  const source = fromData ? 'data' : hasLegacy ? 'legacy-cache' : 'default';

  // 只有并集带来新条目时才落盘：`--status` 不该凭空在仓库里创建空账本
  if (persist && mergedFromCache) {
    merged.updatedAt = new Date().toISOString();
    writeJson(statePath, merged);
  }
  return { state: merged, source, migrated: !fromData && hasLegacy, mergedFromCache };
}

/** 写账本（原子写），返回写入后的完整结构。 */
export function writeAccessState(state, { statePath = ACCESS_STATE_PATH } = {}) {
  const next = normalizeAccess(state);
  next.updatedAt = new Date().toISOString();
  writeJson(statePath, next);
  return next;
}
