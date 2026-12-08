/**
 * 洛谷（www.luogu.com.cn）平台适配器（GET_LANGS / SUBMIT / POLL_VERDICT）。
 */

import {
  detectCaptchaOrChallenge,
  extractMetaContent,
  pickLanguageFromList,
} from './html-utils.js';

// 洛谷官方常用语言编号（与 /fe/api/problem/submit/{pid} 保持一致）
export const LUOGU_DEFAULT_LANGS = [
  { id: '28', label: 'C++20 (GCC 13)' },
  { id: '27', label: 'C++17 (GCC 13)' },
  { id: '4', label: 'C++14 (GCC 9)' },
  { id: '3', label: 'C++11' },
  { id: '1', label: 'C' },
  { id: '7', label: 'Python 3' },
  { id: '25', label: 'PyPy 3' },
  { id: '8', label: 'Java 21' },
  { id: '15', label: 'Rust' },
  { id: '14', label: 'Go' },
];

export const LUOGU_STATUS_TEXT = {
  0: 'Waiting',
  1: 'Judging',
  2: 'Compile Error',
  3: 'Output Limit Exceeded',
  4: 'Memory Limit Exceeded',
  5: 'Time Limit Exceeded',
  6: 'Wrong Answer',
  7: 'Runtime Error',
  11: 'Unknown Error',
  12: 'Accepted',
  14: 'Unaccepted',
};

export function parseLuoguProblemPage(html) {
  const csrf = extractMetaContent(html, 'csrf-token');
  let loggedIn = null;
  let languages = LUOGU_DEFAULT_LANGS;

  const lentille = /<script\b[^>]*id="lentille-context"[^>]*>([\s\S]*?)<\/script>/i.exec(html)?.[1];
  if (lentille) {
    try {
      const ctx = JSON.parse(lentille);
      if (ctx?.user !== undefined) loggedIn = Boolean(ctx.user && ctx.user.uid);
      const acceptLangs = ctx?.data?.problem?.acceptLanguages;
      if (Array.isArray(acceptLangs) && acceptLangs.length) {
        const filtered = LUOGU_DEFAULT_LANGS.filter((l) => acceptLangs.includes(Number(l.id)));
        if (filtered.length) languages = filtered;
      }
    } catch {}
  }

  return { csrf, loggedIn: loggedIn ?? Boolean(csrf), languages };
}

export function normalizeLuoguRecord(record) {
  const code = Number(record?.status ?? 0);
  const status = LUOGU_STATUS_TEXT[code] || `状态 ${code}`;
  const pending = code === 0 || code === 1;
  return {
    submissionId: record?.id != null ? String(record.id) : null,
    status,
    timeMs: record?.time != null ? Number(record.time) : null,
    memoryKb: record?.memory != null ? Number(record.memory) : null,
    final: !pending,
  };
}

export const luoguAdapter = {
  id: 'luogu',

  async getLanguages(req, fetchImpl = fetch) {
    const pid = String(req.problemIndex || req.problemId || '').toUpperCase();
    const url = req.statementUrl || `https://www.luogu.com.cn/problem/${encodeURIComponent(pid)}`;
    const res = await fetchImpl(url, { credentials: 'include', redirect: 'follow' });
    const html = await res.text();
    if (detectCaptchaOrChallenge(html, res.status, res.headers)) {
      return { ok: false, needUser: 'captcha', error: '洛谷需要安全验证，请在下方内嵌页面完成验证', url };
    }
    const parsed = parseLuoguProblemPage(html);
    return {
      ok: true,
      data: {
        languages: parsed.languages,
        loggedIn: parsed.loggedIn,
      },
    };
  },

  async submit(req, fetchImpl = fetch) {
    const pid = String(req.problemIndex || req.problemId || '').toUpperCase();
    const pageUrl = req.statementUrl || `https://www.luogu.com.cn/problem/${encodeURIComponent(pid)}`;

    const pageRes = await fetchImpl(pageUrl, { credentials: 'include', redirect: 'follow' });
    const html = await pageRes.text();
    if (detectCaptchaOrChallenge(html, pageRes.status, pageRes.headers)) {
      return { ok: false, needUser: 'captcha', error: '洛谷需要安全验证，请在下方内嵌网页完成验证', url: pageUrl };
    }
    const parsed = parseLuoguProblemPage(html);
    if (!parsed.csrf) {
      return { ok: false, needUser: 'login', error: '未获取到洛谷 CSRF 令牌，请在下方内嵌页面登录后重试', url: pageUrl };
    }

    const chosen = pickLanguageFromList(parsed.languages, req.langId, req.siteLang, req.langHints);
    const submitUrl = `https://www.luogu.com.cn/fe/api/problem/submit/${encodeURIComponent(pid)}`;
    const res = await fetchImpl(submitUrl, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': parsed.csrf,
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({
        lang: Number(chosen?.id || 28),
        enableO2: 1,
        code: req.code,
      }),
    });

    const json = await res.json().catch(() => null);
    if (res.status === 401 || /未登录|请登录/.test(String(json?.errorMessage || ''))) {
      return { ok: false, needUser: 'login', error: '尚未登录洛谷，请先在下方内嵌网页登录', url: pageUrl };
    }
    if (res.status === 403 || /验证码|captcha/i.test(String(json?.errorMessage || ''))) {
      return { ok: false, needUser: 'captcha', error: json?.errorMessage || '洛谷需要人机验证，请在下方内嵌页面完成提交', url: pageUrl };
    }
    if (res.ok && json?.rid != null) {
      const rid = String(json.rid);
      return {
        ok: true,
        data: {
          submissionId: rid,
          status: 'Waiting',
          final: false,
          url: `https://www.luogu.com.cn/record/${rid}`,
        },
      };
    }

    return {
      ok: false,
      error: json?.errorMessage || `洛谷提交失败（HTTP ${res.status}）`,
      url: pageUrl,
    };
  },

  async pollVerdict(req, fetchImpl = fetch) {
    if (!req.submissionId) return { ok: false, error: '缺少洛谷记录号' };
    const url = `https://www.luogu.com.cn/record/${encodeURIComponent(req.submissionId)}?_contentOnly=1`;
    const res = await fetchImpl(url, { credentials: 'include' });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const json = await res.json().catch(() => null);
    const record = json?.currentData?.record;
    if (!record) return { ok: false, error: '暂未读取到洛谷评测记录' };
    return {
      ok: true,
      data: {
        ...normalizeLuoguRecord(record),
        url: `https://www.luogu.com.cn/record/${encodeURIComponent(req.submissionId)}`,
      },
    };
  },
};
