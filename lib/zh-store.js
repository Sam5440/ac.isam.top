'use client';

/**
 * 客户端翻译存储（参考 ys_problem_web/lib/zh-store.js 移植）：
 * 访客浏览器为「存档与本机缓存都没覆盖的（段落, 渠道）对」实时请求译文，
 * 结果写入 IndexedDB 并广播订阅者，UI 原地升级。
 *
 * 分发为逐题轮转：第 1 段 → 渠道 1，第 2 段 → 渠道 2 …… 跑完一轮再来一轮，
 * 直到每个渠道覆盖每段。每渠道单并发、全局 3s 间隔。连续失败的渠道本轮
 * 视为下线，其余渠道按优先级兜底。
 */

import { useEffect, useReducer } from 'react';

import { mtTranslate } from '@/lib/client-mt';
import {
  resetTranslationRecordForSource,
  sourceFingerprint,
  translationTaskId,
  translationsForSource,
} from './translation-cache.mjs';

export const CHANNELS = ['deepl', 'youdao', 'caiyun', 'iflyrec'];
const GAP_MS = 3000;
const MAX_CONSECUTIVE_FAILS = 6;

/* ---------------- per-key records + subscriptions ---------------- */

const records = new Map(); // key -> { zh: {channel: text}, status: {channel: 'queued'|'loading'|'failed'} }
const listeners = new Map(); // key -> Set<fn>
// 长会话线性增长不回收（审查 P3-19）:超上限时淘汰无订阅者的最旧记录
const REC_CAP = 1200;
let cacheEpoch = 0;

const recOf = (key) => {
  let r = records.get(key);
  if (!r) {
    if (records.size >= REC_CAP) {
      for (const [k] of records) {
        if (!listeners.get(k)?.size) {
          records.delete(k);
          if (records.size < REC_CAP) break;
        }
      }
    }
    r = { zh: {}, status: {} };
    records.set(key, r);
  }
  return r;
};

const notify = (key) => listeners.get(key)?.forEach((fn) => fn());

export function subscribeZh(key, fn) {
  let set = listeners.get(key);
  if (!set) {
    set = new Set();
    listeners.set(key, set);
  }
  set.add(fn);
  return () => { set.delete(fn); if (!set.size) listeners.delete(key); };
}

/** Live translation record for one paragraph; re-renders on every change. */
export function useZhSegment(key) {
  const [, force] = useReducer((x) => x + 1, 0);
  useEffect(() => subscribeZh(key, force), [key]);
  return recOf(key);
}

/* ---------------- IndexedDB persistence (memory-only fallback) ---------------- */

const DB_NAME = 'ac-problem-zh';
const STORE = 'segments';
let dbPromise;

function idb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  dbPromise ||= new Promise((resolve) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
  return dbPromise;
}

function idbLoadStatement(code, sourceByKey) {
  return idb().then(
    (db) =>
      new Promise((resolve) => {
        if (!db) return resolve({});
        const out = {};
        const range = IDBKeyRange.bound(`${code}|`, `${code}|\uffff`);
        const cur = db.transaction(STORE, 'readonly').objectStore(STORE).openCursor(range);
        cur.onsuccess = () => {
          const c = cur.result;
          if (!c) return resolve(out);
          const source = sourceByKey.get(c.key);
          if (source !== undefined) out[c.key] = translationsForSource(c.value, source, CHANNELS);
          c.continue();
        };
        cur.onerror = () => resolve(out);
      }),
  );
}

function idbSave(key, channel, text, fingerprint, epoch) {
  idb().then((db) => {
    if (!db) return;
    const store = db.transaction(STORE, 'readwrite').objectStore(STORE);
    const get = store.get(key);
    get.onsuccess = () => {
      if (epoch !== cacheEpoch) return;
      const v = get.result?.source === fingerprint ? get.result : { source: fingerprint, translations: {} };
      v.translations[channel] = text;
      store.put(v, key);
    };
  });
}

/** Wipe every locally cached translation (settings dialog button).
 *  同步重置各渠道调度状态（P1-7）：旧实现清了 records 但 dead 队列仍在,
 *  「清除缓存」后死渠道依旧死。 */
export async function clearZhCache() {
  cacheEpoch += 1;
  records.clear();
  for (const st of Object.values(chan)) {
    st.q.length = 0;
    st.inFlightKeys.clear();
    st.fails = 0;
    st.dead = false;
    st.deadAt = 0;
  }
  const db = await idb();
  if (!db) return;
  await new Promise((resolve) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).clear();
    tx.oncomplete = resolve;
    tx.onerror = resolve;
    tx.onabort = resolve;
  });
}

/* ---------------- per-channel schedulers ---------------- */

const chan = Object.fromEntries(
  CHANNELS.map((c) => [
    c,
    { q: [], inFlightKeys: new Set(), active: false, lastStart: 0, fails: 0, dead: false, deadAt: 0 },
  ]),
);

// dead 渠道冷却期（审查 2026-11-09 P1-7）：到时自动复活并清零失败计数,
// 整会话不可恢复的旧行为只留「整页刷新」一条路
const DEAD_COOLDOWN_MS = 5 * 60 * 1000;

