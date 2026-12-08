/**
 * AtCoder 平台适配器（GET_LANGS / SUBMIT / POLL_VERDICT）。
 */

import {
  detectBlockingChallenge,
  detectCaptchaOrChallenge,
  detectSubmitFormCaptcha,
  extractHiddenInputs,
  extractSelectOptions,
  pickLanguageFromList,
  stripTags,
} from './html-utils.js';

export function parseAtCoderSubmitPage(html) {
  const hidden = extractHiddenInputs(html);
  const csrf = hidden.csrf_token || /var\s+csrfToken\s*=\s*"([^"]+)"/.exec(html)?.[1] || null;
  const languages = extractSelectOptions(html, 'data.LanguageId');
  const loggedIn = !/\/login\b/.test(html) || Boolean(csrf && languages.length);
  const hasTurnstile = detectCaptchaOrChallenge(html);
  const hasFormCaptcha = Boolean(detectSubmitFormCaptcha(html, 'submit'));
  return { csrf, languages, loggedIn, hasTurnstile, hasFormCaptcha };
}

export function parseAtCoderSubmissionsMe(html, submissionId = null) {
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let m;
  while ((m = rowRe.exec(html))) {
    const row = m[1];
    const idMatch = /\/submissions\/(\d+)/.exec(row);
    if (!idMatch) continue;
    const rid = idMatch[1];
    if (submissionId && String(rid) !== String(submissionId)) continue;

    const statusMatch = /<span\b[^>]*class="[^"]*label[^"]*"[^>]*>([\s\S]*?)<\/span>/i.exec(row);
    const status = statusMatch ? stripTags(statusMatch[1]) : 'WJ';
    const timeMatch = /(\d+)\s*ms/i.exec(row);
    const memMatch = /(\d+)\s*KB/i.exec(row);
    const pending = /^(WJ|WR|\d+\/\d+)$/i.test(status) || /waiting|judging/i.test(status);
    return {
      submissionId: rid,
      status,
      timeMs: timeMatch ? Number(timeMatch[1]) : null,
      memoryKb: memMatch ? Number(memMatch[1]) : null,
      final: !pending,
    };
  }
  return null;
}

