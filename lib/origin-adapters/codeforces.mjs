import { parseFragment } from 'parse5';
import {
  detectBlockingChallenge,
  detectSubmitFormCaptcha,
  extractHiddenInputs,
  extractMetaContent,
  extractSelectOptions,
  pickLanguageFromList,
  stripTags,
} from './html-utils.mjs';

const origin = 'https://codeforces.com';
const get = { credentials: 'include', redirect: 'follow' };

export function parseCodeforcesSubmitPage(html) {
  const forms = html.match(/<form\b[^>]*>[\s\S]*?<\/form>/gi) || [];
  const source = forms.find((form) => extractSelectOptions(form, 'programTypeId').length) || html;
  const hidden = extractHiddenInputs(source);
  const csrf = hidden.csrf_token || extractMetaContent(html, 'X-Csrf-Token') || /data-csrf=['"]([^'"]+)['"]/i.exec(html)?.[1] || null;
  const languages = extractSelectOptions(source, 'programTypeId').filter((item) => /^\d+$/.test(item.id));
  const problems = extractSelectOptions(source, 'submittedProblemIndex');
  const handle = /handle\s*=\s*['"]([A-Za-z0-9_.-]+)['"]/.exec(html)?.[1] || null;
  return { csrf, hidden, languages, problems, handle, loggedIn: Boolean(csrf && languages.length) };
}

function attr(node, name) {
  return node?.attrs?.find((item) => item.name === name)?.value;
}

function descendants(root, matches) {
  const nodes = [];
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (matches(node)) nodes.push(node);
    const children = node.childNodes || [];
    for (let index = children.length - 1; index >= 0; index--) stack.push(children[index]);
  }
  return nodes;
}

function text(node) {
  if (!node) return '';
  return descendants(node, (child) => child.nodeName === '#text').map((child) => child.value).join(' ').replace(/\s+/g, ' ').trim();
}

function measure(content, unit) {
  const match = unit.exec(content);
  return match ? Number(match[1].replace(/[, ]/g, '')) : null;
}

function verdictOf(row) {
  const elements = descendants(row, (node) => node.attrs?.length);
  const wrapper = elements.find((node) => /\bsubmissionVerdictWrapper\b/.test(attr(node, 'class')));
  const cell = elements.find((node) => /\bstatus-verdict-cell\b/.test(attr(node, 'class')));
  const tag = attr(cell, 'verdict') || attr(wrapper, 'verdict') || '';
  const raw = text(wrapper || cell);
  const waiting = elements.some((node) => attr(node, 'waiting') === 'true');
  const pending = /^(?:in queue|running|testing|judging|compiling|waiting|pending|submitted|queued)\b/i.test(raw);
  if (waiting || pending || /^(?:TESTING|SUBMITTED|COMPILING|RUNNING|JUDGING|IN_QUEUE|PENDING)$/i.test(tag)) {
    return { status: pending ? raw : 'Running', final: false };
  }
  if (tag === 'OK' || /^(?:accepted|OK|AC|принято)$/i.test(raw)) return { status: 'Accepted', final: true };
  const known = /^(?:FAILED|PARTIAL|COMPILATION_ERROR|RUNTIME_ERROR|WRONG_ANSWER|PRESENTATION_ERROR|TIME_LIMIT_EXCEEDED|MEMORY_LIMIT_EXCEEDED|IDLENESS_LIMIT_EXCEEDED|SECURITY_VIOLATED|CRASHED|INPUT_PREPARATION_CRASHED|CHALLENGED|SKIPPED|REJECTED|DENIAL_OF_JUDGEMENT)$/i;
  if (known.test(tag) || /^(?:wrong answer|compilation error|runtime error|presentation error|(?:time|memory|idleness|output) limit exceeded|failed|partial|hacked|challenged|skipped|rejected|WA|TLE|MLE|CE|RE|PE)\b/i.test(raw)) {
    return { status: raw || tag.replaceAll('_', ' '), final: true };
  }
  return { status: 'Pending', final: false };
}

