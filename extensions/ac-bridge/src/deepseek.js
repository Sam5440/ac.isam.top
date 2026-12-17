/**
 * DeepSeek 网页对话的扩展代理原语（独立于 OJ 平台白名单）。
 *
 * 职责仅限两件事（协议、PoW、SSE 解析、会话逻辑全部在网页端完成）：
 *   1. 读取/缓存 chat.deepseek.com 的登录态（浏览器里 DeepSeek 的 userToken
 *      存于 localStorage，扩展优先从已打开官网标签页 / Cookie 获取；
 *      若均未命中，可在需要时后台静默打开并立即关闭一次官网非活动标签页读取，
 *      然后缓存于本地 chrome.storage.local）；
 *   2. 代理转发白名单内的 /api/v0/ 请求，附带 Authorization、浏览器风格请求头
 *      与官网 Cookie（credentials: 'include'），并把 SSE 流按节流快照推回网页。
 *
 * 绝不代理任意 URL，也不把 DeepSeek 加入 OJ 请求白名单 / Cookie 兼容 / 响应头规则。
 */

import {
  DEEPSEEK_ALLOWED_HEADERS,
  DEEPSEEK_ALLOWED_METHODS,
  DEEPSEEK_BG_PROBE_URL,
  DEEPSEEK_CLIENT_VERSION,
  DEEPSEEK_ORIGIN,
  isAllowedDeepSeekPath,
  loadExtSettings,
} from './config.js';

const AUTH_KEY = 'acDeepSeekAuth';
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_COOKIE_BYTES = 8192;
const STREAM_FLUSH_MS = 80;
const COOKIE_RULE_ID = 9001;
const BG_TAB_TIMEOUT_MS = 10000;
const BG_TAB_MAX_ATTEMPTS = 3;
const BG_TAB_POLL_MS = 250;
const BG_TAB_COMPLETE_GRACE_MS = 600;
const BG_TAB_SPA_GRACE_MS = 1200;
const BG_TAB_RETRY_DELAY_MS = 150;
const BG_EMPTY_COOLDOWN_MS = 15000;
const DEEPSEEK_AUTH_COOKIE_RE = /^(?:user[_-]?token|ds[_-]?user[_-]?token|deepseek[_-]?token)$/i;
let lastCookieRuleValue = null;
let pendingBgAuthPromise = null;
let lastBgEmptyAt = 0;
let lastAuthSavedAt = 0;
const authWriteListeners = new Set();

/** 从 userToken 原始存储值（JSON 包装或裸字符串）提取 token。 */
export function parseDeepSeekToken(raw) {
  if (raw == null) return '';
  if (typeof raw === 'object') {
    if (typeof raw.value === 'string') return raw.value.trim();
    if (typeof raw.token === 'string') return raw.token.trim();
    return '';
  }
  let text = String(raw).trim();
  if (!text) return '';
  try {
    text = decodeURIComponent(text);
  } catch {}
  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text);
      const value = typeof parsed === 'string' ? parsed : parsed?.value ?? parsed?.token;
      if (typeof value === 'string') return value.trim();
    } catch {}
  }
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    text = text.slice(1, -1).trim();
  }
  return text;
}

export function parseDeepSeekDeviceId(raw) {
  const id = String(raw ?? '').trim();
  return /^[a-zA-Z0-9-]{1,128}$/.test(id) ? id : '';
}

function normalizeAuth(token, deviceId) {
  const cleanToken = parseDeepSeekToken(token);
  if (!cleanToken || cleanToken.length > 4096) return null;
  return { token: cleanToken, deviceId: parseDeepSeekDeviceId(deviceId) };
}

export async function readStoredDeepSeekAuth() {
  try {
    const stored = await chrome.storage.local.get(AUTH_KEY);
    const raw = stored?.[AUTH_KEY];
    if (!raw || typeof raw !== 'object') return null;
    return normalizeAuth(raw.token, raw.deviceId);
  } catch {
    return null;
  }
}

export async function writeStoredDeepSeekAuth(auth) {
  const clean = normalizeAuth(auth?.token, auth?.deviceId);
  if (!clean) return false;
  lastBgEmptyAt = 0;
  const notify = () => {
    for (const listener of [...authWriteListeners]) {
      try {
        listener({ ...clean });
      } catch {}
    }
  };
  try {
    const previous = await readStoredDeepSeekAuth();
    if (previous && previous.token === clean.token && previous.deviceId === clean.deviceId) {
      lastAuthSavedAt = Date.now();
      notify();
      return true;
    }
    await chrome.storage.local.set({ [AUTH_KEY]: { token: clean.token, deviceId: clean.deviceId, savedAt: Date.now() } });
    lastAuthSavedAt = Date.now();
    notify();
    return true;
  } catch {
    return false;
  }
}

