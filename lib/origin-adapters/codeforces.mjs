/**
 * Codeforces 与 CF Gym 网页端共用适配器（通过薄原语扩展的 FETCH 能力执行）。
 */

import {
  detectCaptchaOrChallenge,
  extractHiddenInputs,
  extractMetaContent,
  extractSelectOptions,
  pickLanguageFromList,
  stripTags,
} from './html-utils.mjs';

export function parseCodeforcesSubmitPage(html) {
  const hidden = extractHiddenInputs(html);
  const csrf =
    hidden.csrf_token ||
    extractMetaContent(html, 'X-Csrf-Token') ||
    /data-csrf=['"]([^'"]+)['"]/i.exec(html)?.[1] ||
    null;
  const languages = extractSelectOptions(html, 'programTypeId');
  const handle =
    /handle\s*=\s*"([^"]+)"/.exec(html)?.[1] || /\/profile\/([A-Za-z0-9_.-]+)"/.exec(html)?.[1] || null;
  const loggedIn = Boolean(csrf && (languages.length > 0 || handle));
  return { csrf, hidden, languages, handle, loggedIn };
}

export function parseCodeforcesStatusTable(html, submissionId = null) {
  const rowRe = /<tr\b[^>]*data-submission-id="(\d+)"[^>]*>([\s\S]*?)<\/tr>/gi;
  let m;
  while ((m = rowRe.exec(html))) {
    const rid = m[1];
    if (submissionId && String(rid) !== String(submissionId)) continue;
    const body = m[2];
    const waiting = /waiting="true"/i.test(body);
    const verdictMatch = /<span\b[^>]*class="[^"]*submissionVerdictWrapper[^"]*"[^>]*>([\s\S]*?)<\/span>/i.exec(body);
    const status = verdictMatch ? stripTags(verdictMatch[1]) : waiting ? 'Running' : 'Unknown';
    const timeMatch = /(\d+)\s*ms/i.exec(body);
    const memMatch = /(\d+)\s*KB/i.exec(body);
    return {
      submissionId: rid,
      status,
      timeMs: timeMatch ? Number(timeMatch[1]) : null,
      memoryKb: memMatch ? Number(memMatch[1]) : null,
      final: !waiting && !/in queue|running|testing|judging/i.test(status),
    };
  }
  return null;
}