function rowsOf(html) {
  const rows = descendants(parseFragment(html), (node) => node.tagName === 'tr' && /^\d+$/.test(attr(node, 'data-submission-id')));
  return rows.map((row) => ({ row, id: attr(row, 'data-submission-id') }));
}

function resultOf({ row, id }) {
  const content = text(row);
  return {
    submissionId: id,
    ...verdictOf(row),
    timeMs: measure(content, /(\d[\d,]*)\s*(?:ms|мс)(?=\s|$)/i),
    memoryKb: measure(content, /(\d[\d,]*)\s*(?:KB|КБ)(?=\s|$)/i),
  };
}

export function parseCodeforcesStatusTable(html, submissionId = null) {
  const match = rowsOf(html).find(({ id }) => submissionId == null || id === String(submissionId));
  return match ? resultOf(match) : null;
}

function targetFor(req, path) {
  const contest = String(req.contestId ?? '').trim();
  const index = String(req.problemIndex ?? '').trim().toUpperCase();
  if (!/^[1-9]\d*$/.test(contest) || !/^[A-Z]\d*$/.test(index)) return null;
  if (req.problemId && String(req.problemId).toUpperCase() !== contest + index) return null;
  const base = `${origin}/${path}/${contest}`;
  const problems = [`/${path}/${contest}/problem/${index}`];
  if (path === 'contest') problems.push(`/problemset/problem/${contest}/${index}`);
  return { base, index, submit: `${base}/submit?submittedProblemIndex=${index}`, mine: `${base}/my`, problems };
}

function matchesTask(row, target) {
  return descendants(row, (node) => node.tagName === 'a').some((link) => {
    try {
      const url = new URL(attr(link, 'href'), target.mine);
      return url.origin === origin && target.problems.some((problem) => problem.toLowerCase() === url.pathname.replace(/\/$/, '').toLowerCase());
    } catch { return false; }
  });
}

function pageError(res, html, url, checkForm = false) {
  if (detectBlockingChallenge(html, res.status, res.headers) || (checkForm && detectSubmitFormCaptcha(html))) {
    return { ok: false, needUser: 'captcha', error: 'Codeforces 需要人机验证，请在原站手动完成', url };
  }
  if (/\/enter\b/.test(res.url) || res.status === 401) {
    return { ok: false, needUser: 'login', error: '请先登录 Codeforces，再回到本页刷新', url };
  }
  if (!res.ok) return { ok: false, error: `Codeforces HTTP ${res.status}`, url };
  return null;
}