export function resetDeepSeekAuthProbeState() {
  lastBgEmptyAt = 0;
  lastAuthSavedAt = 0;
  lastCookieRuleValue = null;
  pendingBgAuthPromise = null;
  authWriteListeners.clear();
}

export async function clearStoredDeepSeekAuth() {
  try {
    await chrome.storage.local.remove(AUTH_KEY);
  } catch {}
}

/** 仅返回脱敏后的 DeepSeek 登录态摘要，绝不向扩展界面暴露原始 token。 */
export async function getDeepSeekAuthSummary() {
  try {
    const stored = await chrome.storage.local.get(AUTH_KEY);
    const raw = stored?.[AUTH_KEY];
    if (!raw || typeof raw !== 'object') {
      return { loggedIn: false, hasDeviceId: false, savedAt: null };
    }
    const clean = normalizeAuth(raw.token, raw.deviceId);
    if (!clean) {
      return { loggedIn: false, hasDeviceId: false, savedAt: null };
    }
    return {
      loggedIn: true,
      hasDeviceId: Boolean(clean.deviceId),
      savedAt: typeof raw.savedAt === 'number' && Number.isFinite(raw.savedAt) ? raw.savedAt : null,
    };
  } catch {
    return { loggedIn: false, hasDeviceId: false, savedAt: null };
  }
}

export async function clearDeepSeekCookieRule() {
  await syncDeepSeekCookieRule('');
}

export async function clearDeepSeekAuthState() {
  await clearStoredDeepSeekAuth();
  await syncDeepSeekCookieRule('');
}

/** 在 chat.deepseek.com 页面里执行的读取函数（必须自包含）。 */
function readAuthInPage() {
  try {
    const origin = location.origin || '';
    const raw = localStorage.getItem('userToken');
    let token = '';
    if (raw) {
      token = raw;
      try {
        const parsed = JSON.parse(raw);
        token = typeof parsed === 'string' ? parsed : parsed && parsed.value ? String(parsed.value) : '';
      } catch {}
    }
    const deviceId = localStorage.getItem('deepseek-device-id:chat') || '';
    return { origin, token: String(token || ''), deviceId: String(deviceId || '') };
  } catch {
    return null;
  }
}

async function probeAuthFromTabId(tabId, { excludeToken = '' } = {}) {
  if (tabId == null) return { auth: null, reachedOrigin: false };
  let found = null;
  if (chrome.tabs?.sendMessage) {
    try {
      found = await chrome.tabs.sendMessage(tabId, { channel: 'ac-deepseek-auth-get' });
    } catch {}
  }
  if ((!found?.token || !found?.origin) && chrome.scripting?.executeScript) {
    try {
      const results = await chrome.scripting.executeScript({ target: { tabId }, func: readAuthInPage });
      const executed = results?.[0]?.result || null;
      if (executed) {
        found = {
          origin: executed.origin || found?.origin || '',
          token: found?.token || executed.token || '',
          deviceId: found?.deviceId || executed.deviceId || '',
        };
      }
    } catch {}
  }
  const parsed = normalizeAuth(found?.token, found?.deviceId);
  const reachedOrigin = Boolean(parsed) || found?.origin === DEEPSEEK_ORIGIN;
  const auth = parsed && excludeToken && parsed.token === excludeToken ? null : parsed;
  return { auth, reachedOrigin };
}

async function readAuthFromOpenTabs({ excludeToken = '' } = {}) {
  if (!chrome.tabs?.query) return null;
  let tabs = [];
  try {
    tabs = await chrome.tabs.query({ url: `${DEEPSEEK_ORIGIN}/*` });
  } catch {
    return null;
  }
  for (const tab of tabs.slice(0, 8)) {
    if (!tab?.id || tab.discarded) continue;
    const { auth } = await probeAuthFromTabId(tab.id, { excludeToken });
    if (auth) return auth;
  }
  return null;
}

async function pickNormalWindowId() {
  if (!chrome.windows?.getAll) return undefined;
  try {
    const windows = await chrome.windows.getAll({ windowTypes: ['normal'] });
    const list = Array.isArray(windows) ? windows : [];
    const focused = list.find((win) => win?.focused && win.id != null);
    if (focused) return focused.id;
    const first = list.find((win) => win?.id != null);
    return first?.id;
  } catch {
    return undefined;
  }
}

