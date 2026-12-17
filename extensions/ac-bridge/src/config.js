/**
 * 薄原语扩展配置与域名白名单（与仓库 lib/origin-platforms.mjs 严格对齐，
 * 由 test/origin-bridge.test.mjs 自动守卫校验）。
 *
 * 合规说明：
 * - 扩展自身不执行任何远程代码，仅提供固定、有限的能力原语（FETCH / FILL_FRAME / SNAPSHOT / COOKIES）；
 * - 生产商店包（`npm run ext:pack:store`）会自动将 STORE_BUILD 置为 true 并移除 localhost 权限；
 *   所有构建默认开启 OJ Cookie SameSite 兼容、DeepSeek Cookie 读取及后台静默同步，用户可在扩展弹窗或选项页随时关闭。
 */

export const EXTENSION_VERSION = '2.8.0';
export const BRIDGE_NS = 'ac-bridge';
export const BRIDGE_VERSION = 1;
export const STORE_BUILD = false;

export const ALLOWED_FETCH_METHODS = new Set(['GET', 'POST']);
export const ALLOWED_FETCH_REQUEST_HEADERS = new Set([
  'accept',
  'accept-language',
  'content-type',
  'x-csrf-token',
  'x-requested-with',
]);
export const EXPOSED_RESPONSE_HEADERS = ['content-type', 'cf-mitigated', 'location'];

/** DeepSeek 网页对话代理（独立于 OJ 白名单，不参与 OJ 请求 / Cookie 兼容 / 响应头修改）。 */
export const DEEPSEEK_ORIGIN = 'https://chat.deepseek.com';
export const DEEPSEEK_BG_PROBE_URL = `${DEEPSEEK_ORIGIN}/robots.txt`;
export const DEEPSEEK_CLIENT_VERSION = '2.10.2';
export const DEEPSEEK_ALLOWED_METHODS = new Set(['GET', 'POST']);
export const DEEPSEEK_ALLOWED_HEADERS = new Set(['accept', 'content-type', 'x-ds-pow-response']);

export const PLATFORM_SPECS = {
  atcoder: {
    id: 'atcoder',
    label: 'AtCoder',
    domains: ['atcoder.jp'],
    cookieDomains: ['atcoder.jp'],
    sessionCookies: ['REVEL_SESSION'],
    origin: 'https://atcoder.jp',
    loginUrl: 'https://atcoder.jp/login',
  },
  codeforces: {
    id: 'codeforces',
    label: 'Codeforces',
    domains: ['codeforces.com'],
    cookieDomains: ['codeforces.com', '.codeforces.com'],
    sessionCookies: ['JSESSIONID', 'X-User-Sha1', 'X-User', '39ce7', 'RCPC'],
    origin: 'https://codeforces.com',
    loginUrl: 'https://codeforces.com/enter',
  },
  'cf-gyms': {
    id: 'cf-gyms',
    label: 'CF Gym',
    domains: ['codeforces.com'],
    cookieDomains: ['codeforces.com', '.codeforces.com'],
    sessionCookies: ['JSESSIONID', 'X-User-Sha1', 'X-User', '39ce7', 'RCPC'],
    origin: 'https://codeforces.com',
    loginUrl: 'https://codeforces.com/enter',
  },
  nowcoder: {
    id: 'nowcoder',
    label: '牛客竞赛',
    domains: ['ac.nowcoder.com', 'www.nowcoder.com'],
    cookieDomains: ['nowcoder.com', '.nowcoder.com', 'ac.nowcoder.com', 'www.nowcoder.com'],
    sessionCookies: ['NOWCODERUID', 'NOWCODERCLINETID', 't', 'acw_tc'],
    origin: 'https://ac.nowcoder.com',
    loginUrl: 'https://ac.nowcoder.com/login',
  },
  luogu: {
    id: 'luogu',
    label: '洛谷',
    domains: ['www.luogu.com.cn'],
    cookieDomains: ['luogu.com.cn', '.luogu.com.cn', 'www.luogu.com.cn'],
    sessionCookies: ['__client_id', '_uid', 'C3VK'],
    origin: 'https://www.luogu.com.cn',
    loginUrl: 'https://www.luogu.com.cn/auth/login',
  },
};

export const DEFAULT_EXT_SETTINGS = {
  cookieCompat: true,
  cookiePlatforms: {
    atcoder: true,
    codeforces: true,
    'cf-gyms': true,
    nowcoder: true,
    luogu: true,
  },
  deepseekCookieSync: true,
  deepseekBgTab: true,
  customDomains: [],
};

