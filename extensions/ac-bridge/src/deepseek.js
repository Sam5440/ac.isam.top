/**
 * DeepSeek 网页对话的扩展代理原语（独立于 OJ 平台白名单）。
 *
 * 职责仅限两件事（协议、PoW、SSE 解析、会话逻辑全部在网页端完成）：
 *   1. 读取/缓存 chat.deepseek.com 的登录态（浏览器里 DeepSeek 的 userToken
 *      存于 localStorage，扩展通过 content script / 标签页脚本获取；
 *      同时可用 chrome.cookies 读取官网 Cookie 作为兜底）；
 *   2. 代理转发白名单内的 /api/v0/ 请求，附带 Authorization、浏览器风格请求头
 *      与官网 Cookie（credentials: 'include'），并把 SSE 流按节流快照推回网页。
 *
 * 绝不代理任意 URL，也不把 DeepSeek 加入 OJ 请求白名单 / Cookie 兼容 / 响应头规则。
 */

import {
  DEEPSEEK_ALLOWED_HEADERS,
  DEEPSEEK_ALLOWED_METHODS,
  DEEPSEEK_CLIENT_VERSION,
  DEEPSEEK_ORIGIN,
  isAllowedDeepSeekPath,
} from './config.js';

const AUTH_KEY = 'acDeepSeekAuth';
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_COOKIE_BYTES = 8192;
const STREAM_FLUSH_MS = 80;
const COOKIE_RULE_ID = 9001;
const DEEPSEEK_AUTH_COOKIE_RE = /^(?:user[_-]?token|ds[_-]?user[_-]?token|deepseek[_-]?token)$/i;
let lastCookieRuleValue = null;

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
  try {
    const previous = await readStoredDeepSeekAuth();
    if (previous && previous.token === clean.token && previous.deviceId === clean.deviceId) return true;
    await chrome.storage.local.set({ [AUTH_KEY]: { token: clean.token, deviceId: clean.deviceId, savedAt: Date.now() } });
    return true;
  } catch {
    return false;
  }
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

export async function clearDeepSeekAuthState() {
  await clearStoredDeepSeekAuth();
  await syncDeepSeekCookieRule('');
}

/** 在 chat.deepseek.com 页面里执行的读取函数（必须自包含）。 */
function readAuthInPage() {
  try {
    const raw = localStorage.getItem('userToken');
    if (!raw) return null;
    let token = raw;
    try {
      const parsed = JSON.parse(raw);
      token = typeof parsed === 'string' ? parsed : parsed && parsed.value ? String(parsed.value) : '';
    } catch {}
    const deviceId = localStorage.getItem('deepseek-device-id:chat') || '';
    return token ? { token: String(token), deviceId: String(deviceId) } : null;
  } catch {
    return null;
  }
}

async function readAuthFromOpenTabs() {
  if (!chrome.tabs?.query) return null;
  let tabs = [];
  try {
    tabs = await chrome.tabs.query({ url: `${DEEPSEEK_ORIGIN}/*` });
  } catch {
    return null;
  }
  for (const tab of tabs.slice(0, 8)) {
    if (!tab?.id || tab.discarded) continue;
    let found = null;
    try {
      found = await chrome.tabs.sendMessage(tab.id, { channel: 'ac-deepseek-auth-get' });
    } catch {}
    if (!found?.token && chrome.scripting?.executeScript) {
      try {
        const results = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readAuthInPage });
        found = results?.[0]?.result || null;
      } catch {}
    }
    const auth = normalizeAuth(found?.token, found?.deviceId);
    if (auth) return auth;
  }
  return null;
}

async function readAuthFromCookies() {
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
    if (auth) return auth;
  }
  return null;
}

/** 获取 DeepSeek 登录态：已缓存 → 打开的官网标签页 → 官网 Cookie。 */
export async function getDeepSeekAuth({ force = false } = {}) {
  if (!force) {
    const cached = await readStoredDeepSeekAuth();
    if (cached) return cached;
  }
  const fromTab = await readAuthFromOpenTabs();
  if (fromTab) {
    await writeStoredDeepSeekAuth(fromTab);
    return fromTab;
  }
  const fromCookie = await readAuthFromCookies();
  if (fromCookie) {
    const cached = await readStoredDeepSeekAuth();
    const merged = normalizeAuth(fromCookie.token, cached?.deviceId || '');
    if (merged) {
      await writeStoredDeepSeekAuth(merged);
      return merged;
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

  const cached = await readStoredDeepSeekAuth();
  let auth = cached || (await getDeepSeekAuth({ force: true }));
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
    await syncDeepSeekCookieRule(await readDeepSeekCookieHeader(url));
    try {
      const response = await fetch(url, {
        method,
        headers,
        body: method === 'POST' && body !== undefined ? body : undefined,
        credentials: 'include',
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
    const refreshed = await getDeepSeekAuth({ force: true });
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
