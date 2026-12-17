/**
 * 原站内嵌与一键提交的平台注册表（客户端安全纯模块，单一事实来源）。
 *
 * 约定：
 * - `lib/platforms.js` 中 `PLATFORMS` 的每一个公开 OJ 平台都必须在此注册，
 *   并在 `extensions/ac-bridge/` 中有对应的 host_permissions、DNR 规则与适配器。
 * - `test/origin-bridge.test.mjs` 会强制校验五处对齐；以后新增平台时，
 *   漏配任意一处都会导致单测失败，确保新平台一并适配。
 */

import { PLATFORMS } from './platforms.js';

function safeOriginUrl(raw, allowedDomains) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (
      Array.isArray(allowedDomains) &&
      allowedDomains.length > 0 &&
      !allowedDomains.some((d) => u.hostname === d || u.hostname.endsWith(`.${d}`))
    ) {
      return null;
    }
    return u.toString();
  } catch {
    return null;
  }
}

function parseAtCoder(id, meta = {}) {
  const value = String(id || '').trim();
  const task = value.includes('_') ? value : value.replace(/^([a-z]+\d+)([a-z]\d*)$/i, '$1_$2');
  const rawContest = String(meta.contestId || task.split('_')[0] || '').trim();
  const contest = rawContest.replace(
    /^(abc|arc|agc)(\d+)$/i,
    (_, series, num) => `${series.toLowerCase()}${num.padStart(3, '0')}`,
  );
  return { contest, task };
}

function parseCodeforces(id, meta = {}) {
  const value = String(id || '').trim();
  const match = /^(\d+)([A-Z]\d*)$/i.exec(value);
  const contest = String(match?.[1] || meta.contestId || '').trim();
  const index = String(match?.[2] || meta.index || '').trim().toUpperCase();
  return { contest, index };
}

function parseNowCoder(id, meta = {}) {
  const value = String(id || '').trim();
  const match = /^nc(\d+)p([a-z]\d*)$/i.exec(value);
  if (match) {
    return {
      kind: 'contest',
      contest: match[1],
      index: match[2].toUpperCase(),
    };
  }
  if (/^\d+$/.test(value)) {
    return { kind: 'problem', problemNo: value };
  }
  if (meta.contestId && meta.index) {
    return { kind: 'contest', contest: String(meta.contestId), index: String(meta.index).toUpperCase() };
  }
  return { kind: 'unknown', raw: value };
}

