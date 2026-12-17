/**
 * Cookie SameSite 兼容同步器。
 *
 * 在跨站 iframe（ac.yslsy.top 内嵌各 OJ）场景下，浏览器默认不携带
 * SameSite=Lax / Unspecified 的会话 Cookie。启用后将已授权 OJ 域名的
 * 会话 Cookie 调整为 SameSite=None; Secure，保持用户在内嵌网页中的登录态。
 */

import { loadExtSettings, PLATFORM_SPECS } from './config.js';

const recentlyPatched = new Map();
const DEDUPE_MS = 2000;

function cookieCacheKey(c) {
  return `${c.storeId || '0'}|${c.domain}|${c.path}|${c.name}|${c.value}`;
}

function shouldRelaxCookie(cookie, spec) {
  if (!cookie || !cookie.name) return false;
  if (cookie.sameSite === 'no_restriction' && cookie.secure) return false;
  // 跳过已分区的 CHIPS Cookie（Chrome 限制不能直接去分区重写）
  if (cookie.partitionKey) return false;
  const targetNames = spec.sessionCookies || [];
  // 优先命中已知会话 Cookie，同时放行非第三方跟踪类且无 SameSite 的认证 Cookie
  if (targetNames.includes(cookie.name)) return true;
  if (/sess|token|uid|auth|login|csrf|user|cf_clearance|rcpc|c3vk/i.test(cookie.name)) return true;
  return false;
}

async function relaxOneCookie(cookie) {
  const key = cookieCacheKey(cookie);
  const now = Date.now();
  const last = recentlyPatched.get(key);
  if (last && now - last < DEDUPE_MS) return false;
  recentlyPatched.set(key, now);
  if (recentlyPatched.size > 300) {
    for (const [k, ts] of recentlyPatched.entries()) {
      if (now - ts > 10000) recentlyPatched.delete(k);
    }
  }

  const cleanDomain = String(cookie.domain || '').replace(/^\./, '');
  if (!cleanDomain) return false;

  const details = {
    url: `https://${cleanDomain}${cookie.path || '/'}`,
    name: cookie.name,
    value: cookie.value,
    path: cookie.path || '/',
    secure: true,
    httpOnly: Boolean(cookie.httpOnly),
    sameSite: 'no_restriction',
    storeId: cookie.storeId,
  };
  // hostOnly Cookie 不传 domain 字段，避免变成 .domain 造成重复 Cookie
  if (!cookie.hostOnly && cookie.domain) {
    details.domain = cookie.domain;
  }
  if (typeof cookie.expirationDate === 'number' && !cookie.session) {
    details.expirationDate = cookie.expirationDate;
  }

  try {
    const res = await chrome.cookies.set(details);
    return Boolean(res);
  } catch {
    return false;
  }
}

export async function syncPlatformCookies(platformId) {
  const settings = await loadExtSettings();
  if (!settings.cookieCompat) return { updated: 0, skipped: true };
  if (settings.cookiePlatforms?.[platformId] === false) return { updated: 0, skipped: true };

  const spec = PLATFORM_SPECS[platformId];
  if (!spec) return { updated: 0, skipped: true };

  const seen = new Set();
  let updated = 0;
  for (const domain of spec.cookieDomains) {
    let cookies = [];
    try {
      cookies = await chrome.cookies.getAll({ domain });
    } catch {
      continue;
    }
    for (const cookie of cookies) {
      const id = `${cookie.storeId}|${cookie.domain}|${cookie.path}|${cookie.name}`;
      if (seen.has(id)) continue;
      seen.add(id);
      if (shouldRelaxCookie(cookie, spec)) {
        const ok = await relaxOneCookie(cookie);
        if (ok) updated += 1;
      }
    }
  }
  return { updated, skipped: false };
}

/**
 * 依据各 OJ 平台明确的已登录 Cookie 特征判断本机浏览器是否持有有效登录 Cookie。
 * 避免把未登录访客 Cookie（如 AtCoder 空 UserName 的 REVEL_SESSION、洛谷 _uid=0、
 * Codeforces 的 JSESSIONID/39ce7/RCPC、牛客的 acw_tc/NOWCODERCLINETID）误判为已登录。
 */