/** dead 冷却期满则复活。enqueue/pump 入口都探一次。 */
function reviveIfCooling(st) {
  if (st.dead && st.deadAt && Date.now() - st.deadAt > DEAD_COOLDOWN_MS) {
    st.dead = false;
    st.fails = 0;
    st.deadAt = 0;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Ensure every channel ends up with every segment: pairs covered by the CI
 * archive or the local cache are skipped, the rest are queued round-robin
 * and drained with per-channel 3s pacing. Safe to call again at any time.
 *
 * segments: [{ key, text, archived }] — archived=true means the CI pipeline
 * already provides this segment's translation (channel 'ai').
 */
export function hydrateSegments(code, segments) {
  if (!code || !segments?.length) return;
  const epoch = cacheEpoch;
  const segs = segments.map((segment, pos) => {
    const fingerprint = sourceFingerprint(segment.text);
    const record = recOf(segment.key);
    if (resetTranslationRecordForSource(record, fingerprint)) notify(segment.key);
    return { ...segment, pos, fingerprint };
  });
  const sourceByKey = new Map(segs.map(({ key, fingerprint }) => [key, fingerprint]));
  idbLoadStatement(code, sourceByKey).then((saved) => {
    if (epoch !== cacheEpoch) return;
    for (const [key, v] of Object.entries(saved)) {
      const rec = recOf(key);
      if (rec.source !== sourceByKey.get(key)) continue;
      for (const [ch, text] of Object.entries(v)) {
        if (CHANNELS.includes(ch) && typeof text === 'string' && text && !rec.zh[ch]) {
          rec.zh[ch] = text;
          notify(key);
        }
      }
    }
    enqueue(segs);
  });
}

function enqueue(segs) {
  const touched = new Set();
  for (const channel of CHANNELS) {
    const st = chan[channel];
    reviveIfCooling(st);
    if (st.dead) {
      // dead 渠道直接把段落落为 failed（P1-7）：旧实现静默 continue,新段落
      // status 保持 undefined,而 UI 的等待判定是 !== 'failed' → 永久「翻译中…」
      for (const { key, channels, archived, fingerprint } of segs) {
        if (recOf(key).source !== fingerprint) continue;
        if ((channels ? channels.includes(channel) : !archived) && !recOf(key).zh[channel]) {
          recOf(key).status[channel] = 'failed';
          touched.add(key);
        }
      }
      continue;
    }
    const pending = segs.filter(({ key, archived, channels, fingerprint }) => {
      if (recOf(key).source !== fingerprint) return false;
      if (channels ? !channels.includes(channel) : archived) return false;
      if (recOf(key).zh[channel]) return false;
      if (st.inFlightKeys.has(translationTaskId(key, fingerprint, cacheEpoch))) return false;
      return true;
    });
    if (!pending.length) continue;
    const chIdx = CHANNELS.indexOf(channel);
    const n = CHANNELS.length;
    const pass = (pos) => (((pos - chIdx) % n) + n) % n;
    pending.sort((a, b) => pass(a.pos) - pass(b.pos) || a.pos - b.pos);
    for (const t of pending) {
      st.q.push(t);
      st.inFlightKeys.add(translationTaskId(t.key, t.fingerprint, cacheEpoch));
      recOf(t.key).status[channel] = 'queued';
      touched.add(t.key);
    }
    pump(channel);
  }
  for (const key of touched) notify(key);
}

async function pump(channel) {
  const st = chan[channel];
  if (st.active) return;
  st.active = true;
  try {
    while (st.q.length) {
      const task = st.q.shift();
      const epoch = cacheEpoch;
      const taskId = translationTaskId(task.key, task.fingerprint, epoch);
      const rec = recOf(task.key);
      if (rec.source !== task.fingerprint) {
        st.inFlightKeys.delete(taskId);
        continue;
      }
      if (rec.zh[channel]) {
        st.inFlightKeys.delete(taskId);
        continue;
      }
      const wait = st.lastStart + GAP_MS - Date.now();
      if (wait > 0) await sleep(wait);
      if (epoch !== cacheEpoch) {
        st.inFlightKeys.delete(taskId);
        continue;
      }
      st.lastStart = Date.now();
      rec.status[channel] = 'loading';
      notify(task.key);
      try {
        const text = await mtTranslate(channel, task.text);
        if (epoch !== cacheEpoch || rec.source !== task.fingerprint) {
          st.inFlightKeys.delete(taskId);
          continue;
        }
        rec.zh[channel] = text;
        rec.status[channel] = 'done';
        st.fails = 0;
        idbSave(task.key, channel, text, task.fingerprint, epoch);
        notify(task.key);
      } catch {
        if (epoch !== cacheEpoch || rec.source !== task.fingerprint) {
          st.inFlightKeys.delete(taskId);
          continue;
        }
        if (!task.retried) {
          task.retried = true;
          rec.status[channel] = 'queued';
          st.q.unshift(task);
          notify(task.key);
          continue;
        }
        rec.status[channel] = 'failed';
        st.fails += 1;
        if (st.fails >= MAX_CONSECUTIVE_FAILS) {
          st.dead = true;
          st.deadAt = Date.now();
          for (const t of st.q) {
            recOf(t.key).status[channel] = 'failed';
            st.inFlightKeys.delete(translationTaskId(t.key, t.fingerprint, epoch));
            notify(t.key);
          }
          st.q.length = 0;
        }
      }
      st.inFlightKeys.delete(taskId);
      notify(task.key);
    }
  } finally {
    st.active = false;
  }
}
