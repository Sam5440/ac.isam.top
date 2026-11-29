'use client';

/**
 * 站点数据与缓存分级清理工具：
 *  1. clearUiCaches()     — 一键清除全部缓存 UI（确保加载最新版本，保留设置/IDE 文件/编译器运行时）；
 *  2. clearAllIdeFiles()  — 清除全部 IDE 工作区文件与绑定/标签状态（不影响站点设置与 AI Key）；
 *  3. clearAllSiteData()  — 一键清除本机全部数据（恢复初始状态）。
 *
 * 所有只读检查遵循先 `caches.has()` 再 `caches.open()`，避免意外创建空缓存桶。
 */

import { clearWorkspace, listFiles, listFolders } from '@/lib/ide-workspace';

export const UI_CACHE_BUCKETS = ['ac-shell', 'ac-pages', 'ac-assets', 'ac-imgs'];
export const IDE_FILE_LOCAL_KEYS = ['ysc-ide-samples-v1', 'ysc-tbs-kqmwjz-r9', 'ysc-uia-qznhxe-b3'];
const KNOWN_IDB_NAMES = ['ac-ide', 'ac-problem-zh'];

async function abortSwSync() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    reg?.active?.postMessage({ type: 'ABORT_SYNC' });
    navigator.serviceWorker.controller?.postMessage({ type: 'ABORT_SYNC' });
    await new Promise((r) => setTimeout(r, 150));
  } catch {}
}

function deleteIdb(name) {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(false);
    try {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = () => resolve(true);
      req.onerror = () => resolve(false);
      req.onblocked = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

/** 读取当前可清理范围的概要统计（只读，不创建空缓存桶）。 */
export async function inspectCleanupStats() {
  const stats = {
    ideFiles: 0,
    ideFolders: 0,
    uiCaches: 0,
    allCaches: 0,
    localStorageKeys: 0,
    usageMB: null,
  };
  try {
    const [files, folders] = await Promise.all([listFiles(), listFolders()]);
    stats.ideFiles = files.length;
    stats.ideFolders = folders.length;
  } catch {}
  try {
    if (typeof localStorage !== 'undefined') stats.localStorageKeys = localStorage.length;
  } catch {}
  try {
    if (typeof caches !== 'undefined') {
      const names = await caches.keys();
      stats.allCaches = names.length;
      for (const bucket of UI_CACHE_BUCKETS) {
        if (await caches.has(bucket)) stats.uiCaches += 1;
      }
    }
  } catch {}
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      if (est?.usage != null) stats.usageMB = Math.max(0, Math.round((est.usage / 1048576) * 10) / 10);
    }
  } catch {}
  return stats;
}

/**
 * 1. 一键清除全部缓存 UI（确保更新版本）：
 * 停止后台同步 → 清空页面/应用壳/静态资源/图片缓存 → 注销 Service Worker → 清掉去重标记。
 * 保留：所有 localStorage 设置、AI Key、IDE 工作区文件、以及 ~150MB 编译器运行时缓存。
 */
export async function clearUiCaches() {
  await abortSwSync();
  let deletedCaches = 0;
  if (typeof caches !== 'undefined') {
    for (const name of UI_CACHE_BUCKETS) {
      try {
        if (await caches.has(name)) {
          if (await caches.delete(name)) deletedCaches += 1;
        }
      } catch {}
    }
  }
  let unregisteredSw = 0;
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      for (const reg of regs) {
        try {
          if (await reg.unregister()) unregisteredSw += 1;
        } catch {}
      }
    } catch {}
  }
  try {
    sessionStorage.removeItem('ac-stale-reload');
  } catch {}
  return { deletedCaches, unregisteredSw };
}

/**
 * 2. 清除全部 IDE 内文件：
 * 清空 IndexedDB `ac-ide` 中的 `files` 仓库（保留同库 `view-history` 浏览历史），
 * 同步清掉 IDE 样例绑定、已打开标签、展开文件夹和最近文件记录。
 */
export async function clearAllIdeFiles() {
  await clearWorkspace();
  if (typeof localStorage !== 'undefined') {
    for (const key of IDE_FILE_LOCAL_KEYS) {
      try {
        localStorage.removeItem(key);
      } catch {}
    }
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('ysc-ide-files-cleared'));
  }
  return { ok: true };
}

/**
 * 3. 一键清除全部数据：
 * 清空 localStorage、sessionStorage、全部 IndexedDB、全部 Cache Storage 并注销 SW。
 */
export async function clearAllSiteData() {
  await abortSwSync();
  try {
    if (typeof localStorage !== 'undefined') localStorage.clear();
  } catch {}
  try {
    if (typeof sessionStorage !== 'undefined') sessionStorage.clear();
  } catch {}
  let deletedCaches = 0;
  if (typeof caches !== 'undefined') {
    try {
      const names = await caches.keys();
      for (const name of names) {
        try {
          if (await caches.delete(name)) deletedCaches += 1;
        } catch {}
      }
    } catch {}
  }
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
    } catch {}
  }
  const dbNames = new Set(KNOWN_IDB_NAMES);
  if (typeof indexedDB !== 'undefined' && typeof indexedDB.databases === 'function') {
    try {
      const list = await indexedDB.databases();
      for (const db of list || []) {
        if (db?.name) dbNames.add(db.name);
      }
    } catch {}
  }
  await Promise.all([...dbNames].map((name) => deleteIdb(name)));
  return { deletedCaches, deletedDbs: dbNames.size };
}