function buildCodeforcesAdapter(platformId) {
  const isGym = platformId === 'cf-gyms';
  const basePath = isGym ? 'gym' : 'contest';

  return {
    id: platformId,

    async getLanguages(req, fetchImpl) {
      const submitUrl =
        req.submitUrl ||
        `https://codeforces.com/${basePath}/${encodeURIComponent(req.contestId)}/submit?submittedProblemIndex=${encodeURIComponent(req.problemIndex || '')}`;
      const res = await fetchImpl(submitUrl, { credentials: 'include', redirect: 'follow' });
      const html = await res.text();
      if (detectCaptchaOrChallenge(html, res.status, res.headers)) {
        return {
          ok: false,
          needUser: 'captcha',
          error: 'Codeforces 触发 Cloudflare 人机验证，请先在下方内嵌网页完成验证',
          url: submitUrl,
        };
      }
      if (/\/enter\b/.test(res.url)) {
        return { ok: false, needUser: 'login', error: '尚未登录 Codeforces，请在下方内嵌网页登录后重试', url: res.url };
      }
      const parsed = parseCodeforcesSubmitPage(html);
      return {
        ok: true,
        data: {
          languages: parsed.languages,
          loggedIn: parsed.loggedIn,
        },
      };
    },

    async submit(req, fetchImpl) {
      const contestId = req.contestId;
      const problemIndex = req.problemIndex || '';
      const submitUrl =
        req.submitUrl ||
        `https://codeforces.com/${basePath}/${encodeURIComponent(contestId)}/submit?submittedProblemIndex=${encodeURIComponent(problemIndex)}`;

      const pageRes = await fetchImpl(submitUrl, { credentials: 'include', redirect: 'follow' });
      const html = await pageRes.text();
      if (detectCaptchaOrChallenge(html, pageRes.status, pageRes.headers)) {
        return {
          ok: false,
          needUser: 'captcha',
          error: 'Codeforces 当前需要 Cloudflare 人机验证，请在下方内嵌提交页完成验证后提交',
          url: submitUrl,
        };
      }
      if (/\/enter\b/.test(pageRes.url)) {
        return { ok: false, needUser: 'login', error: '尚未登录 Codeforces，请在下方内嵌网页登录', url: pageRes.url };
      }

      const parsed = parseCodeforcesSubmitPage(html);
      if (!parsed.csrf) {
        return {
          ok: false,
          needUser: 'login',
          error: '未获取到 Codeforces CSRF 令牌，请确认已登录（Gym 需先进入虚拟参赛/练习）',
          url: submitUrl,
        };
      }

      const chosen = pickLanguageFromList(parsed.languages, req.langId, req.siteLang, req.langHints);
      if (!chosen) {
        return { ok: false, error: '未解析到 Codeforces 提交语言列表', url: submitUrl };
      }

      const form = new URLSearchParams();
      form.set('csrf_token', parsed.csrf);
      form.set('action', 'submitSolutionFormSubmitted');
      form.set('submittedProblemIndex', problemIndex);
      form.set('programTypeId', String(chosen.id));
      form.set('source', req.code);
      form.set('tabSize', '4');
      if (parsed.hidden.ftaa) form.set('ftaa', parsed.hidden.ftaa);
      if (parsed.hidden.bfaa) form.set('bfaa', parsed.hidden.bfaa);
      if (parsed.hidden._tta) form.set('_tta', parsed.hidden._tta);

      const postUrl = `https://codeforces.com/${basePath}/${encodeURIComponent(contestId)}/submit?csrf_token=${encodeURIComponent(parsed.csrf)}`;
      const submitRes = await fetchImpl(postUrl, {
        method: 'POST',
        credentials: 'include',
        redirect: 'follow',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      });
      const outHtml = await submitRes.text();
      if (detectCaptchaOrChallenge(outHtml, submitRes.status, submitRes.headers)) {
        return {
          ok: false,
          needUser: 'captcha',
          error: 'Codeforces 提交触发 Cloudflare 验证，请在下方内嵌页面完成提交',
          url: submitUrl,
        };
      }

      const errMatch = /<span\b[^>]*class="[^"]*error[^"]*"[^>]*>([\s\S]*?)<\/span>/i.exec(outHtml);
      if (errMatch && stripTags(errMatch[1])) {
        return { ok: false, error: stripTags(errMatch[1]), url: submitUrl };
      }

      const latest = parseCodeforcesStatusTable(outHtml);
      if (/\/my\b|\/status\b/.test(submitRes.url) || latest) {
        return {
          ok: true,
          data: {
            submissionId: latest?.submissionId || null,
            status: latest?.status || 'In queue',
            final: Boolean(latest?.final),
            url: submitRes.url || `https://codeforces.com/${basePath}/${contestId}/my`,
          },
        };
      }

      return {
        ok: false,
        error: 'Codeforces 未返回提交记录（可能重复提交相同代码或未完成验证），可在下方内嵌页面核对',
        url: submitUrl,
      };
    },

    async pollVerdict(req, fetchImpl) {
      const statusUrl = req.statusUrl || `https://codeforces.com/${basePath}/${encodeURIComponent(req.contestId)}/my`;
      const res = await fetchImpl(statusUrl, { credentials: 'include', redirect: 'follow' });
      if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
      const html = await res.text();
      if (detectCaptchaOrChallenge(html, res.status, res.headers)) {
        return { ok: false, needUser: 'captcha', error: '查询状态触发验证' };
      }
      const hit = parseCodeforcesStatusTable(html, req.submissionId);
      if (!hit) return { ok: false, error: '暂未在提交记录中找到对应提交' };
      return { ok: true, data: { ...hit, url: statusUrl } };
    },
  };
}

export const codeforcesAdapter = buildCodeforcesAdapter('codeforces');
export const cfGymsAdapter = buildCodeforcesAdapter('cf-gyms');
