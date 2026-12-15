import assert from 'node:assert/strict';
import test from 'node:test';

import { privateProblemIssueUrl, problemIssueUrl } from '../lib/problem-issue.mjs';

test('题目有误：预填公开题信息，保留标题中的特殊字符且不附带题面或样例', () => {
  const issue = new URL(problemIssueUrl({
    platform: 'codeforces', id: '743A', titleZh: '航班 & C++ #1 100%', contestId: 743,
    url: 'https://codeforces.com/contest/743/problem/A', timeLimitMs: 2000, memoryLimitMb: 256,
    judge: { type: 'traditional' }, statementMd: 'StatementCanary', samples: [{ input: 'SampleCanary' }],
  }, '2016-12-14T14:35:00.000Z'));
  assert.equal(issue.origin + issue.pathname, 'https://github.com/Sam5440/ac.isam.top/issues/new');
  assert.deepEqual([...issue.searchParams.keys()], ['title', 'body']);
  assert.equal(issue.searchParams.get('title'), '[题目有误] Codeforces 743A · 航班 & C++ #1 100%');
  const body = issue.searchParams.get('body');
  for (const field of ['/problems/codeforces/743A', 'https://codeforces.com/contest/743/problem/A',
    '/contests/codeforces/743', '2016/12/14 22:35', '2 秒', '256 MB', '传统题', '## 问题描述']) {
    assert.ok(body.includes(field), field);
  }
  assert.doesNotMatch(body, /Canary/);
});

test('没有比赛和译名时仍可用原名反馈，不拼接缺失字段', () => {
  const issue = new URL(problemIssueUrl({ platform: 'luogu', id: 'P1000', title: '超级玛丽游戏' }));
  assert.equal(issue.searchParams.get('title'), '[题目有误] 洛谷 P1000 · 超级玛丽游戏');
  assert.doesNotMatch(issue.searchParams.get('body'), /undefined|null|所属比赛|出现时间|原题：/);
});

test('私有题和未识别平台不得使用公开题预填逻辑，私有链接只使用场次与路由序号', () => {
  for (const platform of ['private', undefined, 'unknown']) {
    assert.equal(problemIssueUrl({ platform, id: 'secret', title: 'PrivateTitle' }), null);
  }
  const issue = new URL(privateProblemIssueUrl('fixture', 'A'));
  assert.equal(issue.searchParams.get('title'), '[题目有误] 私有化题目');
  assert.match(issue.searchParams.get('body'), /\/contests\/private\/fixture\/problems\/A\n/);
});
