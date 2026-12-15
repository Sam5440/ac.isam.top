/**
 * AtCoder 网页端平台适配器（通过薄原语扩展的 FETCH / FILL_FRAME 能力执行）。
 */

import {
  detectBlockingChallenge,
  detectCaptchaOrChallenge,
  detectSubmitFormCaptcha,
  extractHiddenInputs,
  extractSelectOptions,
  pickLanguageFromList,
  stripTags,
} from './html-utils.mjs';

export function parseAtCoderSubmitPage(html, taskName) {
  const hidden = extractHiddenInputs(html);
  const csrf = hidden.csrf_token || /\bcsrfToken\s*=\s*['"]([^'"]+)['"]/.exec(html)?.[1] || null;
  const taskLanguages = [...html.matchAll(/<(?:div|select)\b[^>]*\bid=['"]select-lang-([\w-]+)['"][^>]*>[\s\S]*?<\/select>/gi)];
  const form = taskName && taskLanguages.length ? taskLanguages.find((match) => match[1] === taskName)?.[0] || '' : html;
  const languages = extractSelectOptions(form, taskName && taskLanguages.length ? null : 'data.LanguageId');
  const tasks = extractSelectOptions(html, 'data.TaskScreenName');
  const loggedIn = !/\/login\b/.test(html) || Boolean(csrf && languages.length);
  const hasTurnstile = detectCaptchaOrChallenge(html);
  const hasFormCaptcha = Boolean(detectSubmitFormCaptcha(html, 'submit'));
  return { csrf, languages, tasks, loggedIn, hasTurnstile, hasFormCaptcha };
}

function submissions(html, contestId) {
  const records = [];
  for (const match of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const row = match[1];
    const detail = /\/contests\/([\w-]+)\/submissions\/([1-9]\d*)\b/.exec(row);
    if (!detail || (contestId && detail[1] !== contestId)) continue;
    const task = /\/tasks\/([\w-]+)/.exec(row)?.[1];
    const statusMatch = /<span\b[^>]*class=['"][^'"]*\blabel\b[^'"]*['"][^>]*>([\s\S]*?)<\/span>/i.exec(row);
    const status = stripTags(statusMatch?.[1]) || 'WJ';
    const timeMatch = /(\d+)\s*ms/i.exec(row);
    const memMatch = /(\d+)\s*KB/i.exec(row);
    records.push({
      task,
      submissionId: detail[2],
      status,
      timeMs: timeMatch ? Number(timeMatch[1]) : null,
      memoryKb: memMatch ? Number(memMatch[1]) : null,
      final: /^(AC|WA|RE|CE|TLE|MLE|OLE|IE|PE|REJECTED|ACCEPTED)$/i.test(status),
    });
  }
  return records;
}

export function parseAtCoderSubmissionsMe(html, submissionId = null, contestId, taskName) {
  const item = submissions(html, contestId).find((entry) =>
    (!submissionId || entry.submissionId === String(submissionId)) && (!taskName || entry.task === taskName));
  if (!item) return null;
  const { task, ...result } = item;
  return result;
}

function atCoderTarget(req) {
  const contestId = String(req.contestId || '');
  const taskName = String(req.problemId?.includes('_') ? req.problemId : (req.problemIndex || req.problemId || ''));
  if (!/^[\w-]+$/.test(contestId) || !/^[\w-]+$/.test(taskName)) return null;
  const base = `https://atcoder.jp/contests/${contestId}`;
  return { contestId, taskName, submitUrl: `${base}/submit?taskScreenName=${taskName}`, postUrl: `${base}/submit`, mine: `${base}/submissions/me`, detail: `${base}/submissions/` };
}

function readError(res, html) {
  if (res.status === 401 || /\/login\b/.test(res.url)) return { ok: false, needUser: 'login', error: '请在下方内嵌网页登录 AtCoder', url: res.url };
  if (detectBlockingChallenge(html, res.status, res.headers)) return { ok: false, needUser: 'captcha', error: '请在下方内嵌网页完成 AtCoder 验证', url: res.url };
  if (!res.ok) return { ok: false, error: `AtCoder 请求失败（HTTP ${res.status}）`, url: res.url };
  return null;
}

async function readMine(target, fetchImpl) {
  const response = await fetchImpl(target.mine, { credentials: 'include', redirect: 'follow' });
  const html = await response.text();
  const error = readError(response, html);
  if (error) return error;
  const records = submissions(html, target.contestId);
  if (!records.length && !/<tbody\b|no submissions|提出履歴がありません|提出はありません/i.test(html)) {
    return { ok: false, error: '无法读取 AtCoder 提交记录，请在原站核对登录与比赛状态', url: target.mine };
  }
  return { ok: true, records };
}

export const atcoderAdapter = {
  id: 'atcoder',

  async getLanguages(req, fetchImpl) {
    const target = atCoderTarget(req);
    if (!target) return { ok: false, error: '缺少有效的 AtCoder 比赛编号或题号' };
    const { submitUrl, taskName } = target;
    const res = await fetchImpl(submitUrl, { credentials: 'include', redirect: 'follow' });
    const html = await res.text();
    const error = readError(res, html);
    if (error) return error;
    const parsed = parseAtCoderSubmitPage(html, taskName);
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

  async submit(req, fetchImpl, helpers = {}) {
    const target = atCoderTarget(req);
    if (!target) return { ok: false, error: '缺少有效的 AtCoder 比赛编号或题号' };
    const { contestId, taskName, submitUrl, postUrl, mine } = target;
    const requireSubmitPath = `/contests/${contestId}/submit`;

    const pageRes = await fetchImpl(submitUrl, { credentials: 'include', redirect: 'follow' });
    const html = await pageRes.text();
    const pageError = readError(pageRes, html);
    if (pageError) return pageError;

    const parsed = parseAtCoderSubmitPage(html, taskName);
    if (parsed.tasks.length && !parsed.tasks.some((option) => option.id === taskName)) {
      return { ok: false, error: '当前 AtCoder 提交页不包含此题，已停止提交', url: submitUrl };
    }
    if (!parsed.csrf) {
      if (parsed.hasTurnstile) {
        return {
          ok: false,
          needUser: 'captcha',
          error: 'AtCoder 提交页需要人机验证，请在下方内嵌页面完成验证后再试',
          url: submitUrl,
        };
      }
      return {
        ok: false,
        needUser: 'login',
        error: '未能从 AtCoder 获取 CSRF 令牌，请确认已登录并报名该比赛',
        url: submitUrl,
      };
    }

    const chosen = pickLanguageFromList(parsed.languages, req.langId, req.siteLang, req.langHints);
    if (!chosen) {
      return { ok: false, error: '当前题目不支持所选语言，请刷新 AtCoder 语言列表', url: submitUrl };
    }

    const before = await readMine(target, fetchImpl);
    if (!before.ok) return before;
    const lastId = before.records.reduce((max, entry) => Math.max(max, Number(entry.submissionId)), 0);
    const unconfirmed = { ok: false, unconfirmed: true, error: '无法确认本次 AtCoder 提交编号，请先到原站核对，避免重复提交', url: mine };
    const confirm = (records) => {
      const matches = records.filter((item) => Number(item.submissionId) > lastId && item.task === taskName);
      if (!matches.length) return null;
      if (matches.length > 1) return unconfirmed;
      const { task, ...submission } = matches[0];
      return { ok: true, data: { ...submission, url: target.detail + submission.submissionId } };
    };
    const confirmAfterDelay = async () => {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      const after = await readMine(target, fetchImpl).catch(() => null);
      return (after?.ok && confirm(after.records)) || unconfirmed;
    };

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
        const after = await readMine(target, fetchImpl);
        return after.ok ? confirm(after.records) ?? confirmAfterDelay() : unconfirmed;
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

    if (parsed.hasFormCaptcha) {
      const frameRes = await trySubmitInVerifiedFrame().catch(() => unconfirmed);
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
    }).catch(() => null);
    if (!submitRes || submitRes.status >= 500) return unconfirmed;
    const outHtml = await submitRes.text().catch(() => '');
    if (/\/login\b/.test(submitRes.url)) {
      return { ok: false, needUser: 'login', error: 'AtCoder 登录已过期，请在下方内嵌页面重新登录', url: submitRes.url };
    }

    if (submitRes.ok && submitRes.url?.split(/[?#]/)[0] === mine) {
      return confirm(submissions(outHtml, contestId)) ?? confirmAfterDelay();
    }

    const alertMatch = /<div\b[^>]*class="[^"]*alert-danger[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(outHtml);
    const alertText = alertMatch ? stripTags(alertMatch[1]) : '';
    const postNeedsCaptcha =
      Boolean(detectBlockingChallenge(outHtml, submitRes.status, submitRes.headers)) ||
      Boolean(detectSubmitFormCaptcha(outHtml, 'submit')) ||
      /captcha|turnstile|human|robot|認証|検証/i.test(alertText);
    if (postNeedsCaptcha) {
      return {
        ok: false,
        needUser: 'captcha',
        error: alertText || 'AtCoder 提交需要人机验证，请在下方内嵌提交页完成验证后提交',
        url: submitUrl,
      };
    }

    if (!alertText && submitRes.ok) return unconfirmed;
    return {
      ok: false,
      error: alertText || 'AtCoder 提交未跳转至记录页，请检查代码长度或比赛状态',
      url: submitUrl,
    };
  },

  async pollVerdict(req, fetchImpl) {
    const target = atCoderTarget(req);
    if (!target || !/^[1-9]\d*$/.test(req.submissionId)) return { ok: false, error: '缺少有效的 AtCoder 题目或提交编号' };
    const statusUrl = target.mine;
    const res = await fetchImpl(statusUrl, { credentials: 'include', redirect: 'follow' });
    const html = await res.text();
    const error = readError(res, html);
    if (error) return error;
    const hit = parseAtCoderSubmissionsMe(html, req.submissionId, target.contestId, target.taskName);
    if (!hit) return { ok: false, error: '暂未在提交记录中找到对应提交' };
    return { ok: true, data: { ...hit, url: target.detail + hit.submissionId } };
  },
};
