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
