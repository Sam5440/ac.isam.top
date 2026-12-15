import { normalizeOriginVerdict } from './origin-bridge.mjs';

const PREFIX = 'ac-origin-submission-v1:';
const LIMIT = 60;

export function submissionScope(platform, problemId) {
  return `${platform}:${String(problemId).toLowerCase()}`;
}

export function submissionId(value) {
  if (typeof value !== 'string' && !Number.isSafeInteger(value)) return null;
  const text = String(value ?? '').trim();
  return /^[1-9]\d{0,23}$/.test(text) ? text : null;
}

export function submissionUrl(platform, urls, id) {
  const number = submissionId(id);
  if (!number) return urls.statusUrl;
  const contest = encodeURIComponent(urls.contestId);
  switch (platform) {
    case 'nowcoder': return `https://ac.nowcoder.com/acm/contest/view-submission?submissionId=${number}`;
    case 'atcoder': return `https://atcoder.jp/contests/${contest}/submissions/${number}`;
    case 'codeforces': return `https://codeforces.com/contest/${contest}/submission/${number}`;
    case 'cf-gyms': return `https://codeforces.com/gym/${contest}/submission/${number}`;
    case 'luogu': return `https://www.luogu.com.cn/record/${number}`;
    default: return urls.statusUrl;
  }
}

const metric = (value) => Number.isFinite(value) && value >= 0 ? value : null;

function cleanRecord(value) {
  const number = submissionId(value.submissionId);
  const state = ['sending', 'unknown', 'rejected', 'pending', 'paused', 'final'].includes(value.state) ? value.state : 'unknown';
  return {
    key: value.key,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    language: String(value.language || '自动').slice(0, 80),
    size: metric(value.size),
    submissionId: number,
    state: !number && ['final', 'pending', 'paused'].includes(state) ? 'unknown' : state,
    status: String(value.status || '').slice(0, 100),
    attempts: Math.floor(metric(value.attempts) || 0),
    timeMs: metric(value.timeMs),
    memoryKb: metric(value.memoryKb),
    retrying: value.retrying === true,
    needUser: ['login', 'captcha'].includes(value.needUser) ? value.needUser : null,
  };
}

export function withVerdict(row, data) {
  const number = submissionId(data?.submissionId ?? row.submissionId);
  if (!number || (row.submissionId && row.submissionId !== number)) return null;
  const status = String(data.status || '').trim();
  const final = data.final === true && normalizeOriginVerdict(status) !== 'pending';
  return {
    ...row, submissionId: number, state: final ? 'final' : 'pending',
    status: status || '等待评测', timeMs: data.timeMs ?? row.timeMs,
    memoryKb: data.memoryKb ?? row.memoryKb, retrying: false, needUser: null,
  };
}

