import { detectBlockingChallenge, detectSubmitFormCaptcha, pickLanguageFromList } from './html-utils.mjs';

const ORIGIN = 'https://ac.nowcoder.com';
export const NOWCODER_DEFAULT_LANGS = [
  { id: '2', label: 'C++（clang++18）' },
  { id: '38', label: 'C++(g++ 13)' },
  { id: '1', label: 'C' },
  { id: '39', label: 'C(gcc 10)' },
  { id: '4', label: 'Java' },
  { id: '11', label: 'Python3' },
  { id: '25', label: 'PyPy3' },
  { id: '27', label: 'Rust' },
  { id: '17', label: 'Go' },
];

export function parseNowCoderPageInfo(html) {
  const source = /\bwindow\.pageInfo\s*=\s*\{([\s\S]*?)\}\s*;?\s*(?:<\/script>|$)/i.exec(html)?.[1]
    || /\bwindow\.pageInfo\s*=\s*\{([\s\S]*?)\}\s*;/i.exec(html)?.[1] || '';
  const field = (name) => new RegExp(`\\b${name}['"]?\\s*:\\s*['"]?(\\d+)['"]?(?=\\s*(?:,|$))`, 'i').exec(source)?.[1] ?? null;
  const languages = [];
  const langBlock = /\blanguageList['"]?\s*[:=]\s*\[([\s\S]*?)\]/i.exec(source)?.[1] || '';
  for (const [entry] of langBlock.matchAll(/\{[^{}]+\}/g)) {
    const id = /\b(?:languageId|language|value)['"]?\s*:\s*['"]?(\d+)/i.exec(entry)?.[1]
      || /\bid['"]?\s*:\s*['"]?(\d+)/i.exec(entry)?.[1];
    const label = /\b(?:languageName|name|label|lang)['"]?\s*:\s*['"]([^'"]+)['"]/i.exec(entry)?.[1];
    if (id && label) languages.push({ id, label });
  }
  return {
    questionId: field('questionId'),
    problemId: field('problemId'),
    contestId: field('contestId'),
    doneQuestionId: field('doneQuestionId'),
    tagId: field('tagId'),
    subTagId: field('subTagId'),
    selfType: field('selfType'),
    token: /\b(?:csrfToken|token)['"]?\s*:\s*['"]([A-Za-z0-9_-]+)['"]/i.exec(source)?.[1] || '',
    languages: languages.length ? languages : NOWCODER_DEFAULT_LANGS,
    loggedIn: !/\bisLogin['"]?\s*[:=]\s*(?:false|0)\b/i.test(html),
  };
}

const STATUS = { 0: '排队中', 1: '编译中', 2: '评测中', 4: '答案错误', 5: '答案正确', 6: '运行超时', 12: '编译错误', 14: '系统错误', 107: '结果隐藏' };
function metric(value) {
  return value != null && value !== '' && Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : null;
}

export function normalizeNowCoderJudgeStatus(data) {
  const desc = String(data?.judgeReplyDesc || data?.statusMessage || data?.statusDesc || '').trim();
  const code = metric(data?.status ?? data?.judgeReply);
  const final = code != null ? code > 2 : data?.finished === true ||
    /答案正确|答案错误|超时|内存超限|段错误|编译错误|浮点错误|输出超限|格式错误|运行错误|^(?:AC|WA|TLE|MLE|RE|CE|Accepted|Wrong Answer|Runtime Error|Compilation Error)$/i.test(desc);
  return {
    status: desc || STATUS[code] || (final ? `状态 ${code}` : '评测中…'),
    timeMs: metric(data?.timeConsumption),
    memoryKb: metric(data?.memoryConsumption),
    final,
  };
}

function targetFor(req) {
  let url;
  try { url = new URL(req.statementUrl || req.submitUrl); } catch { return null; }
  if (url.origin !== ORIGIN) return null;
  const contest = /^\/acm\/contest\/(\d+)\/([A-Z]\d*)\/?$/i.exec(url.pathname);
  if (contest) {
    const [, contestId, index] = contest;
    if ((req.contestId && String(req.contestId) !== contestId) ||
      (req.problemIndex && String(req.problemIndex).toUpperCase() !== index.toUpperCase()) ||
      (req.problemId && String(req.problemId).toLowerCase() !== `nc${contestId}p${index.toLowerCase()}`)) return null;
    return { url: `${ORIGIN}/acm/contest/${contestId}/${index.toUpperCase()}`, contestId, index: index.toUpperCase() };
  }
  const problemId = /^\/acm\/problem\/(\d+)\/?$/.exec(url.pathname)?.[1];
  if (!problemId || req.contestId || (req.problemId && String(req.problemId) !== problemId)) return null;
  return { url: `${ORIGIN}/acm/problem/${problemId}`, problemId };
}

function error(error, url, needUser) {
  return { ok: false, error, url, ...(needUser && { needUser }) };
}

function blocked(response, text, url) {
  if (detectBlockingChallenge(text, response.status, response.headers) || detectSubmitFormCaptcha(text)) {
    return error('牛客需要安全验证，请在原站手动完成', url, 'captcha');
  }
  if (response.status === 401 || /\/(?:login|signin)(?:[/?#]|$)/i.test(response.url || '')) {
    return error('请先登录牛客', url, 'login');
  }
  if (!response.ok) return error(`牛客请求失败：HTTP ${response.status}`, url);
  return null;
}

async function readPage(target, fetchImpl) {
  if (!target) return error('牛客题号与原题链接不匹配，已取消操作');
  const response = await fetchImpl(target.url, { credentials: 'include' });
  const html = await response.text();
  const failure = blocked(response, html, target.url);
  if (failure) return failure;
  if (response.url && targetFor({ statementUrl: response.url })?.url !== target.url) {
    return error('牛客原页已跳转，无法确认题号', target.url);
  }
  return { ok: true, data: parseNowCoderPageInfo(html) };
}

async function readResult(response, url) {
  const text = await response.text();
  const failure = blocked(response, text, url);
  if (failure) return failure;
  let result;
  try { result = JSON.parse(text); } catch { return error('无法解析牛客响应', url); }
  if (!result || typeof result !== 'object') return error('牛客响应为空', url);
  const message = String(result.msg || result.message || '');
  if (Number(result.code) === 1125 || /验证码|安全验证|人机验证|captcha/i.test(message)) {
    return error('牛客需要安全验证，请在原站手动完成', url, 'captcha');
  }
  if (/登录|login/i.test(message)) return error('请先登录牛客', url, 'login');
  if (result.code != null && String(result.code) !== '0') {
    return { ...error(message || `牛客请求失败：${result.code}`, url), rejected: true };
  }
  return { ok: true, result };
}

async function checkQuestion(target, parsed, fetchImpl) {
  const mismatch = error('牛客题号与原站比赛清单不匹配，已取消提交，请在原站核对', target.url);
  if (!parsed.questionId || !parsed.problemId || parsed.tagId !== '4') return mismatch;
  if (!target.contestId) {
    return parsed.subTagId === '0' && parsed.problemId === target.problemId && parsed.doneQuestionId === target.problemId ? null : mismatch;
  }
  if (parsed.contestId !== target.contestId || parsed.doneQuestionId !== target.contestId || parsed.subTagId !== '1') return mismatch;
  const params = new URLSearchParams({ token: '', id: target.contestId });
  const response = await fetchImpl(`${ORIGIN}/acm/contest/problem-list?${params}`, { credentials: 'include' });
  const reply = await readResult(response, target.url);
  if (!reply.ok) return reply;
  const problems = reply.result.data?.data;
  if (!Array.isArray(problems)) return mismatch;
  const matches = problems.filter((item) => String(item?.index).trim().toUpperCase() === target.index);
  return matches.length === 1 && String(matches[0].problemId) === parsed.problemId ? null : mismatch;
}

function validId(value) {
  return (typeof value === 'string' || Number.isSafeInteger(value)) && /^[1-9]\d*$/.test(String(value));
}

function detailUrl(submissionId) {
  return `${ORIGIN}/acm/contest/view-submission?submissionId=${submissionId}`;
}

export const nowcoderAdapter = {
  id: 'nowcoder',

  async getLanguages(req, fetchImpl) {
    const page = await readPage(targetFor(req), fetchImpl);
    if (!page.ok) return page;
    const { languages, loggedIn } = page.data;
    return { ok: true, data: { languages, loggedIn } };
  },

  async submit(req, fetchImpl) {
    const target = targetFor(req);
    const page = await readPage(target, fetchImpl);
    if (!page.ok) return page;
    const parsed = page.data;
    if (!parsed.loggedIn) return error('请先登录牛客', target.url, 'login');
    const failure = await checkQuestion(target, parsed, fetchImpl);
    if (failure) return failure;
    const chosen = pickLanguageFromList(parsed.languages, req.langId, req.siteLang, req.langHints);
    if (!chosen || (req.langId && String(req.langId) !== chosen.id)) return error('牛客语言选项已变化，请重新选择', target.url);
    const form = new URLSearchParams({
      questionId: parsed.questionId, tagId: parsed.tagId, subTagId: parsed.subTagId, doneQuestionId: parsed.doneQuestionId,
      content: req.code, language: chosen.id, languageName: chosen.label,
    });
    const endpoint = new URL('/nccommon/submit_cd', ORIGIN);
    if (parsed.token) endpoint.searchParams.set('token', parsed.token);
    const uncertain = { ...error('未能确认提交编号，请先查看牛客提交记录，勿重复提交', req.statusUrl || target.url), unconfirmed: true };
    let reply;
    try {
      const response = await fetchImpl(endpoint.href, {
        method: 'POST', credentials: 'include', body: form.toString(),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' },
      });
      reply = await readResult(response, target.url);
    } catch { return uncertain; }
    if (!reply.ok) return reply.needUser || reply.rejected ? reply : uncertain;
    const { result } = reply;
    const id = result.data?.submissionId ?? result.submissionId ?? result.data;
    if (!validId(id) || (result.code == null && result.status != null && String(result.status) !== '0')) return uncertain;
    return {
      ok: true,
      data: { submissionId: String(id), status: '已提交，评测中…', final: false, url: detailUrl(id) },
    };
  },

  async pollVerdict(req, fetchImpl) {
    if (!validId(req.submissionId)) return error('缺少有效的牛客提交编号');
    const submissionId = String(req.submissionId);
    const url = detailUrl(submissionId);
    const contest = req.contestId || /^nc\d+p/i.test(req.problemId || '');
    const params = new URLSearchParams({ submissionId, tagId: '4', subTagId: contest ? '1' : '0' });
    const response = await fetchImpl(`${ORIGIN}/nccommon/status?${params}`, { credentials: 'include' });
    const reply = await readResult(response, url);
    if (!reply.ok) return reply;
    const data = reply.result.data && typeof reply.result.data === 'object' ? reply.result.data : reply.result;
    if ([reply.result.submissionId, data.submissionId].some((id) => id != null && String(id) !== submissionId)) {
      return error('牛客返回的提交编号不匹配', url);
    }
    if (data.status == null && data.judgeReply == null && !data.judgeReplyDesc && !data.statusMessage && !data.statusDesc) {
      return error('未收到牛客判题状态', url);
    }
    return { ok: true, data: { submissionId, ...normalizeNowCoderJudgeStatus(data), url } };
  },
};
