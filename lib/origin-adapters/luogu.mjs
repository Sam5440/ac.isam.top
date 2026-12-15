/**
 * 洛谷（www.luogu.com.cn）网页端平台适配器（通过薄原语扩展的 FETCH 能力执行）。
 */

import { detectBlockingChallenge, detectSubmitFormCaptcha, extractMetaContent, pickLanguageFromList } from './html-utils.mjs';

export const LUOGU_DEFAULT_LANGS = [
  { id: '27', label: 'C++20' },
  { id: '34', label: 'C++23' },
  { id: '12', label: 'C++17' },
  { id: '28', label: 'C++14 (GCC 9)' },
  { id: '11', label: 'C++14' },
  { id: '4', label: 'C++11' },
  { id: '3', label: 'C++98' },
  { id: '2', label: 'C' },
  { id: '7', label: 'Python 3' },
  { id: '25', label: 'PyPy 3' },
  { id: '33', label: 'Java 21' },
  { id: '8', label: 'Java 8' },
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
  19: 'Skipped',
  21: 'Hack Success',
  22: 'Hack Failure',
  23: 'Hack Skipped',
};

function pageContext(text) {
  const context = /<script\b[^>]*\bid=['"]lentille-context['"][^>]*>([\s\S]*?)<\/script>/i.exec(text)?.[1];
  try {
    return JSON.parse(context || text);
  } catch {
    return null;
  }
}

export function parseLuoguProblemPage(html) {
  const csrf = extractMetaContent(html, 'csrf-token');
  const context = pageContext(html);
  const problem = context?.data?.problem ?? context?.currentData?.problem;
  const loggedIn = context?.user === undefined ? Boolean(csrf) : Number(context.user?.uid) > 0;
  const allowed = problem?.acceptLanguages;
  const languages = Array.isArray(allowed)
    ? LUOGU_DEFAULT_LANGS.filter(({ id }) => allowed.some((value) => String(value) === id))
    : LUOGU_DEFAULT_LANGS;
  return { csrf, loggedIn, languages, pid: problem?.pid };
}

export function normalizeLuoguRecord(record) {
  const code = Number(record?.status ?? -1);
  const status = LUOGU_STATUS_TEXT[code] || '等待公布结果';
  const pending = !LUOGU_STATUS_TEXT[code] || code === 0 || code === 1;
  return {
    submissionId: record?.id != null ? String(record.id) : null,
    status,
    timeMs: record?.time != null ? Number(record.time) : null,
    memoryKb: record?.memory != null ? Number(record.memory) : null,
    final: !pending,
  };
}

function problemId(req) {
  const pid = String(req.problemId || req.problemIndex || '').trim().toUpperCase();
  return /^[A-Z]+\d+[A-Z0-9]*$/.test(pid) ? pid : null;
}

async function loadProblem(req, fetchImpl) {
  const pid = problemId(req);
  if (!pid) return { ok: false, error: '缺少有效的洛谷题号' };
  const url = `https://www.luogu.com.cn/problem/${pid}`;
  const response = await fetchImpl(url, { credentials: 'include', redirect: 'follow' });
  const html = await response.text();
  if (detectBlockingChallenge(html, response.status, response.headers) || detectSubmitFormCaptcha(html)) {
    return { ok: false, needUser: 'captcha', error: '洛谷需要安全验证，请在下方内嵌网页完成验证', url };
  }
  if (response.status === 401 || /\/(?:auth\/)?login\b/.test(response.url)) {
    return { ok: false, needUser: 'login', error: '尚未登录洛谷，请在下方内嵌网页中登录', url };
  }
  if (!response.ok) return { ok: false, error: `洛谷题面加载失败（HTTP ${response.status}）`, url };
  const parsed = parseLuoguProblemPage(html);
  if (parsed.pid && String(parsed.pid).toUpperCase() !== pid) {
    return { ok: false, error: '洛谷返回的题号与当前题目不一致，已停止提交', url };
  }
  return { ok: true, parsed, pid, url };
}

export const luoguAdapter = {
  id: 'luogu',

  async getLanguages(req, fetchImpl) {
    const page = await loadProblem(req, fetchImpl);
    if (!page.ok) return page;
    const { parsed } = page;
    return {
      ok: true,
      data: {
        languages: parsed.languages,
        loggedIn: parsed.loggedIn,
      },
    };
  },

  async submit(req, fetchImpl) {
    const page = await loadProblem(req, fetchImpl);
    if (!page.ok) return page;
    const { pid, parsed, url: pageUrl } = page;
    if (!parsed.csrf || !parsed.loggedIn) {
      return { ok: false, needUser: 'login', error: '未获取到洛谷 CSRF 令牌，请在下方内嵌页面登录后重试', url: pageUrl };
    }

    const chosen = pickLanguageFromList(parsed.languages, req.langId, req.siteLang, req.langHints);
    if (!chosen) return { ok: false, error: '该题不支持所选语言，请刷新语言列表后重新选择', url: pageUrl };
    const unknown = { ok: false, unconfirmed: true, error: '无法确认洛谷提交编号，请先查阅原站记录，避免重复提交', url: `https://www.luogu.com.cn/record/list?pid=${pid}` };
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
        lang: Number(chosen.id),
        enableO2: /^(?:C|Rust)/.test(chosen.label) ? 1 : 0,
        code: req.code,
      }),
    }).catch(() => null);

    if (!res) return unknown;
    const json = await res.json().catch(() => null);
    const message = String(json?.errorMessage || json?.message || '');
    if (res.status === 401 || /\/(?:auth\/)?login\b/.test(res.url) || /未登录|请登录/.test(message)) {
      return { ok: false, needUser: 'login', error: '尚未登录洛谷，请先在下方内嵌网页登录', url: pageUrl };
    }
    if (res.status === 403 || /验证码|captcha/i.test(message)) {
      return {
        ok: false,
        needUser: 'captcha',
        error: message || '洛谷需要人机验证，请在下方内嵌页面完成提交',
        url: pageUrl,
      };
    }
    const rid = String(json?.rid ?? json?.data?.rid ?? '');
    if (res.ok && /^[1-9]\d*$/.test(rid)) {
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

    if (res.status >= 500 || (res.ok && !message)) return unknown;
    return {
      ok: false,
      error: message || `洛谷提交失败（HTTP ${res.status}）`,
      url: pageUrl,
    };
  },

  async pollVerdict(req, fetchImpl) {
    if (!/^[1-9]\d*$/.test(req.submissionId)) return { ok: false, error: '缺少洛谷记录号' };
    const url = `https://www.luogu.com.cn/record/${encodeURIComponent(req.submissionId)}?_contentOnly=1`;
    const res = await fetchImpl(url, { credentials: 'include' });
    if (res.status === 401 || /\/(?:auth\/)?login\b/.test(res.url)) return { ok: false, needUser: 'login', error: '请登录洛谷后刷新评测记录' };
    const body = res.text ? await res.text() : JSON.stringify(await res.json());
    if (detectBlockingChallenge(body, res.status, res.headers)) return { ok: false, needUser: 'captcha', error: '请在洛谷完成安全验证后刷新评测记录' };
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const context = pageContext(body);
    const record = context?.data?.record ?? context?.currentData?.record;
    if (!record || String(record.id) !== String(req.submissionId)) return { ok: false, error: '暂未读取到对应的洛谷评测记录' };
    const pid = record.problem?.pid ?? record.pid;
    if (pid && problemId(req) && String(pid).toUpperCase() !== problemId(req)) return { ok: false, error: '洛谷评测记录与题目不匹配' };
    return {
      ok: true,
      data: {
        ...normalizeLuoguRecord(record),
        url: `https://www.luogu.com.cn/record/${encodeURIComponent(req.submissionId)}`,
      },
    };
  },
};
