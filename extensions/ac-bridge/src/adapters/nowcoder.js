/**
 * 牛客竞赛（ac.nowcoder.com）平台适配器（GET_LANGS / SUBMIT / POLL_VERDICT）。
 *
 * 牛客竞赛页面把题目信息、语言列表、questionId/tagId/selfType 注入在
 * window.pageInfo / window.problemInfo 内，同时也直接内建编辑器：
 * - GET_LANGS：优先解析原题页语言列表，若页面动态渲染则提供牛客标准语言表兜底；
 * - SUBMIT：优先调用牛客标准提交接口（/nccommon/submit_cd），若当前题型需要前端动态签名，
 *   自动交由 background 回退到内嵌 iframe 的实时提交动作（不离开当前界面）。
 */

import { detectCaptchaOrChallenge, pickLanguageFromList } from './html-utils.js';

export const NOWCODER_DEFAULT_LANGS = [
  { id: '2', label: 'C++ (G++ 9.3 / C++17)' },
  { id: '1', label: 'C (GCC)' },
  { id: '4', label: 'Java' },
  { id: '11', label: 'Python 3' },
  { id: '29', label: 'PyPy 3' },
  { id: '33', label: 'C++ 20 (G++)' },
  { id: '34', label: 'Rust' },
  { id: '17', label: 'Go' },
];