export function isAllowedSiteUrl(url) {
  if (!url) return false;
  try {
    const u = new URL(url);
    if (u.origin === 'https://ac.yslsy.top') return true;
    if (
      !STORE_BUILD &&
      (u.hostname === 'localhost' || u.hostname === '127.0.0.1') &&
      (u.protocol === 'http:' || u.protocol === 'https:')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * 校验扩展 FETCH 原语的目标 URL 是否在受信任的 OJ 域名白名单内（含用户显式授权的自定义域名）。
 * 严格限制仅允许 https 协议，杜绝任意 URL 代理滥用。
 */
export function isAllowedOriginRequestUrl(url, customDomains = []) {
  if (!url) return false;
  try {
    const u = new URL(String(url));
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (host === 'deepseek.com' || host.endsWith('.deepseek.com')) return false;
    for (const spec of Object.values(PLATFORM_SPECS)) {
      if (spec.domains.some((d) => host === d || host.endsWith(`.${d}`))) {
        return true;
      }
    }
    const extras = Array.isArray(customDomains) ? customDomains : [];
    for (const raw of extras) {
      const d = String(raw || '').trim().toLowerCase();
      if (d && (host === d || host.endsWith(`.${d}`))) return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * 校验 DeepSeek 网页代理请求路径：只允许 chat.deepseek.com 的 /api/v0/ 接口，
 * 禁止任意 URL、协议或主机，避免被当作通用代理滥用。
 */
export function isAllowedDeepSeekPath(path) {
  if (typeof path !== 'string' || !path.startsWith('/api/v0/')) return false;
  if (path.includes('\\') || /^\/\//.test(path) || path.includes('://')) return false;
  try {
    const url = new URL(path, DEEPSEEK_ORIGIN);
    return url.origin === DEEPSEEK_ORIGIN && url.pathname.startsWith('/api/v0/');
  } catch {
    return false;
  }
}

/**
 * 由主机名（可选带完整 URL）解析平台。
 * Codeforces 与 CF Gym 共用 codeforces.com 域名，按 `/gym/` 路径区分。
 */
export function platformByHostname(hostname, url = '') {
  const host = String(hostname || '').toLowerCase();
  let pathname = '';
  try {
    pathname = url ? new URL(url).pathname : '';
  } catch {}
  if (host === 'codeforces.com' || host.endsWith('.codeforces.com')) {
    return /^\/gyms?(\/|$)/i.test(pathname) ? 'cf-gyms' : 'codeforces';
  }
  for (const spec of Object.values(PLATFORM_SPECS)) {
    if (spec.id === 'cf-gyms') continue;
    if (spec.domains.some((d) => host === d || host.endsWith(`.${d}`))) {
      return spec.id;
    }
  }
  return null;
}

function customJudgeDomains(domains) {
  if (!Array.isArray(domains)) return [];
  return [...new Set(domains.map((value) => String(value).trim().toLowerCase()))].filter(
    (host) => /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host) && !/(^|\.)deepseek\.com$/.test(host),
  );
}

export async function loadExtSettings() {
  try {
    const stored = await chrome.storage.local.get('acBridgeSettings');
    const raw = stored?.acBridgeSettings || {};
    return {
      cookieCompat: typeof raw.cookieCompat === 'boolean' ? raw.cookieCompat : DEFAULT_EXT_SETTINGS.cookieCompat,
      cookiePlatforms: {
        ...DEFAULT_EXT_SETTINGS.cookiePlatforms,
        ...(raw.cookiePlatforms || {}),
      },
      deepseekCookieSync:
        typeof raw.deepseekCookieSync === 'boolean' ? raw.deepseekCookieSync : DEFAULT_EXT_SETTINGS.deepseekCookieSync,
      deepseekBgTab:
        typeof raw.deepseekBgTab === 'boolean' ? raw.deepseekBgTab : DEFAULT_EXT_SETTINGS.deepseekBgTab,
      customDomains: customJudgeDomains(raw.customDomains),
    };
  } catch {
    return {
      ...DEFAULT_EXT_SETTINGS,
      cookiePlatforms: { ...DEFAULT_EXT_SETTINGS.cookiePlatforms },
      customDomains: [],
    };
  }
}

export async function saveExtSettings(patch) {
  const prev = await loadExtSettings();
  const next = {
    ...prev,
    ...patch,
    cookieCompat: typeof patch?.cookieCompat === 'boolean' ? patch.cookieCompat : prev.cookieCompat,
    deepseekCookieSync:
      typeof patch?.deepseekCookieSync === 'boolean' ? patch.deepseekCookieSync : prev.deepseekCookieSync,
    deepseekBgTab: typeof patch?.deepseekBgTab === 'boolean' ? patch.deepseekBgTab : prev.deepseekBgTab,
    cookiePlatforms: {
      ...prev.cookiePlatforms,
      ...(patch?.cookiePlatforms || {}),
    },
    customDomains: Array.isArray(patch?.customDomains)
      ? customJudgeDomains(patch.customDomains)
      : prev.customDomains,
  };
  await chrome.storage.local.set({ acBridgeSettings: next });
  return next;
}
