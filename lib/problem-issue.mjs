import { siteProblemUrl } from './contest-export-modes.mjs';
import { limitLine } from './contest-pdf-layout.mjs';
import { JUDGE_LABELS, problemJudgeType } from './judge-types.mjs';
import { PLATFORMS } from './platforms.js';
import { formatDateTime } from './utils.js';

const SITE = new URL(process.env.NEXT_PUBLIC_SITE_URL || 'https://ac.yslsy.top').origin;
const ISSUE_URL = 'https://github.com/Sam5440/ac.isam.top/issues/new';

function issueLink(subject, details, hint) {
  const title = `[题目有误] ${subject}`;
  const body = ['## 题目信息', ...details, '', '## 问题描述', `<!-- ${hint} -->`, ''].join('\n');
  return `${ISSUE_URL}?${new URLSearchParams({ title, body })}`;
}

export function problemIssueUrl(problem, startTime) {
  const platform = PLATFORMS.find(({ id }) => id === problem?.platform);
  if (!platform || !problem.id) return null;

  const { id, contestId, url } = problem;
  const name = (problem.titleZh || problem.title || '').replace(/\s+/g, ' ').trim();
  const subject = `${platform.label} ${id}${name ? ` · ${name}` : ''}`;
  const siteUrl = siteProblemUrl(SITE, platform.id, id);
  const appearance = formatDateTime(startTime);
  const limits = limitLine(problem);
  const details = [
    `- 平台与题号：${platform.label} ${id}`,
    name && `- 题名：\`${name.replaceAll('`', '｀')}\``,
    `- 站内题目：${siteUrl}`,
    url && `- 原题：${url}`,
    contestId != null && `- 所属比赛：[${contestId}](${SITE}/contests/${platform.id}/${encodeURIComponent(contestId)})`,
    appearance !== '—' && `- 出现时间：${appearance}（北京时间）`,
    limits && `- ${limits}`,
    `- 题型：${JUDGE_LABELS[problemJudgeType(problem)] ?? '待标注'}`,
  ].filter(Boolean);
  return issueLink(subject, details, '请指出题面或译文中有误的位置、实际内容和建议修改。');
}

export function privateProblemIssueUrl(contestId, index) {
  const path = `/contests/private/${encodeURIComponent(contestId)}/problems/${encodeURIComponent(index)}`;
  return issueLink('私有化题目', [`- 站内题目：${SITE}${path}`], '请简述问题，不要公开密码、题面、样例或截图。');
}