export const atcoderAdapter = {
  id: 'atcoder',

  async getLanguages(req, fetchImpl = fetch) {
    const submitUrl = req.submitUrl || `https://atcoder.jp/contests/${req.contestId}/submit?taskScreenName=${req.problemIndex}`;
    const res = await fetchImpl(submitUrl, { credentials: 'include', redirect: 'follow' });
    const html = await res.text();
    if (/\/login\b/.test(res.url)) {
      return { ok: false, needUser: 'login', error: '尚未登录 AtCoder，请在下方内嵌网页登录后重试', url: res.url };
    }
    const parsed = parseAtCoderSubmitPage(html);
    if (parsed.hasTurnstile && !parsed.languages.length) {
      return { ok: false, needUser: 'captcha', error: 'AtCoder 触发人机验证，请在下方内嵌页面完成验证', url: submitUrl };
    }
    return {
      ok: true,
      data: {
        languages: parsed.languages,
        loggedIn: parsed.loggedIn,
      },
    };
  },

  async submit(req, fetchImpl = fetch, helpers = {}) {
    const contestId = req.contestId;
    const taskName = req.problemIndex || req.problemId;
    const submitUrl = req.submitUrl || `https://atcoder.jp/contests/${contestId}/submit?taskScreenName=${encodeURIComponent(taskName)}`;
    const postUrl = `https://atcoder.jp/contests/${encodeURIComponent(contestId)}/submit`;
    const requireSubmitPath = `/contests/${contestId}/submit`;

    const pageRes = await fetchImpl(submitUrl, { credentials: 'include', redirect: 'follow' });
    const html = await pageRes.text();
    if (/\/login\b/.test(pageRes.url)) {
      return { ok: false, needUser: 'login', error: '尚未登录 AtCoder，请在下方内嵌网页中登录后再试', url: pageRes.url };
    }
    if (detectBlockingChallenge(html, pageRes.status, pageRes.headers)) {
      return { ok: false, needUser: 'captcha', error: 'AtCoder 触发人机验证拦截，请在下方内嵌页面完成验证后再提交', url: submitUrl };
    }

    const parsed = parseAtCoderSubmitPage(html);
    if (!parsed.csrf) {
      if (parsed.hasTurnstile) {
        return { ok: false, needUser: 'captcha', error: 'AtCoder 提交页需要人机验证，请在下方内嵌页面完成验证后再试', url: submitUrl };
      }
      return { ok: false, needUser: 'login', error: '未能从 AtCoder 获取 CSRF 令牌，请确认已登录并报名该比赛', url: submitUrl };
    }

    const chosen = pickLanguageFromList(parsed.languages, req.langId, req.siteLang, req.langHints);
    if (!chosen) {
      return { ok: false, error: '未能解析 AtCoder 提交语言列表', url: submitUrl };
    }

    const trySubmitInVerifiedFrame = async () => {
      if (typeof helpers.submitInFrame !== 'function') return null;
      const inFrame = await helpers.submitInFrame({
        code: req.code,
        langId: chosen.id,
        langLabel: chosen.label,
        problemIndex: taskName,
        siteLang: req.siteLang,
        langHints: req.langHints,
        requireSubmitPath,
      });
      if (inFrame?.ok && inFrame?.submitted) {
        return {
          ok: true,
          data: {
            submissionId: null,
            status: '已通过内嵌 AtCoder 页面提交，等待评测…',
            final: false,
            url: `https://atcoder.jp/contests/${contestId}/submissions/me`,
          },
        };
      }
      if (inFrame?.needUser === 'captcha') {
        return {
          ok: false,
          needUser: 'captcha',
          filled: Boolean(inFrame.filled),
          error: inFrame.error || '已填入代码，但 AtCoder 尚需完成人机验证，请在下方内嵌提交页完成验证后提交',
          url: submitUrl,
        };
      }
      return null;
    };

    // 仅当提交表单自身确实包含人机验证组件时才走内嵌已验证表单通道（绝不绕过验证码）；
    // 若仅是页面页头/登录框加载了 Turnstile 脚本而提交表单无验证组件，直接 POST 提交不误拦。
    if (parsed.hasFormCaptcha) {
      const frameRes = await trySubmitInVerifiedFrame();
      if (frameRes) return frameRes;
      return {
        ok: false,
        needUser: 'captcha',
        error: 'AtCoder 提交表单包含人机验证，请在下方内嵌提交页完成验证后直接提交或再点一次「一键提交」',
        url: submitUrl,
      };
    }

    const form = new URLSearchParams();
    form.set('data.TaskScreenName', taskName);
    form.set('data.LanguageId', String(chosen.id));
    form.set('sourceCode', req.code);
    form.set('csrf_token', parsed.csrf);

    const submitRes = await fetchImpl(postUrl, {
      method: 'POST',
      credentials: 'include',
      redirect: 'follow',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    const outHtml = await submitRes.text();
    if (/\/login\b/.test(submitRes.url)) {
      return { ok: false, needUser: 'login', error: 'AtCoder 登录已过期，请在下方内嵌页面重新登录', url: submitRes.url };
    }

    // 优先判断提交是否已跳转至个人提交记录页，避免全局模板脚本触发误报
    const latest = parseAtCoderSubmissionsMe(outHtml);
    if (/\/submissions\/me/.test(submitRes.url) || latest) {
      return {
        ok: true,
        data: {
          submissionId: latest?.submissionId || null,
          status: latest?.status || 'WJ',
          final: Boolean(latest?.final),
          url: submitRes.url || `https://atcoder.jp/contests/${contestId}/submissions/me`,
        },
      };
    }

    const alertMatch = /<div\b[^>]*class="[^"]*alert-danger[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(outHtml);
    const alertText = alertMatch ? stripTags(alertMatch[1]) : '';
    const postNeedsCaptcha =
      Boolean(detectBlockingChallenge(outHtml, submitRes.status, submitRes.headers)) ||
      Boolean(detectSubmitFormCaptcha(outHtml, 'submit')) ||
      /captcha|turnstile|human|robot|認証|検証/i.test(alertText);
    if (postNeedsCaptcha) {
      const frameRes = await trySubmitInVerifiedFrame();
      if (frameRes) return frameRes;
      return {
        ok: false,
        needUser: 'captcha',
        error: alertText || 'AtCoder 提交需要人机验证，请在下方内嵌提交页完成验证后提交',
        url: submitUrl,
      };
    }

    return {
      ok: false,
      error: alertText || 'AtCoder 提交未跳转至记录页，请检查代码长度或比赛状态',
      url: submitUrl,
    };
  },

  async pollVerdict(req, fetchImpl = fetch) {
    const statusUrl = req.statusUrl || `https://atcoder.jp/contests/${req.contestId}/submissions/me`;
    const res = await fetchImpl(statusUrl, { credentials: 'include', redirect: 'follow' });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const html = await res.text();
    const hit = parseAtCoderSubmissionsMe(html, req.submissionId);
    if (!hit) return { ok: false, error: '暂未在提交记录中找到对应提交' };
    return { ok: true, data: { ...hit, url: statusUrl } };
  },
};