export function parseNowCoderPageInfo(html) {
  const questionId =
    /questionId\s*[:=]\s*['"]?(\d+)['"]?/i.exec(html)?.[1] ||
    /data-question-id=['"](\d+)['"]/i.exec(html)?.[1] ||
    null;
  const tagId = /tagId\s*[:=]\s*['"]?(\d+)['"]?/i.exec(html)?.[1] || '4';
  const selfType = /selfType\s*[:=]\s*['"]?(\d+)['"]?/i.exec(html)?.[1] || '2';
  const contestId = /contestId\s*[:=]\s*['"]?(\d+)['"]?/i.exec(html)?.[1] || null;
  const token =
    /token\s*[:=]\s*['"]([A-Za-z0-9_-]{8,})['"]/i.exec(html)?.[1] ||
    /csrfToken['"]?\s*[:=]\s*['"]([^'"]+)['"]/i.exec(html)?.[1] ||
    '';

  const languages = [];
  const langBlock = /languageList\s*[:=]\s*(\[[\s\S]*?\])\s*[,;\n]/i.exec(html)?.[1];
  if (langBlock) {
    const itemRe = /\{[^{}]*(?:id|language|value)\s*:\s*['"]?(\d+)['"]?[^{}]*(?:name|label|languageName)\s*:\s*['"]([^'"]+)['"][^{}]*\}/gi;
    let m;
    while ((m = itemRe.exec(langBlock))) {
      languages.push({ id: m[1], label: m[2] });
    }
  }

  const loggedIn = !/isLogin\s*[:=]\s*false/i.test(html) && !/"isLogin"\s*:\s*false/i.test(html);
  return {
    questionId,
    tagId,
    selfType,
    contestId,
    token,
    languages: languages.length ? languages : NOWCODER_DEFAULT_LANGS,
    loggedIn,
  };
}

export function normalizeNowCoderJudgeStatus(data) {
  const statusDesc = data?.judgeReplyDesc || data?.statusMessage || data?.statusDesc || '';
  const statusCode = Number(data?.status ?? data?.judgeReply ?? -1);
  // 牛客 status：0/1/2/3/11 等常为等待或判题中，5 为答案正确
  const finished =
    Boolean(data?.finished) ||
    statusCode === 5 ||
    /答案正确|答案错误|运行超时|内存超限|段错误|编译错误|浮点错误|输出超限|格式错误|AC|WA|TLE|MLE|RE|CE/i.test(
      statusDesc,
    );
  return {
    status: statusDesc || (statusCode === 5 ? '答案正确' : finished ? `状态 ${statusCode}` : '评测中…'),
    timeMs: data?.timeConsumption != null ? Number(data.timeConsumption) : null,
    memoryKb: data?.memoryConsumption != null ? Number(data.memoryConsumption) : null,
    final: finished,
  };
}

export const nowcoderAdapter = {
  id: 'nowcoder',

  async getLanguages(req, fetchImpl = fetch) {
    const url = req.statementUrl || req.submitUrl;
    if (!url) return { ok: true, data: { languages: NOWCODER_DEFAULT_LANGS, loggedIn: true } };
    const res = await fetchImpl(url, { credentials: 'include', redirect: 'follow' });
    const html = await res.text();
    if (detectCaptchaOrChallenge(html, res.status, res.headers)) {
      return { ok: false, needUser: 'captcha', error: '牛客需要安全验证，请在下方内嵌页面完成验证', url };
    }
    const parsed = parseNowCoderPageInfo(html);
    return {
      ok: true,
      data: {
        languages: parsed.languages,
        loggedIn: parsed.loggedIn,
      },
    };
  },

  async submit(req, fetchImpl = fetch, helpers = {}) {
    const pageUrl = req.statementUrl || req.submitUrl;
    const pageRes = await fetchImpl(pageUrl, { credentials: 'include', redirect: 'follow' });
    const html = await pageRes.text();
    if (detectCaptchaOrChallenge(html, pageRes.status, pageRes.headers)) {
      return { ok: false, needUser: 'captcha', error: '牛客触发安全验证，请在下方内嵌网页完成验证后提交', url: pageUrl };
    }
    const parsed = parseNowCoderPageInfo(html);
    if (!parsed.loggedIn) {
      return { ok: false, needUser: 'login', error: '尚未登录牛客，请直接在下方内嵌页面点击登录', url: pageUrl };
    }

    const chosen = pickLanguageFromList(parsed.languages, req.langId, req.siteLang, req.langHints);

    // 路径 1：直接调用牛客提交 API（具备 questionId 时最快）
    if (parsed.questionId) {
      const form = new URLSearchParams();
      form.set('questionId', parsed.questionId);
      form.set('content', req.code);
      form.set('language', String(chosen?.id || '2'));
      form.set('tagId', parsed.tagId);
      form.set('selfType', parsed.selfType);
      if (parsed.contestId || req.contestId) {
        form.set('contestId', String(parsed.contestId || req.contestId));
      }

      const apiUrl = parsed.token
        ? `https://ac.nowcoder.com/nccommon/submit_cd?token=${encodeURIComponent(parsed.token)}`
        : 'https://ac.nowcoder.com/nccommon/submit_cd';

      try {
        const res = await fetchImpl(apiUrl, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: form.toString(),
        });
        const json = await res.json().catch(() => null);
        if (json && (json.code === 0 || json.status === 0)) {
          const submissionId = String(json.data?.submissionId || json.data?.id || json.data || '');
          return {
            ok: true,
            data: {
              submissionId: submissionId || null,
              status: '已提交，评测中…',
              final: false,
              url: req.statusUrl || pageUrl,
            },
          };
        }
        if (json && /登录|login|未登录/i.test(String(json.msg || ''))) {
          return { ok: false, needUser: 'login', error: json.msg || '尚未登录牛客', url: pageUrl };
        }
      } catch {
        // 回退到实时内嵌页提交
      }
    }

    // 路径 2：若牛客页面由 SPA 动态注入状态，直接驱动已内嵌的原站 iframe 填码并触发提交按钮
    if (typeof helpers.submitInFrame === 'function') {
      const inFrame = await helpers.submitInFrame({
        code: req.code,
        langId: chosen?.id || req.langId,
        langLabel: chosen?.label || '',
        siteLang: req.siteLang,
        langHints: req.langHints,
      });
      if (inFrame?.ok) {
        return {
          ok: true,
          data: {
            submissionId: inFrame.submissionId || null,
            status: '已通过内嵌原站页面提交，等待评测…',
            final: false,
            url: req.statusUrl || pageUrl,
          },
        };
      }
    }

    return {
      ok: false,
      error: '牛客接口需要页面实时上下文，请点击「填码进原站」后在下方原站网页点提交，或等待原站网页加载完毕后重试',
      url: pageUrl,
    };
  },

  async pollVerdict(req, fetchImpl = fetch) {
    if (!req.submissionId) return { ok: false, error: '缺少牛客提交编号' };
    const url = `https://ac.nowcoder.com/nccommon/status?submissionId=${encodeURIComponent(req.submissionId)}`;
    const res = await fetchImpl(url, { credentials: 'include' });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const json = await res.json().catch(() => null);
    const data = json?.data || json;
    if (!data) return { ok: false, error: '牛客状态返回为空' };
    return {
      ok: true,
      data: {
        submissionId: String(req.submissionId),
        ...normalizeNowCoderJudgeStatus(data),
        url: req.statusUrl || `https://ac.nowcoder.com/acm/contest/view-submission?submissionId=${encodeURIComponent(req.submissionId)}`,
      },
    };
  },
};