export const ORIGIN_PLATFORMS = {
  atcoder: {
    id: 'atcoder',
    label: 'AtCoder',
    domains: ['atcoder.jp'],
    hostPatterns: ['https://atcoder.jp/*'],
    cookieDomains: ['atcoder.jp'],
    sessionCookies: ['REVEL_SESSION'],
    loginUrl: 'https://atcoder.jp/login',
    supportsOneClickSubmit: true,
    langHints: {
      cpp: ['C++ 23 (gcc', 'C++ 20 (gcc', 'C++23', 'C++20', 'C++ (GCC', 'C++'],
      python: ['PyPy 3', 'Python (CPython', 'Python (PyPy', 'Python3', 'Python'],
    },
    resolveUrls(problemId, meta = {}) {
      const { contest, task } = parseAtCoder(problemId, meta);
      const fallbackProblem = contest && task
        ? `https://atcoder.jp/contests/${encodeURIComponent(contest)}/tasks/${encodeURIComponent(task)}`
        : 'https://atcoder.jp/';
      const statementUrl = safeOriginUrl(meta.url, this.domains) || fallbackProblem;
      const submitUrl = contest && task
        ? `https://atcoder.jp/contests/${encodeURIComponent(contest)}/submit?taskScreenName=${encodeURIComponent(task)}`
        : statementUrl;
      const statusUrl = contest
        ? `https://atcoder.jp/contests/${encodeURIComponent(contest)}/submissions/me`
        : 'https://atcoder.jp/';
      return { statementUrl, submitUrl, statusUrl, contestId: contest, problemIndex: task };
    },
  },

  codeforces: {
    id: 'codeforces',
    label: 'Codeforces',
    domains: ['codeforces.com'],
    hostPatterns: ['https://codeforces.com/*'],
    cookieDomains: ['codeforces.com', '.codeforces.com'],
    sessionCookies: ['JSESSIONID', 'X-User-Sha1', 'X-User', '39ce7', 'RCPC'],
    loginUrl: 'https://codeforces.com/enter',
    supportsOneClickSubmit: true,
    langHints: {
      cpp: ['GNU G++23', 'GNU G++20', 'GNU G++17', 'C++23', 'C++20', 'C++17', 'C++'],
      python: ['PyPy 3-64', 'PyPy 3', 'Python 3', 'Python'],
    },
    resolveUrls(problemId, meta = {}) {
      const { contest, index } = parseCodeforces(problemId, meta);
      const fallbackProblem = contest && index
        ? `https://codeforces.com/problemset/problem/${encodeURIComponent(contest)}/${encodeURIComponent(index)}`
        : 'https://codeforces.com/problemset';
      const statementUrl = safeOriginUrl(meta.url, this.domains) || fallbackProblem;
      const submitUrl = contest && index
        ? `https://codeforces.com/contest/${encodeURIComponent(contest)}/submit?submittedProblemIndex=${encodeURIComponent(index)}`
        : 'https://codeforces.com/problemset/submit';
      const statusUrl = contest
        ? `https://codeforces.com/contest/${encodeURIComponent(contest)}/my`
        : 'https://codeforces.com/problemset/status?my=on';
      return { statementUrl, submitUrl, statusUrl, contestId: contest, problemIndex: index };
    },
  },

  'cf-gyms': {
    id: 'cf-gyms',
    label: 'CF Gym',
    domains: ['codeforces.com'],
    hostPatterns: ['https://codeforces.com/*'],
    cookieDomains: ['codeforces.com', '.codeforces.com'],
    sessionCookies: ['JSESSIONID', 'X-User-Sha1', 'X-User', '39ce7', 'RCPC'],
    loginUrl: 'https://codeforces.com/enter',
    supportsOneClickSubmit: true,
    langHints: {
      cpp: ['GNU G++23', 'GNU G++20', 'GNU G++17', 'C++23', 'C++20', 'C++17', 'C++'],
      python: ['PyPy 3-64', 'PyPy 3', 'Python 3', 'Python'],
    },
    resolveUrls(problemId, meta = {}) {
      const { contest, index } = parseCodeforces(problemId, meta);
      const fallbackProblem = contest && index
        ? `https://codeforces.com/gym/${encodeURIComponent(contest)}/problem/${encodeURIComponent(index)}`
        : 'https://codeforces.com/gyms';
      const statementUrl = safeOriginUrl(meta.url, this.domains) || fallbackProblem;
      const submitUrl = contest && index
        ? `https://codeforces.com/gym/${encodeURIComponent(contest)}/submit?submittedProblemIndex=${encodeURIComponent(index)}`
        : 'https://codeforces.com/gyms';
      const statusUrl = contest
        ? `https://codeforces.com/gym/${encodeURIComponent(contest)}/my`
        : 'https://codeforces.com/gyms';
      return { statementUrl, submitUrl, statusUrl, contestId: contest, problemIndex: index };
    },
  },

  nowcoder: {
    id: 'nowcoder',
    label: '牛客竞赛',
    domains: ['ac.nowcoder.com', 'www.nowcoder.com'],
    hostPatterns: ['https://ac.nowcoder.com/*', 'https://www.nowcoder.com/*'],
    cookieDomains: ['nowcoder.com', '.nowcoder.com', 'ac.nowcoder.com', 'www.nowcoder.com'],
    sessionCookies: ['NOWCODERUID', 'NOWCODERCLINETID', 't', 'acw_tc'],
    loginUrl: 'https://ac.nowcoder.com/login',
    supportsOneClickSubmit: true,
    langHints: {
      cpp: ['C++20', 'C++17', 'C++14', 'C++11', 'C++(clang', 'C++', 'G++'],
      python: ['Python 3', 'Python3', 'PyPy 3', 'PyPy3', 'Python'],
    },
    resolveUrls(problemId, meta = {}) {
      const parsed = parseNowCoder(problemId, meta);
      let fallbackProblem = 'https://ac.nowcoder.com/acm/contest';
      let statusUrl = 'https://ac.nowcoder.com/acm/contest';
      if (parsed.kind === 'contest') {
        fallbackProblem = `https://ac.nowcoder.com/acm/contest/${encodeURIComponent(parsed.contest)}/${encodeURIComponent(parsed.index)}`;
        statusUrl = `https://ac.nowcoder.com/acm/contest/${encodeURIComponent(parsed.contest)}#submit/%7B%22onlyMyStatusFilter%22%3Atrue%7D`;
      } else if (parsed.kind === 'problem') {
        fallbackProblem = `https://ac.nowcoder.com/acm/problem/${encodeURIComponent(parsed.problemNo)}`;
        statusUrl = `https://ac.nowcoder.com/acm/problem/history/${encodeURIComponent(parsed.problemNo)}`;
      }
      const statementUrl = parsed.kind === 'unknown' ? safeOriginUrl(meta.url, this.domains) || fallbackProblem : fallbackProblem;
      return {
        statementUrl,
        submitUrl: statementUrl,
        statusUrl,
        contestId: parsed.contest || '',
        problemIndex: parsed.index || parsed.problemNo || '',
      };
    },
  },

  luogu: {
    id: 'luogu',
    label: '洛谷',
    domains: ['www.luogu.com.cn'],
    hostPatterns: ['https://www.luogu.com.cn/*'],
    cookieDomains: ['luogu.com.cn', '.luogu.com.cn', 'www.luogu.com.cn'],
    sessionCookies: ['__client_id', '_uid', 'C3VK'],
    loginUrl: 'https://www.luogu.com.cn/auth/login',
    supportsOneClickSubmit: true,
    langHints: {
      cpp: ['C++20', 'C++17', 'C++14 (GCC 9)', 'C++14', 'C++'],
      python: ['Python 3', 'PyPy 3', 'Python'],
    },
    resolveUrls(problemId, meta = {}) {
      const pid = String(problemId || '').trim().toUpperCase();
      const fallbackProblem = /^[A-Z]+\d+[A-Z0-9]*$/i.test(pid)
        ? `https://www.luogu.com.cn/problem/${encodeURIComponent(pid)}`
        : 'https://www.luogu.com.cn/problem/list';
      const statementUrl = safeOriginUrl(meta.url, this.domains) || fallbackProblem;
      const submitUrl = /^[A-Z]+\d+[A-Z0-9]*$/i.test(pid)
        ? `https://www.luogu.com.cn/problem/${encodeURIComponent(pid)}#submit`
        : statementUrl;
      const statusUrl = /^[A-Z]+\d+[A-Z0-9]*$/i.test(pid)
        ? `https://www.luogu.com.cn/record/list?pid=${encodeURIComponent(pid)}`
        : 'https://www.luogu.com.cn/record/list';
      return { statementUrl, submitUrl, statusUrl, contestId: String(meta.contestId || ''), problemIndex: pid };
    },
  },
};

