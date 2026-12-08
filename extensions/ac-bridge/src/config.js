/**
 * 扩展侧平台注册表与默认设置（与仓库 lib/origin-platforms.mjs 保持严格对齐，
 * 由 test/origin-bridge.test.mjs 自动守卫校验）。
 */

export const EXTENSION_VERSION = '1.1.0';
export const BRIDGE_NS = 'ac-bridge';
export const BRIDGE_VERSION = 1;

export const ALLOWED_SITE_ORIGINS = [
  'https://ac.yslsy.top',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
];

export const PLATFORM_SPECS = {
  atcoder: {
    id: 'atcoder',
    label: 'AtCoder',
    domains: ['atcoder.jp'],
    cookieDomains: ['atcoder.jp'],
    sessionCookies: ['REVEL_SESSION'],
    origin: 'https://atcoder.jp',
    langHints: {
      cpp: ['C++ 23 (gcc', 'C++ 20 (gcc', 'C++23', 'C++20', 'C++ (GCC', 'C++'],
      python: ['PyPy 3', 'Python (CPython', 'Python (PyPy', 'Python3', 'Python'],
    },
  },
  codeforces: {
    id: 'codeforces',
    label: 'Codeforces',
    domains: ['codeforces.com'],
    cookieDomains: ['codeforces.com', '.codeforces.com'],
    sessionCookies: ['JSESSIONID', 'X-User-Sha1', 'X-User', '39ce7', 'RCPC'],
    origin: 'https://codeforces.com',
    langHints: {
      cpp: ['GNU G++23', 'GNU G++20', 'GNU G++17', 'C++23', 'C++20', 'C++17', 'C++'],
      python: ['PyPy 3-64', 'PyPy 3', 'Python 3', 'Python'],
    },
  },
  'cf-gyms': {
    id: 'cf-gyms',
    label: 'CF Gym',
    domains: ['codeforces.com'],
    cookieDomains: ['codeforces.com', '.codeforces.com'],
    sessionCookies: ['JSESSIONID', 'X-User-Sha1', 'X-User', '39ce7', 'RCPC'],
    origin: 'https://codeforces.com',
    langHints: {
      cpp: ['GNU G++23', 'GNU G++20', 'GNU G++17', 'C++23', 'C++20', 'C++17', 'C++'],
      python: ['PyPy 3-64', 'PyPy 3', 'Python 3', 'Python'],
    },
  },
  nowcoder: {
    id: 'nowcoder',
    label: '牛客竞赛',
    domains: ['ac.nowcoder.com', 'www.nowcoder.com'],
    cookieDomains: ['nowcoder.com', '.nowcoder.com', 'ac.nowcoder.com'],
    sessionCookies: ['NOWCODERUID', 'NOWCODERCLINETID', 't', 'acw_tc'],
    origin: 'https://ac.nowcoder.com',
    langHints: {
      cpp: ['C++20', 'C++17', 'C++14', 'C++11', 'C++(clang', 'C++', 'G++'],
      python: ['Python 3', 'Python3', 'PyPy 3', 'PyPy3', 'Python'],
    },
  },
  luogu: {
    id: 'luogu',
    label: '洛谷',
    domains: ['www.luogu.com.cn'],
    cookieDomains: ['luogu.com.cn', '.luogu.com.cn', 'www.luogu.com.cn'],
    sessionCookies: ['__client_id', '_uid', 'C3VK'],
    origin: 'https://www.luogu.com.cn',
    langHints: {
      cpp: ['C++20', 'C++17', 'C++14 (GCC 9)', 'C++14', 'C++'],
      python: ['Python 3', 'PyPy 3', 'Python'],
    },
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
  customDomains: [],
};

export function isAllowedSiteUrl(url) {
  if (!url) return false;
  try {
    const u = new URL(url);
    if (u.origin === 'https://ac.yslsy.top') return true;
    if ((u.hostname === 'localhost' || u.hostname === '127.0.0.1') && (u.protocol === 'http:' || u.protocol === 'https:')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * 由主机名（可选带完整 URL）解析平台。
 *
 * Codeforces 与 CF Gym 共用 codeforces.com 域名，必须靠路径区分：
 * `/gym/…` 的题面、提交页与记录页都属于 cf-gyms，否则 CF Gym 题目会被
 * 误判成 codeforces（原站面板的「填码 / 一键提交」会挑错内嵌帧）。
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
      customDomains: Array.isArray(raw.customDomains)
        ? raw.customDomains.map((d) => String(d).trim().toLowerCase()).filter(Boolean)
        : [],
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
    cookiePlatforms: {
      ...prev.cookiePlatforms,
      ...(patch.cookiePlatforms || {}),
    },
    customDomains: Array.isArray(patch.customDomains)
      ? [...new Set(patch.customDomains.map((d) => String(d).trim().toLowerCase()).filter(Boolean))]
      : prev.customDomains,
  };
  await chrome.storage.local.set({ acBridgeSettings: next });
  return next;
}