export function hasPlatformAuthCookie(platformId, cookies = []) {
  const list = Array.isArray(cookies)
    ? cookies.filter((cookie) => cookie && cookie.name && String(cookie.value ?? '').trim() !== '')
    : [];
  if (!list.length) return false;

  if (platformId === 'atcoder') {
    return list.some((cookie) => {
      if (cookie.name !== 'REVEL_SESSION') return false;
      const raw = String(cookie.value || '');
      let decoded = raw;
      try {
        decoded = decodeURIComponent(raw);
      } catch {}
      return /User(?:Screen)?Name(?::|%3A)[^%\x00&\s]+/i.test(raw) || /User(?:Screen)?Name(?::|%3A)[^%\x00&\s]+/i.test(decoded);
    });
  }

  if (platformId === 'codeforces' || platformId === 'cf-gyms') {
    return list.some(
      (cookie) =>
        (cookie.name === 'X-User-Sha1' || cookie.name === 'X-User') && String(cookie.value || '').trim().length > 0,
    );
  }

  if (platformId === 'nowcoder') {
    return list.some((cookie) => cookie.name === 't' && String(cookie.value || '').trim().length >= 8);
  }

  if (platformId === 'luogu') {
    return list.some((cookie) => cookie.name === '_uid' && /^[1-9]\d*$/.test(String(cookie.value || '').trim()));
  }

  return false;
}

async function readPlatformCookies(spec) {
  if (!chrome.cookies?.getAll || !spec) return [];
  const seen = new Set();
  const cookies = [];
  for (const domain of spec.cookieDomains || []) {
    let batch = [];
    try {
      batch = await chrome.cookies.getAll({ domain });
    } catch {
      continue;
    }
    for (const cookie of batch || []) {
      const id = `${cookie.storeId || '0'}|${cookie.domain}|${cookie.path}|${cookie.name}`;
      if (seen.has(id)) continue;
      seen.add(id);
      cookies.push(cookie);
    }
  }
  return cookies;
}

/** 查询全部 5 个 OJ 平台的登录 Cookie 同步状态，并在启用兼容时自动放行未适配的会话 Cookie。 */
export async function getAllPlatformsAuthStatus({ autoSync = true } = {}) {
  const settings = await loadExtSettings();
  const cachedByDomains = new Map();
  const syncedDomains = new Set();
  const results = [];

  for (const [platformId, spec] of Object.entries(PLATFORM_SPECS)) {
    const compatEnabled = Boolean(settings.cookieCompat) && settings.cookiePlatforms?.[platformId] !== false;
    const domainKey = (spec.cookieDomains || []).join(',');
    let cookies = cachedByDomains.get(domainKey);
    if (!cookies) {
      cookies = await readPlatformCookies(spec);
      cachedByDomains.set(domainKey, cookies);
    }

    if (autoSync && compatEnabled && !syncedDomains.has(domainKey)) {
      syncedDomains.add(domainKey);
      let relaxedAny = false;
      for (const cookie of cookies) {
        if (shouldRelaxCookie(cookie, spec)) {
          const ok = await relaxOneCookie(cookie);
          if (ok) relaxedAny = true;
        }
      }
      if (relaxedAny) {
        cookies = await readPlatformCookies(spec);
        cachedByDomains.set(domainKey, cookies);
      }
    }

    const hasAuthCookie = hasPlatformAuthCookie(platformId, cookies);
    const state = !compatEnabled ? 'compat_off' : hasAuthCookie ? 'synced' : 'need_login';
    results.push({
      id: platformId,
      label: spec.label,
      loginUrl: spec.loginUrl,
      compatEnabled,
      hasAuthCookie,
      synced: state === 'synced',
      state,
    });
  }

  return results;
}

export async function syncAllPlatformCookies() {
  const settings = await loadExtSettings();
  if (!settings.cookieCompat) return { updated: 0, skipped: true };
  let total = 0;
  const doneDomains = new Set();
  for (const [platformId, spec] of Object.entries(PLATFORM_SPECS)) {
    if (settings.cookiePlatforms?.[platformId] === false) continue;
    const domainKey = spec.cookieDomains.join(',');
    if (doneDomains.has(domainKey)) continue;
    doneDomains.add(domainKey);
    const res = await syncPlatformCookies(platformId);
    total += res.updated;
  }
  return { updated: total, skipped: false };
}

export function installCookieListener() {
  if (!chrome.cookies?.onChanged) return;
  chrome.cookies.onChanged.addListener(async (changeInfo) => {
    if (changeInfo.removed || !changeInfo.cookie) return;
    const cookie = changeInfo.cookie;
    if (cookie.sameSite === 'no_restriction' && cookie.secure) return;

    const settings = await loadExtSettings();
    if (!settings.cookieCompat) return;

    const host = String(cookie.domain || '').replace(/^\./, '').toLowerCase();
    for (const [platformId, spec] of Object.entries(PLATFORM_SPECS)) {
      if (settings.cookiePlatforms?.[platformId] === false) continue;
      const hit = spec.domains.some((d) => host === d || host.endsWith(`.${d}`) || d.endsWith(`.${host}`));
      if (hit && shouldRelaxCookie(cookie, spec)) {
        await relaxOneCookie(cookie);
        break;
      }
    }
  });
}