export function createSubmissionTracker({ storage, clock = Date.now, schedule = setTimeout, cancel = clearTimeout, onJudge, onStorageError } = {}) {
  const records = new Map();
  const jobs = new Map();
  const observers = new Map();
  const active = new Set();
  const browserStore = () => storage ?? window.localStorage;
  const notify = (scope) => {
    for (const callback of observers.get(scope) || []) callback(list(scope));
  };

  function list(scope) {
    if (!records.has(scope)) {
      const rows = new Map();
      const prefix = `${PREFIX}${scope}:`;
      try {
        const store = browserStore();
        for (let index = 0; index < store.length; index++) {
          const key = store.key(index);
          if (!key?.startsWith(prefix)) continue;
          try {
            const raw = JSON.parse(store.getItem(key));
            if (raw?.key !== key || !Number.isFinite(raw.createdAt) || !Number.isFinite(raw.updatedAt)) continue;
            const row = cleanRecord(raw);
            if (row.state === 'sending') Object.assign(row, { state: 'unknown', status: '结果待核实' });
            rows.set(key, row);
          } catch {}
        }
      } catch { onStorageError?.(); }
      records.set(scope, rows);
    }
    return [...records.get(scope).values()].reverse().sort((first, second) => second.createdAt - first.createdAt);
  }

  function save(scope, value) {
    const rows = records.get(scope);
    const previous = rows.get(value.key);
    if (previous?.state === 'final') return previous;
    const row = cleanRecord({ ...value, updatedAt: clock() });
    rows.set(row.key, row);
    try { browserStore().setItem(row.key, JSON.stringify(row)); } catch { onStorageError?.(); }
    notify(scope);
    return row;
  }

  function start(scope, { language, size }) {
    list(scope);
    const uuid = crypto.randomUUID?.() || crypto.getRandomValues(new Uint32Array(4)).join('-');
    const key = `${PREFIX}${scope}:${uuid}`;
    active.add(key);
    return save(scope, { key, language, size, createdAt: clock(), state: 'sending', status: '正在提交' });
  }

  function stop(key) {
    const job = jobs.get(key);
    if (job) cancel(job.timer);
    jobs.delete(key);
  }

  function publish(scope, row) {
    const previous = records.get(scope).get(row.key);
    if (previous?.state === 'final') return previous;
    const saved = save(scope, row);
    if (saved.state === 'final') {
      stop(row.key);
      if (list(scope).find((item) => item.state === 'final')?.key === row.key) {
        onJudge?.(scope, normalizeOriginVerdict(saved.status));
      }
    }
    return saved;
  }

  function track(scope, row, poll, manual = false) {
    row = records.get(scope)?.get(row.key);
    if (!row?.submissionId || !poll || !['pending', 'paused'].includes(row.state)) return;
    const previous = jobs.get(row.key);
    if (previous && (!manual || previous.running)) return;
    if (!manual && row.state !== 'pending') return;
    stop(row.key);
    const job = { running: false, timer: null };
    jobs.set(row.key, job);
    let attempts = manual ? 0 : row.attempts;
    const tick = async () => {
      if (jobs.get(row.key) !== job) return;
      job.running = true;
      let response;
      try { response = await poll(row.submissionId); } catch {}
      if (jobs.get(row.key) !== job) return;
      job.running = false;
      attempts++;
      const latest = records.get(scope).get(row.key);
      if (!latest || latest.state === 'final') return stop(row.key);
      const verdict = response?.ok && submissionId(response.data?.submissionId) === row.submissionId ? withVerdict(latest, response.data) : null;
      const next = verdict || { ...latest, retrying: true, needUser: response?.needUser };
      if (next.state !== 'final') next.state = attempts >= LIMIT || response?.needUser ? 'paused' : 'pending';
      publish(scope, { ...next, attempts });
      if (next.state !== 'pending') return stop(row.key);
      job.timer = schedule(tick, attempts < 6 ? 2000 : attempts < 15 ? 3500 : 6000);
    };
    if (manual) save(scope, { ...row, state: 'pending', retrying: false, attempts: 0, needUser: null });
    job.timer = schedule(tick, manual ? 0 : 1800);
  }

  function finish(scope, initial, response, poll) {
    if (!active.delete(initial.key)) return records.get(scope)?.get(initial.key);
    const data = response?.ok && response.data;
    const verdict = data ? withVerdict(initial, data) : null;
    if (!verdict || list(scope).some((item) => item.key !== initial.key && item.submissionId === verdict.submissionId)) {
      const unknown = response?.ok || response?.unconfirmed;
      const status = unknown ? '结果待核实' : response?.needUser === 'login' ? '需登录' : response?.needUser === 'captcha' ? '需验证' : '提交失败';
      return save(scope, { ...initial, state: unknown ? 'unknown' : 'rejected', status });
    }
    const saved = publish(scope, verdict);
    track(scope, saved, poll);
    return saved;
  }

  function resume(scope, poll) {
    for (const row of list(scope)) {
      if (row.state === 'pending') track(scope, row, poll);
    }
  }

  function subscribe(scope, callback) {
    if (!observers.has(scope)) observers.set(scope, new Set());
    observers.get(scope).add(callback);
    callback(list(scope));
    return () => observers.get(scope)?.delete(callback);
  }

  function refreshFromStorage(key, value) {
    if (key === null) {
      for (const scope of records.keys()) {
        for (const row of list(scope)) stop(row.key);
        records.get(scope).clear();
        notify(scope);
      }
      return;
    }
    if (!key?.startsWith(PREFIX)) return;
    const scope = key.slice(PREFIX.length, key.lastIndexOf(':'));
    if (!records.has(scope)) return;
    const rows = records.get(scope);
    if (value === null) {
      stop(key);
      rows.delete(key);
      notify(scope);
      return;
    }
    try {
      const raw = JSON.parse(value);
      if (raw?.key !== key || !Number.isFinite(raw.createdAt) || !Number.isFinite(raw.updatedAt)) return;
      const row = cleanRecord(raw);
      const previous = rows.get(key);
      if (previous?.state === 'final' || (previous?.submissionId && previous.submissionId !== row.submissionId)) return;
      if (row.state !== 'final' && previous?.updatedAt > row.updatedAt) return;
      if (row.state === 'final' || row.state === 'paused') stop(key);
      rows.set(key, row);
      notify(scope);
    } catch {}
  }

  return { start, finish, track, resume, list, subscribe, refreshFromStorage };
}