function samePage(url, expected) {
  return String(url).split(/[?#]/)[0].replace(/\/$/, '') === expected;
}

async function loadSubmit(target, fetchImpl) {
  if (!target) return { ok: false, error: '比赛或题号不一致，已取消提交' };
  const res = await fetchImpl(target.submit, get);
  const html = await res.text();
  const error = pageError(res, html, target.submit, true);
  if (error) return error;
  if (res.url && !samePage(res.url, `${target.base}/submit`)) {
    return { ok: false, error: '未进入目标比赛的提交页，请确认比赛权限', url: target.submit };
  }
  const parsed = parseCodeforcesSubmitPage(html);
  if (!parsed.loggedIn) return { ok: false, needUser: 'login', error: '未找到可用的提交表单，请确认已登录并有参赛权限', url: target.submit };
  if (parsed.problems.length && !parsed.problems.some((item) => item.id.toUpperCase() === target.index)) {
    return { ok: false, error: '提交页中没有对应题号，请核对比赛及题目', url: target.submit };
  }
  return { ok: true, parsed };
}

async function loadMine(target, fetchImpl) {
  const res = await fetchImpl(target.mine, get);
  const html = await res.text();
  const error = pageError(res, html, target.mine);
  if (error) return error;
  const rows = rowsOf(html);
  if ((res.url && !samePage(res.url, target.mine)) || (!rows.length && !/status-frame-datatable|no submissions|no items|нет посылок/i.test(html))) {
    return { ok: false, error: '无法确认本场个人提交列表，请在原站核对', url: target.mine };
  }
  return { ok: true, rows };
}

function success(target, match) {
  return { ok: true, data: { ...resultOf(match), url: `${target.base}/submission/${match.id}` } };
}

function buildCodeforcesAdapter(platformId) {
  const path = platformId === 'cf-gyms' ? 'gym' : 'contest';
  return {
    id: platformId,

    async getLanguages(req, fetchImpl) {
      const response = await loadSubmit(targetFor(req, path), fetchImpl);
      if (!response.ok) return response;
      return { ok: true, data: { languages: response.parsed.languages, loggedIn: true } };
    },

    async submit(req, fetchImpl) {
      const target = targetFor(req, path);
      const page = await loadSubmit(target, fetchImpl);
      if (!page.ok) return page;
      const { parsed } = page;
      const chosen = pickLanguageFromList(parsed.languages, req.langId, req.siteLang, req.langHints);
      if (!chosen) return { ok: false, error: '原站当前不支持所选语言，请刷新语言后重新选择', url: target.submit };
      if (!req.code?.trim()) return { ok: false, error: '提交代码不能为空', url: target.submit };
      const previous = await loadMine(target, fetchImpl);
      if (!previous.ok) return previous;
      const lastId = previous.rows.reduce((max, { id }) => Math.max(max, Number(id)), 0);
      const form = new URLSearchParams({
        csrf_token: parsed.csrf, action: 'submitSolutionFormSubmitted', submittedProblemIndex: target.index,
        programTypeId: chosen.id, source: req.code, tabSize: '4',
      });
      for (const name of ['ftaa', 'bfaa', '_tta']) {
        if (parsed.hidden[name]) form.set(name, parsed.hidden[name]);
      }
      const unconfirmed = { ok: false, unconfirmed: true, error: '未能唯一确认本次提交号，请先在原站核对，避免重复提交', url: target.mine };
      try {
        const res = await fetchImpl(`${target.base}/submit?csrf_token=${encodeURIComponent(parsed.csrf)}`, {
          ...get, method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString(),
        });
        const html = await res.text();
        const error = pageError(res, html, target.submit, true);
        if (error) return { ...error, unconfirmed: true };
        const message = [...html.matchAll(/<span\b[^>]*class=['"][^'"]*\berror\b[^'"]*['"][^>]*>([\s\S]*?)<\/span>/gi)]
          .map((match) => stripTags(match[1])).find(Boolean);
        if (message) return { ok: false, error: message, url: target.submit };
        const fresh = ({ id, row }) => Number(id) > lastId && matchesTask(row, target);
        let matches = samePage(res.url, target.mine) ? rowsOf(html).filter(fresh) : [];
        if (!matches.length) {
          const mine = await loadMine(target, fetchImpl);
          if (!mine.ok) return { ...mine, unconfirmed: true };
          matches = mine.rows.filter(fresh);
        }
        return matches.length === 1 ? success(target, matches[0]) : unconfirmed;
      } catch { return unconfirmed; }
    },

    async pollVerdict(req, fetchImpl) {
      const target = targetFor(req, path);
      if (!target || !/^[1-9]\d*$/.test(req.submissionId)) return { ok: false, error: '缺少有效题号或提交编号' };
      const mine = await loadMine(target, fetchImpl);
      if (!mine.ok) return mine;
      const hit = mine.rows.find(({ id, row }) => id === String(req.submissionId) && matchesTask(row, target));
      return hit ? success(target, hit) : { ok: false, error: '暂未在本题提交记录中找到对应提交', url: target.mine };
    },
  };
}

export const codeforcesAdapter = buildCodeforcesAdapter('codeforces');
export const cfGymsAdapter = buildCodeforcesAdapter('cf-gyms');