export const ORIGIN_PLATFORM_IDS = Object.keys(ORIGIN_PLATFORMS);

export function getOriginPlatform(platform) {
  return ORIGIN_PLATFORMS[platform] || null;
}

/**
 * 解析任意平台的原站链接：
 * - 已知平台走专属解析器；
 * - 未来新增但尚未接入专属适配的平台，若题目本身带合法 https url，仍可降级内嵌原题页。
 */
export function resolveOriginUrls(platform, problemId, meta = {}) {
  const spec = getOriginPlatform(platform);
  if (spec) {
    return {
      ...spec.resolveUrls(problemId, meta),
      platform: spec.id,
      label: spec.label,
      domains: spec.domains,
      loginUrl: spec.loginUrl,
      supportsOneClickSubmit: spec.supportsOneClickSubmit,
    };
  }
  const fallback = safeOriginUrl(meta.url, null);
  let domain = null;
  try {
    if (fallback) domain = new URL(fallback).hostname;
  } catch {}
  return {
    platform: String(platform || ''),
    label: String(platform || '原站'),
    domains: domain ? [domain] : [],
    statementUrl: fallback,
    submitUrl: fallback,
    statusUrl: fallback,
    loginUrl: fallback,
    contestId: String(meta.contestId || ''),
    problemIndex: String(meta.index || problemId || ''),
    supportsOneClickSubmit: false,
  };
}

/** 汇总所有已注册平台的域名与 host pattern（供扩展对齐校验与文档生成使用）。 */
export function collectAllOriginDomains() {
  const domains = new Set();
  const hostPatterns = new Set();
  const cookieHostPatterns = new Set();
  for (const spec of Object.values(ORIGIN_PLATFORMS)) {
    for (const d of spec.domains) domains.add(d);
    for (const p of spec.hostPatterns) hostPatterns.add(p);
    for (const rawDomain of [...(spec.domains || []), ...(spec.cookieDomains || [])]) {
      const clean = String(rawDomain || '').replace(/^\./, '').trim().toLowerCase();
      if (!clean) continue;
      cookieHostPatterns.add(`https://${clean}/*`);
      cookieHostPatterns.add(`http://${clean}/*`);
    }
  }
  return {
    domains: [...domains].sort(),
    hostPatterns: [...hostPatterns].sort(),
    cookieHostPatterns: [...cookieHostPatterns].sort(),
  };
}

/** 检查 `lib/platforms.js` 中的所有公开平台是否都已在原站注册表登记。 */
export function findMissingOriginPlatforms() {
  return PLATFORMS.map((p) => p.id).filter((id) => !ORIGIN_PLATFORMS[id]);
}