async function probeSingleUrl(
  targetUrl,
  probeController,
  { timeoutMs = BG_TAB_TIMEOUT_MS, graceMs = BG_TAB_COMPLETE_GRACE_MS, excludeToken = '' } = {},
) {
  let tab = null;
  let tabRemoved = false;
  let reachedOrigin = false;
  let committedOtherUrl = false;
  let networkError = false;
  let timedOut = false;

  const budgetMs = Math.max(50, Math.min(BG_TAB_TIMEOUT_MS * 2, Number(timeoutMs) || BG_TAB_TIMEOUT_MS));
  const completeGraceMs = Math.max(20, Number(graceMs) || BG_TAB_COMPLETE_GRACE_MS);

  try {
    const windowId = await pickNormalWindowId();
    const createOpts = { url: targetUrl, active: false };
    if (windowId != null) createOpts.windowId = windowId;
    tab = await chrome.tabs.create(createOpts);
  } catch {
    return { auth: null, reachedOrigin: false, networkError: false, timedOut: false };
  }
  const tabId = tab?.id;
  if (tabId == null) return { auth: null, reachedOrigin: false, networkError: false, timedOut: false };

  let authResult = null;
  try {
    if (probeController.signal.aborted) {
      return { auth: null, reachedOrigin: false, networkError: false, timedOut: false };
    }
    authResult = await new Promise((resolve) => {
      let settled = false;
      const initialUrl = String(tab.url || '');
      if (initialUrl.startsWith(DEEPSEEK_ORIGIN)) reachedOrigin = true;
      // 没有 "tabs" 权限时，tabs.create 初期会收到 about:blank 的 status='complete'（url 为空），
      // 必须确认实际已离开 about:blank 并进入目标/真实页面后才允许启动宽限关闭计时，避免提前误杀标签页。
      let sawComplete = tab.status === 'complete' && reachedOrigin;
      let currentRead = null;
      let completeGraceTimer = null;
      let pollTimer = null;
      let timeoutTimer = null;

      const onAuthWritten = (written) => {
        if (!settled && written?.token && (!excludeToken || written.token !== excludeToken)) {
          finish(written);
        }
      };

      const cleanup = () => {
        if (completeGraceTimer) clearTimeout(completeGraceTimer);
        if (pollTimer) clearInterval(pollTimer);
        if (timeoutTimer) clearTimeout(timeoutTimer);
        completeGraceTimer = null;
        pollTimer = null;
        timeoutTimer = null;
        authWriteListeners.delete(onAuthWritten);
        chrome.tabs?.onUpdated?.removeListener?.(onUpdated);
        chrome.tabs?.onRemoved?.removeListener?.(onRemoved);
        probeController.signal.removeEventListener('abort', onAbort);
      };

      const finish = (auth) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(auth || null);
      };

      const tryRead = () => {
        if (settled || tabRemoved || probeController.signal.aborted) return Promise.resolve(null);
        if (currentRead) return currentRead;
        currentRead = (async () => {
          try {
            const { auth, reachedOrigin: originHit } = await probeAuthFromTabId(tabId, { excludeToken });
            if (originHit) {
              reachedOrigin = true;
              committedOtherUrl = false;
            }
            if (auth) {
              lastBgEmptyAt = 0;
              finish(auth);
              return auth;
            }
            return null;
          } finally {
            currentRead = null;
            if (
              !settled &&
              sawComplete &&
              (reachedOrigin || committedOtherUrl) &&
              !completeGraceTimer &&
              !tabRemoved &&
              !probeController.signal.aborted
            ) {
              completeGraceTimer = setTimeout(() => {
                void (async () => {
                  await tryRead();
                  if (!settled) finish(null);
                })();
              }, completeGraceMs);
            }
          }
        })();
        return currentRead;
      };

      const onUpdated = (updatedTabId, changeInfo, updatedTab) => {
        if (updatedTabId !== tabId || settled) return;
        const tabUrl = String(changeInfo?.url || updatedTab?.url || '');
        if (tabUrl.startsWith('chrome-error://')) {
          networkError = true;
          finish(null);
          return;
        }
        if (tabUrl.startsWith(DEEPSEEK_ORIGIN)) {
          reachedOrigin = true;
          committedOtherUrl = false;
        } else if (tabUrl && tabUrl !== 'about:blank') {
          committedOtherUrl = true;
        }
        if (changeInfo?.status === 'loading') {
          sawComplete = false;
          if (completeGraceTimer) {
            clearTimeout(completeGraceTimer);
            completeGraceTimer = null;
          }
          if (!reachedOrigin && !committedOtherUrl) return;
        }
        if (changeInfo?.status === 'complete') sawComplete = true;
        void tryRead();
      };

      const onRemoved = (removedTabId) => {
        if (removedTabId !== tabId || settled) return;
        tabRemoved = true;
        finish(null);
      };

      const onAbort = () => finish(null);

      authWriteListeners.add(onAuthWritten);
      chrome.tabs?.onUpdated?.addListener?.(onUpdated);
      chrome.tabs?.onRemoved?.addListener?.(onRemoved);
      probeController.signal.addEventListener('abort', onAbort, { once: true });
      pollTimer = setInterval(() => {
        void tryRead();
      }, BG_TAB_POLL_MS);
      timeoutTimer = setTimeout(() => {
        timedOut = true;
        finish(null);
      }, budgetMs);
      void tryRead();
    });
    return { auth: authResult, reachedOrigin, networkError, timedOut };
  } finally {
    if (!tabRemoved) {
      await chrome.tabs.remove(tabId).catch(() => {});
    }
  }
}

