/**
 * `data/cf-gyms/contests.json` 的多进程合并口径（纯函数，无 FS 副作用）。
 *
 * 背景：长跑（`--mode problems`）与附件模式分片是不同进程，各自在启动时读一份
 * contests.json 到内存。落盘时若整表覆盖，后写的一方会抹掉对方新发现的题号——
 * 2026-12-07 实测 104633/104875/104797/104207/103964/102433/102091/102004
 * 八场被写回 `problems: []`，题面文件还在但索引里查不到（页面 404）。
 *
 * 因此落盘必须是「读磁盘 → 与内存合并 → 原子写」。合并规则：
 *   1) 题号取并集并做数字感知排序（与 recordDiscoveredGym 口径一致）；
 *   2) 只存在于磁盘的场次（别的进程新发现的）原样保留，不因内存没读到而消失；
 *   3) 其余字段以内存为准（内存那份是本次运行刚更新过的）。
 */

/** 数字感知排序：`103941a` < `103941b` < `103941aa`。 */
function sortProblemIds(ids) {
  return [...ids].sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }));
}

/**
 * @param {Array<object>} memory 本进程内存里的 contests 列表
 * @param {Array<object>} disk   刚落盘前重新读到的 contests 列表
 * @returns {Array<object>} 合并结果（新数组，不修改入参）
 */
export function mergeContestLists(memory, disk) {
  const mem = Array.isArray(memory) ? memory : [];
  const rest = new Map((Array.isArray(disk) ? disk : []).map((c) => [String(c.id), c]));
  const merged = mem.map((c) => {
    const d = rest.get(String(c.id));
    if (!d) return { ...c };
    rest.delete(String(c.id));
    const problems = sortProblemIds(new Set([...(d.problems ?? []), ...(c.problems ?? [])]));
    return {
      ...d,
      ...c,
      problems: problems.length ? problems : (c.problems ?? d.problems ?? []),
    };
  });
  // 磁盘上存在、内存里没有的场次原样保留
  for (const c of rest.values()) merged.push({ ...c });
  return merged;
}