function abortableSleep(ms, signal) {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });
}

function clampAttempts(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return BG_TAB_MAX_ATTEMPTS;
  return Math.max(1, Math.min(3, Math.trunc(n)));
}

function clampTimeoutBudget(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return BG_TAB_TIMEOUT_MS;
  return Math.max(200, Math.min(15000, Math.trunc(n)));
}

/**
 * 在后台静默创建非活动标签页加载同源资源（首次 /robots.txt，后续及刷新降级官网首页），
 * 最多尝试 3 次且严格受总超时（默认 10s）控制；读取 localStorage 登录态后立即关闭。
 * 并发调用共用同一探测任务；失败后在冷却时间内不再重复开闭标签页（手动或面板同步可跳过冷却）。
 */
async function readAuthFromBackgroundTab({
  signal,
  ignoreCooldown = false,
  maxAttempts = BG_TAB_MAX_ATTEMPTS,
  timeoutMs = BG_TAB_TIMEOUT_MS,
  excludeToken = '',
} = {}) {
  if (!chrome.tabs?.create || !chrome.tabs?.remove || signal?.aborted) {
    return { auth: null, attempts: 0, timedOut: false };
  }
  if (!ignoreCooldown && lastBgEmptyAt && Date.now() - lastBgEmptyAt < BG_EMPTY_COOLDOWN_MS) {
    return { auth: null, attempts: 0, timedOut: false };
  }

  const attemptsLimit = clampAttempts(maxAttempts);
  const totalBudgetMs = clampTimeoutBudget(timeoutMs);
  const overallDeadline = Date.now() + totalBudgetMs;

  const startSharedProbe = (limit, budgetMs, excluded) => {
    const probeController = new AbortController();
    let waiters = 0;
    const runProbe = async () => {
      const probeStartedAt = Date.now();
      const deadline = probeStartedAt + budgetMs;
      let result = { auth: null, attempts: 0, timedOut: false };
      try {
        for (let attempt = 1; attempt <= limit; attempt += 1) {
          const remaining = deadline - Date.now();
          if (remaining <= 0) {
            result = { ...result, timedOut: true };
            break;
          }
          if (probeController.signal.aborted) break;

          const useLightweight = attempt === 1 && !excluded;
          const targetUrl = useLightweight ? DEEPSEEK_BG_PROBE_URL : `${DEEPSEEK_ORIGIN}/`;
          const baseGrace = useLightweight ? BG_TAB_COMPLETE_GRACE_MS : BG_TAB_SPA_GRACE_MS;
          const attemptBudget = Math.min(remaining, Math.ceil(remaining / (limit - attempt + 1)));
          const graceMs = Math.min(baseGrace, Math.max(50, Math.floor(attemptBudget / 2)));

          result.attempts = attempt;
          const outcome = await probeSingleUrl(targetUrl, probeController, {
            timeoutMs: attemptBudget,
            graceMs,
            excludeToken: excluded,
          });
          if (outcome.auth) {
            result = { auth: outcome.auth, attempts: attempt, timedOut: false };
            return result;
          }
          if (probeController.signal.aborted) break;
          if (Date.now() >= deadline) {
            result.timedOut = true;
            break;
          }
          if (outcome.timedOut && remaining - attemptBudget <= 0) {
            result.timedOut = true;
            break;
          }
          if (attempt < limit) {
            const delay = Math.min(BG_TAB_RETRY_DELAY_MS, Math.max(0, deadline - Date.now()));
            if (delay > 0) await abortableSleep(delay, probeController.signal);
            if (Date.now() >= deadline) {
              result.timedOut = true;
              break;
            }
          }
        }
        return result;
      } finally {
        if (!result.auth && !probeController.signal.aborted && lastAuthSavedAt < probeStartedAt) {
          lastBgEmptyAt = Date.now();
        }
      }
    };

    const promise = runProbe().finally(() => {
      if (pendingBgAuthPromise?.promise === promise) pendingBgAuthPromise = null;
    });
    const entry = {
      promise,
      maxAttempts: limit,
      excludeToken: excluded,
      addWaiter() {
        waiters += 1;
      },
      releaseWaiter() {
        waiters -= 1;
        if (waiters <= 0) probeController.abort();
      },
    };
    pendingBgAuthPromise = entry;
    return entry;
  };

  const runWithEntry = async (entry) => {
    entry.addWaiter();
    let aborted = false;
    let onCallerAbort = null;
    const abortRace = signal
      ? new Promise((resolve) => {
          if (signal.aborted) {
            aborted = true;
            resolve({ auth: null, attempts: 0, timedOut: false });
            return;
          }
          onCallerAbort = () => {
            aborted = true;
            resolve({ auth: null, attempts: 0, timedOut: false });
          };
          signal.addEventListener('abort', onCallerAbort, { once: true });
        })
      : null;

    try {
      if (!abortRace) return await entry.promise;
      const outcome = await Promise.race([entry.promise, abortRace]);
      return aborted ? { auth: null, attempts: 0, timedOut: false } : outcome;
    } finally {
      if (onCallerAbort) signal?.removeEventListener?.('abort', onCallerAbort);
      if (aborted) entry.releaseWaiter();
    }
  };

  if (pendingBgAuthPromise) {
    const existing = pendingBgAuthPromise;
    const first = await runWithEntry(existing);
    if (first?.auth || signal?.aborted) return first;
    const canUpgrade = existing.maxAttempts < attemptsLimit || (existing.excludeToken || '') !== excludeToken;
    const remainingBudget = overallDeadline - Date.now();
    if (!canUpgrade || remainingBudget < 200) return first;
    const extraAttempts = existing.excludeToken === excludeToken ? Math.max(1, attemptsLimit - existing.maxAttempts) : attemptsLimit;
    const upgraded = startSharedProbe(extraAttempts, remainingBudget, excludeToken);
    const second = await runWithEntry(upgraded);
    return {
      auth: second.auth || null,
      attempts: (first.attempts || 0) + (second.attempts || 0),
      timedOut: Boolean(second.timedOut),
    };
  }

  const shared = startSharedProbe(attemptsLimit, totalBudgetMs, excludeToken);
  return runWithEntry(shared);
}

async function readAuthFromCookies({ excludeToken = '' } = {}) {
  if (!chrome.cookies?.getAll) return null;
  let cookies = [];
  try {
    cookies = await chrome.cookies.getAll({ url: `${DEEPSEEK_ORIGIN}/` });
  } catch {
    return null;
  }
  for (const cookie of cookies || []) {
    if (!DEEPSEEK_AUTH_COOKIE_RE.test(String(cookie?.name || ''))) continue;
    const auth = normalizeAuth(cookie.value, '');
    if (auth && (!excludeToken || auth.token !== excludeToken)) return auth;
  }
  return null;
}

/** 获取 DeepSeek 登录态：已缓存 → 已打开官网标签页 → 官网 Cookie（受配置控制） → 后台静默标签页（默认开启）。 */
export async function getDeepSeekAuth({
  force = false,
  allowBackgroundTab,
  allowCookies,
  ignoreCooldown = false,
  maxAttempts = BG_TAB_MAX_ATTEMPTS,
  timeoutMs = BG_TAB_TIMEOUT_MS,
  excludeToken = '',
  signal,
  _metaOut = null,
} = {}) {
  if (!force && !excludeToken) {
    const cached = await readStoredDeepSeekAuth();
    if (cached) return cached;
  }
  const settings = await loadExtSettings();
  const useCookies = typeof allowCookies === 'boolean' ? allowCookies : Boolean(settings.deepseekCookieSync);
  const useBgTab = typeof allowBackgroundTab === 'boolean' ? allowBackgroundTab : Boolean(settings.deepseekBgTab);

  const fromTab = await readAuthFromOpenTabs({ excludeToken });
  if (fromTab) {
    lastBgEmptyAt = 0;
    await writeStoredDeepSeekAuth(fromTab);
    return fromTab;
  }
  if (useCookies) {
    const fromCookie = await readAuthFromCookies({ excludeToken });
    if (fromCookie) {
      const cached = await readStoredDeepSeekAuth();
      const merged = normalizeAuth(fromCookie.token, cached?.deviceId || '');
      if (merged && (!excludeToken || merged.token !== excludeToken)) {
        lastBgEmptyAt = 0;
        await writeStoredDeepSeekAuth(merged);
        return merged;
      }
    }
  }
  if (useBgTab) {
    const bg = await readAuthFromBackgroundTab({
      signal,
      ignoreCooldown,
      maxAttempts,
      timeoutMs,
      excludeToken,
    });
    if (_metaOut && typeof _metaOut === 'object') {
      _metaOut.attempts = (_metaOut.attempts || 0) + (bg?.attempts || 0);
      _metaOut.timedOut = Boolean(_metaOut.timedOut || bg?.timedOut);
    }
    if (bg?.auth) {
      lastBgEmptyAt = 0;
      await writeStoredDeepSeekAuth(bg.auth);
      return bg.auth;
    }
  }
  return null;
}

/**
 * 读取官网 Cookie 并格式化为 Cookie 请求头。
 * 扩展后台的 fetch 无法直接设置禁止的 Cookie 头，因此先通过会话级 DNR 规则
 * 给发往 chat.deepseek.com 的扩展请求补上 Cookie（规则仅限扩展自身发起）。
 */
export async function readDeepSeekCookieHeader(targetUrl = `${DEEPSEEK_ORIGIN}/`) {
  if (!chrome.cookies?.getAll) return '';
  const url = typeof targetUrl === 'string' && targetUrl ? targetUrl : `${DEEPSEEK_ORIGIN}/`;
  let list = [];
  try {
    list = await chrome.cookies.getAll({ url });
  } catch {
    if (url !== `${DEEPSEEK_ORIGIN}/`) {
      try {
        list = await chrome.cookies.getAll({ url: `${DEEPSEEK_ORIGIN}/` });
      } catch {}
    }
  }
  const seen = new Set();
  const pairs = [];
  let totalLength = 0;
  for (const cookie of list || []) {
    if (!cookie?.name) continue;
    const key = `${cookie.name}|${cookie.domain || ''}|${cookie.path || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const pair = `${cookie.name}=${cookie.value ?? ''}`;
    const sepLength = pairs.length ? 2 : 0;
    if (totalLength + sepLength + pair.length > MAX_COOKIE_BYTES) continue;
    pairs.push(pair);
    totalLength += sepLength + pair.length;
  }
  return pairs.join('; ');
}

async function syncDeepSeekCookieRule(cookieHeader) {
  if (!chrome.declarativeNetRequest?.updateSessionRules) return;
  if (lastCookieRuleValue === cookieHeader) return;
  try {
    const addRules = cookieHeader
      ? [{
          id: COOKIE_RULE_ID,
          priority: 2,
          action: {
            type: 'modifyHeaders',
            requestHeaders: [{ header: 'cookie', operation: 'set', value: cookieHeader }],
          },
          condition: {
            requestDomains: ['chat.deepseek.com'],
            initiatorDomains: [chrome.runtime.id],
            resourceTypes: ['xmlhttprequest', 'other'],
          },
        }]
      : [];
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [COOKIE_RULE_ID],
      addRules,
    });
    lastCookieRuleValue = cookieHeader;
  } catch {}
}

/** 处理 chat.deepseek.com 内容脚本上报的登录态。 */
export async function handleDeepSeekAuthMessage(msg, sender) {
  const origin = (() => {
    try {
      return new URL(sender?.url || sender?.tab?.url || '').origin;
    } catch {
      return '';
    }
  })();
  if (origin !== DEEPSEEK_ORIGIN) return { ok: false };
  if (msg?.cleared === true) {
    await clearDeepSeekAuthState();
    return { ok: true, cleared: true };
  }
  const auth = normalizeAuth(msg?.token, msg?.deviceId);
  if (!auth) return { ok: false };
  await writeStoredDeepSeekAuth(auth);
  return { ok: true };
}

function buildHeaders(auth, extra) {
  const headers = {
    authorization: `Bearer ${auth.token}`,
    accept: '*/*',
    origin: DEEPSEEK_ORIGIN,
    referer: `${DEEPSEEK_ORIGIN}/`,
    'x-client-bundle-id': 'com.deepseek.chat',
    'x-client-platform': 'web',
    'x-client-version': DEEPSEEK_CLIENT_VERSION,
    'x-client-locale': 'zh_CN',
    'x-client-timezone-offset': String(-new Date().getTimezoneOffset() * 60),
    'x-device-id': auth.deviceId || '00000000-0000-4000-8000-000000000000',
    'x-device-model': '',
  };
  if (extra && typeof extra === 'object') {
    for (const [key, value] of Object.entries(extra)) {
      const lower = String(key || '').toLowerCase();
      if (!DEEPSEEK_ALLOWED_HEADERS.has(lower) || typeof value !== 'string') continue;
      headers[lower] = value.slice(0, 16384);
    }
  }
  return headers;
}

function exposeHeaders(res) {
  const out = {};
  for (const name of ['content-type']) {
    const value = res.headers?.get?.(name);
    if (value != null) out[name] = value;
  }
  return out;
}

/**
 * 代理一次 DeepSeek 网页接口请求。
 * @param {{path:string, method?:string, headers?:object, body?:string}} payload
 * @param {{signal?:AbortSignal, sendChunk?:(text:string)=>Promise<void>|void}} opts
 */
export async function performDeepSeekRequest(payload, { signal, sendChunk } = {}) {
  const path = String(payload?.path || '');
  if (!isAllowedDeepSeekPath(path)) {
    return { ok: false, error: 'DeepSeek 请求路径不在白名单 /api/v0/ 内' };
  }
  const method = String(payload?.method || 'GET').toUpperCase();
  if (!DEEPSEEK_ALLOWED_METHODS.has(method)) {
    return { ok: false, error: `不支持的请求方法：${method}` };
  }
  const body = typeof payload?.body === 'string' ? payload.body : undefined;
  if (body && body.length > MAX_BODY_BYTES) {
    return { ok: false, error: 'DeepSeek 请求体过大' };
  }

  const settings = await loadExtSettings();
  const useCookies = Boolean(settings.deepseekCookieSync);
  const useBgTab = Boolean(settings.deepseekBgTab);

  const cached = await readStoredDeepSeekAuth();
  let auth =
    cached || (await getDeepSeekAuth({ force: true, allowCookies: useCookies, allowBackgroundTab: useBgTab, signal }));
  const fromCache = Boolean(cached);
  if (!auth?.token) {
    return {
      ok: false,
      needLogin: true,
      error: '未获取到 DeepSeek 登录状态：请在浏览器打开并登录 https://chat.deepseek.com 后重试',
    };
  }

  const url = new URL(path, DEEPSEEK_ORIGIN).href;
  const executeFetch = async (activeAuth) => {
    const headers = buildHeaders(activeAuth, payload?.headers);
    if (useCookies) {
      await syncDeepSeekCookieRule(await readDeepSeekCookieHeader(url));
    } else {
      await syncDeepSeekCookieRule('');
    }
    try {
      const response = await fetch(url, {
        method,
        headers,
        body: method === 'POST' && body !== undefined ? body : undefined,
        credentials: useCookies ? 'include' : 'omit',
        redirect: 'follow',
        signal,
      });
      return { res: response };
    } catch (err) {
      if (signal?.aborted || err?.name === 'AbortError') return { errorResult: { ok: false, aborted: true, error: '已停止生成' } };
      return { errorResult: { ok: false, error: `DeepSeek 请求失败：${err?.message || err}` } };
    }
  };

  let attempt = await executeFetch(auth);
  if (attempt.errorResult) return attempt.errorResult;
  let { res } = attempt;

  if (res.status === 401 && fromCache && !signal?.aborted) {
    const refreshed = await getDeepSeekAuth({
      force: true,
      allowCookies: useCookies,
      allowBackgroundTab: useBgTab,
      signal,
    });
    if (refreshed?.token && refreshed.token !== auth.token) {
      try {
        await res.body?.cancel?.();
      } catch {}
      auth = refreshed;
      attempt = await executeFetch(auth);
      if (attempt.errorResult) return attempt.errorResult;
      res = attempt.res;
    }
  }

  if (res.status === 401) {
    await clearDeepSeekAuthState();
  }

  const contentType = res.headers?.get?.('content-type') || '';
  const exposed = exposeHeaders(res);

  if (contentType.includes('event-stream') && res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    let lastSentLength = 0;
    let lastSentAt = 0;
    const flush = async () => {
      if (!sendChunk || text.length === lastSentLength) return;
      lastSentLength = text.length;
      lastSentAt = Date.now();
      try {
        await sendChunk(text);
      } catch {}
    };
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (signal?.aborted) {
          try {
            await reader.cancel();
          } catch {}
          return { ok: false, aborted: true, error: '已停止生成' };
        }
        if (done) break;
        text += decoder.decode(value, { stream: true });
        if (Date.now() - lastSentAt >= STREAM_FLUSH_MS) await flush();
      }
      text += decoder.decode();
      await flush();
    } catch (err) {
      if (signal?.aborted || err?.name === 'AbortError') return { ok: false, aborted: true, error: '已停止生成' };
      return { ok: false, error: `DeepSeek 流式读取中断：${err?.message || err}` };
    }
    return { ok: true, data: { status: res.status, headers: exposed, text } };
  }

  try {
    const text = await res.text();
    return { ok: true, data: { status: res.status, headers: exposed, text } };
  } catch (err) {
    if (signal?.aborted || err?.name === 'AbortError') return { ok: false, aborted: true, error: '已停止生成' };
    return { ok: false, error: `DeepSeek 响应读取失败：${err?.message || err}` };
  }
}

function parseJsonSafe(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function isDeepSeekUnauthPayload(status, json) {
  if (status === 401) return true;
  if (!json || typeof json !== 'object') return false;
  return json.code === 40002 || json.code === 40001 || json.data?.biz_code === 40002;
}

/**
 * 同步并按需实时校验 DeepSeek 官网登录态（绝不向调用方返回原始 token/deviceId）。
 */
export async function checkDeepSeekAuthStatus({
  sync = true,
  verify = true,
  force = false,
  ignoreCooldown = false,
  maxAttempts = BG_TAB_MAX_ATTEMPTS,
  timeoutMs = BG_TAB_TIMEOUT_MS,
  signal,
} = {}) {
  const settings = await loadExtSettings();
  const base = {
    bgTabEnabled: Boolean(settings.deepseekBgTab),
    cookieSyncEnabled: Boolean(settings.deepseekCookieSync),
    loginUrl: `${DEEPSEEK_ORIGIN}/`,
  };

  const totalBudgetMs = clampTimeoutBudget(timeoutMs);
  const deadline = Date.now() + totalBudgetMs;
  const deadlineController = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => deadlineController.abort();
  if (signal) {
    if (signal.aborted) deadlineController.abort();
    else signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const budgetTimer = setTimeout(() => {
    timedOut = true;
    deadlineController.abort();
  }, totalBudgetMs);

  const metaOut = { attempts: 0, timedOut: false };
  const remaining = () => Math.max(0, deadline - Date.now());

  try {
    let auth = sync
      ? await getDeepSeekAuth({
          force,
          ignoreCooldown,
          maxAttempts,
          timeoutMs: remaining(),
          signal: deadlineController.signal,
          _metaOut: metaOut,
        })
      : await readStoredDeepSeekAuth();

    if (!auth?.token) {
      return {
        loggedIn: false,
        synced: false,
        verified: false,
        needLogin: true,
        account: '',
        hasDeviceId: false,
        savedAt: null,
        attempts: metaOut.attempts,
        timedOut: Boolean(timedOut || metaOut.timedOut),
        ...base,
      };
    }

    if (!verify) {
      const summary = await getDeepSeekAuthSummary();
      return {
        loggedIn: summary.loggedIn,
        synced: summary.loggedIn,
        verified: false,
        needLogin: !summary.loggedIn,
        account: '',
        hasDeviceId: summary.hasDeviceId,
        savedAt: summary.savedAt,
        attempts: metaOut.attempts,
        timedOut: Boolean(timedOut || metaOut.timedOut),
        ...base,
      };
    }

    let res = await performDeepSeekRequest(
      { path: '/api/v0/users/current', method: 'GET' },
      { signal: deadlineController.signal },
    );
    let json = parseJsonSafe(res?.data?.text);
    let unauth = res?.needLogin || isDeepSeekUnauthPayload(res?.data?.status, json);

    // DeepSeek 有时返回 HTTP 200 + { code: 40002 } 表示旧 token 失效：若最初走缓存，强制后台/标签页重刷一次再验
    if (unauth && !force && !res?.needLogin && !deadlineController.signal.aborted && remaining() >= 200) {
      const refreshed = await getDeepSeekAuth({
        force: true,
        ignoreCooldown: true,
        maxAttempts,
        timeoutMs: remaining(),
        excludeToken: auth.token,
        signal: deadlineController.signal,
        _metaOut: metaOut,
      });
      if (refreshed?.token && refreshed.token !== auth.token && !deadlineController.signal.aborted) {
        auth = refreshed;
        res = await performDeepSeekRequest(
          { path: '/api/v0/users/current', method: 'GET' },
          { signal: deadlineController.signal },
        );
        json = parseJsonSafe(res?.data?.text);
        unauth = res?.needLogin || isDeepSeekUnauthPayload(res?.data?.status, json);
      }
    }

    if (unauth) {
      await clearDeepSeekAuthState();
      return {
        loggedIn: false,
        synced: false,
        verified: true,
        needLogin: true,
        account: '',
        hasDeviceId: false,
        savedAt: null,
        attempts: metaOut.attempts,
        timedOut: Boolean(timedOut || metaOut.timedOut),
        ...base,
      };
    }

    const summary = await getDeepSeekAuthSummary();
    if (res?.ok && res.data?.status === 200 && json?.code === 0 && (json?.data?.biz_code === 0 || json?.data?.biz_code == null)) {
      const rawAccount = json?.data?.biz_data?.id_profile?.name || json?.data?.biz_data?.email || '';
      const account = typeof rawAccount === 'string' ? rawAccount.trim().slice(0, 64) : '';
      return {
        loggedIn: true,
        synced: true,
        verified: true,
        needLogin: false,
        account,
        hasDeviceId: summary.hasDeviceId,
        savedAt: summary.savedAt,
        attempts: metaOut.attempts,
        timedOut: false,
        ...base,
      };
    }

    return {
      loggedIn: summary.loggedIn,
      synced: summary.loggedIn,
      verified: false,
      needLogin: !summary.loggedIn,
      account: '',
      hasDeviceId: summary.hasDeviceId,
      savedAt: summary.savedAt,
      attempts: metaOut.attempts,
      timedOut: Boolean(timedOut || metaOut.timedOut),
      ...base,
    };
  } finally {
    clearTimeout(budgetTimer);
    if (signal) signal.removeEventListener('abort', onExternalAbort);
  }
}
