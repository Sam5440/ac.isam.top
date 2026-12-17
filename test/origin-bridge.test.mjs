import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { auditStoreDirectory } from '../scripts/pack-extension.mjs';

import { PLATFORMS } from '../lib/platforms.js';
import {
  collectAllOriginDomains,
  findMissingOriginPlatforms,
  ORIGIN_PLATFORMS,
  resolveOriginUrls,
} from '../lib/origin-platforms.mjs';
import {
  BRIDGE_NS,
  BRIDGE_TYPES,
  BRIDGE_VERSION,
  createBridgeMessage,
  DEFAULT_ORIGIN_EMBED,
  EDGE_STORE_URL,
  EXTENSION_DOWNLOAD_PATH,
  EXTENSION_DOWNLOAD_URL,
  compareExtensionVersion,
  describeExtensionVersionDiff,
  installedVersionLabel,
  isBridgeMessage,
  LATEST_EXTENSION_VERSION,
  normalizeOriginEmbed,
  normalizeOriginVerdict,
  pickPreferredLangOption,
} from '../lib/origin-bridge.mjs';
import { WEB_ADAPTERS, createBridgeFetch } from '../lib/origin-adapters/index.mjs';
import {
  DEFAULT_EXT_SETTINGS,
  EXTENSION_VERSION,
  isAllowedOriginRequestUrl,
  PLATFORM_SPECS,
  platformByHostname,
} from '../extensions/ac-bridge/src/config.js';
import { getAllPlatformsAuthStatus, hasPlatformAuthCookie } from '../extensions/ac-bridge/src/cookies.js';
import { atcoderAdapter, parseAtCoderSubmissionsMe, parseAtCoderSubmitPage } from '../lib/origin-adapters/atcoder.mjs';
import { codeforcesAdapter, parseCodeforcesStatusTable, parseCodeforcesSubmitPage } from '../lib/origin-adapters/codeforces.mjs';
import { nowcoderAdapter, normalizeNowCoderJudgeStatus, parseNowCoderPageInfo } from '../lib/origin-adapters/nowcoder.mjs';
import { luoguAdapter, normalizeLuoguRecord, parseLuoguProblemPage } from '../lib/origin-adapters/luogu.mjs';
import {
  detectBlockingChallenge,
  detectCaptchaOrChallenge,
  detectSubmitFormCaptcha,
} from '../lib/origin-adapters/html-utils.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXT_DIR = path.join(ROOT, 'extensions', 'ac-bridge');

/* ---------------- 1. 全平台强制对齐守卫（防未来新增平台漏配） ---------------- */

test('平台对齐守卫：lib/platforms.js 中每个公开平台都在原站注册表与扩展全链路注册', () => {
  assert.deepEqual(
    findMissingOriginPlatforms(),
    [],
    '新增平台到 lib/platforms.js 时，必须同步在 lib/origin-platforms.mjs 中注册原站配置',
  );

  const manifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf8'));
  const rules = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'rules', 'frame-headers.json'), 'utf8'));
  const ruleDomains = rules[0]?.condition?.requestDomains || [];
  const originContentMatches = manifest.content_scripts.find((c) => c.all_frames)?.matches || [];
  const { domains, hostPatterns, cookieHostPatterns } = collectAllOriginDomains();

  for (const p of PLATFORMS) {
    assert.ok(ORIGIN_PLATFORMS[p.id], `lib/origin-platforms.mjs 缺少平台 ${p.id}`);
    assert.ok(PLATFORM_SPECS[p.id], `extensions/ac-bridge/src/config.js 缺少平台 ${p.id}`);
    assert.ok(ORIGIN_PLATFORMS[p.id].loginUrl, `lib/origin-platforms.mjs 缺少平台 ${p.id} 的 loginUrl`);
    assert.equal(
      PLATFORM_SPECS[p.id].loginUrl,
      ORIGIN_PLATFORMS[p.id].loginUrl,
      `平台 ${p.id} 的 loginUrl 前后端配置不一致`,
    );
    assert.ok(WEB_ADAPTERS[p.id], `lib/origin-adapters/index.mjs 缺少网页端平台 ${p.id} 的适配器`);
    assert.equal(typeof WEB_ADAPTERS[p.id].getLanguages, 'function', `${p.id} 网页端适配器缺少 getLanguages`);
    assert.equal(typeof WEB_ADAPTERS[p.id].submit, 'function', `${p.id} 网页端适配器缺少 submit`);
    assert.equal(typeof WEB_ADAPTERS[p.id].pollVerdict, 'function', `${p.id} 网页端适配器缺少 pollVerdict`);
  }

  for (const pattern of hostPatterns) {
    assert.ok(manifest.host_permissions.includes(pattern), `manifest.json host_permissions 缺少 ${pattern}`);
    assert.ok(originContentMatches.includes(pattern), `manifest.json origin content_script 缺少 ${pattern}`);
  }
  for (const pattern of cookieHostPatterns) {
    assert.ok(manifest.host_permissions.includes(pattern), `manifest.json host_permissions 缺少 Cookie 宿主权限 ${pattern}`);
  }
  for (const required of [
    'https://nowcoder.com/*',
    'http://nowcoder.com/*',
    'https://luogu.com.cn/*',
    'http://luogu.com.cn/*',
    'http://codeforces.com/*',
  ]) {
    assert.ok(manifest.host_permissions.includes(required), `manifest.json host_permissions 必须包含 ${required}`);
  }
  for (const domain of domains) {
    assert.ok(ruleDomains.includes(domain), `rules/frame-headers.json requestDomains 缺少 ${domain}`);
  }

  // 三端扩展版本号严格一致（防站点与扩展版本声明漂移）
  assert.equal(manifest.version, EXTENSION_VERSION, 'manifest.json 与 config.js 版本不一致');
  assert.equal(manifest.version, LATEST_EXTENSION_VERSION, 'manifest.json 与 lib/origin-bridge.mjs 最新版本不一致');
  assert.equal(fs.existsSync(path.join(EXT_DIR, 'src', 'adapters')), false, '薄原语扩展不应再包含各平台适配器目录');
  assert.equal(fs.existsSync(path.join(EXT_DIR, 'src', 'captcha.js')), false, '薄原语扩展不应再包含 captcha 判定逻辑');
});

test('薄原语安全边界：FETCH 严格白名单与 createBridgeFetch 封装', async () => {
  assert.equal(isAllowedOriginRequestUrl('https://atcoder.jp/contests/abc300/submit'), true);
  assert.equal(isAllowedOriginRequestUrl('https://codeforces.com/contest/1000/submit'), true);
  assert.equal(isAllowedOriginRequestUrl('https://ac.nowcoder.com/acm/contest/141882/A'), true);
  assert.equal(isAllowedOriginRequestUrl('https://www.luogu.com.cn/problem/B2175'), true);
  assert.equal(isAllowedOriginRequestUrl('http://atcoder.jp/contests/abc300/submit'), false, '禁止明文 HTTP');
  assert.equal(isAllowedOriginRequestUrl('https://evil.example.com/steal'), false, '禁止未授权域名');
  assert.equal(isAllowedOriginRequestUrl('https://vjudge.net/problem/1', ['vjudge.net']), true, '支持用户授权的自定义域名');

  const calls = [];
  const bridgeFetch = createBridgeFetch(async (type, payload) => {
    calls.push({ type, payload });
    return {
      ok: true,
      data: { status: 200, url: payload.url, headers: { 'content-type': 'text/html' }, text: '{"ok":1}' },
    };
  }, 'atcoder');
  const res = await bridgeFetch('https://atcoder.jp/contests/abc300/submit', { method: 'GET' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].type, BRIDGE_TYPES.FETCH);
  assert.equal(res.ok, true);
  assert.equal(res.headers.get('content-type'), 'text/html');
  assert.deepEqual(await res.json(), { ok: 1 });
});

test('安装入口：商店与手动下载包始终同时提供', () => {
  assert.equal(installedVersionLabel('2.0.0'), 'v2.0.0');
  assert.equal(installedVersionLabel(`v${LATEST_EXTENSION_VERSION}`), `v${LATEST_EXTENSION_VERSION}`);
  assert.equal(installedVersionLabel(null), '版本未知');
  assert.equal(installedVersionLabel('2.0.0 下载更新'), '版本未知');
  assert.match(EDGE_STORE_URL, /^https:\/\/microsoftedge\.microsoft\.com\/addons\//);
  assert.equal(EXTENSION_DOWNLOAD_PATH, '/downloads/ac-bridge-extension.zip');
  assert.equal(EXTENSION_DOWNLOAD_URL, `${EXTENSION_DOWNLOAD_PATH}?v=${LATEST_EXTENSION_VERSION}`);
});

test('扩展版本比对：旧版提示更新、同版为最新、更高版提示本地测试', () => {
  assert.equal(compareExtensionVersion('2.1.1', '2.1.1'), 0);
  assert.equal(compareExtensionVersion('v2.0.3', '2.1.1'), -1);
  assert.equal(compareExtensionVersion('2.1.10', '2.1.9'), 1);
  assert.equal(compareExtensionVersion('2.0.0 下载更新', '2.1.1'), null);

  const outdated = describeExtensionVersionDiff('2.0.3', '2.1.1');
  assert.equal(outdated.status, 'outdated');
  assert.equal(outdated.hasUpdate, true);
  assert.ok(outdated.changes.some((item) => item.version === '2.1.1'), '更新列表应包含 2.1.1 变更');
  assert.ok(outdated.changes.some((item) => item.version === '2.1.0'), '更新列表应包含 2.1.0 变更');
  assert.equal(outdated.changes.some((item) => item.version === '2.0.3'), false, '已安装版本的变更不再列出');
  assert.match(outdated.detail, /2\.0\.3/);
  assert.match(outdated.detail, /2\.1\.1/);

  const current = describeExtensionVersionDiff(LATEST_EXTENSION_VERSION);
  assert.equal(current.status, 'current');
  assert.equal(current.hasUpdate, false);
  assert.deepEqual(current.changes, []);

  const ahead = describeExtensionVersionDiff('9.9.9');
  assert.equal(ahead.status, 'ahead');
  assert.equal(ahead.hasUpdate, false);

  const unknown = describeExtensionVersionDiff('未知版本');
  assert.equal(unknown.status, 'unknown');
  assert.equal(unknown.hasUpdate, false);
});

test('网站手动下载的扩展包与最新版本一致且符合商店规范', (context) => {
  const zipPath = path.join(ROOT, 'public', 'downloads', 'ac-bridge-extension.zip');
  assert.equal(fs.existsSync(zipPath), true, '缺少网站手动下载包 public/downloads/ac-bridge-extension.zip');
  let manifestRaw;
  let configRaw;
  try {
    manifestRaw = execFileSync('unzip', ['-p', zipPath, 'manifest.json'], { encoding: 'utf8' });
    configRaw = execFileSync('unzip', ['-p', zipPath, 'src/config.js'], { encoding: 'utf8' });
  } catch (error) {
    if (error?.code === 'ENOENT') {
      context.skip('本机无 unzip，跳过压缩包内容校验');
      return;
    }
    throw error;
  }
  const manifest = JSON.parse(manifestRaw);
  assert.equal(manifest.version, LATEST_EXTENSION_VERSION, '手动下载包版本必须与 LATEST_EXTENSION_VERSION 一致');
  assert.equal(manifest.update_url, undefined, '手动下载包不得包含 update_url');
  assert.match(configRaw, /export const STORE_BUILD = true;/, '手动下载包必须使用商店构建');
  assert.match(configRaw, /cookieCompat:\s*true/, '手动下载包默认开启 Cookie 兼容');
  assert.match(configRaw, /deepseekCookieSync:\s*true/, '手动下载包默认开启 DeepSeek Cookie 读取');
  assert.match(configRaw, /deepseekBgTab:\s*true/, '手动下载包默认开启 DeepSeek 后台静默同步');
  assert.doesNotMatch(manifestRaw, /localhost|127\.0\.0\.1/, '手动下载包不得包含本地开发地址');
});

test('Cookie 兼容与 DeepSeek 同步在开发版和商店版均默认开启', () => {
  assert.equal(DEFAULT_EXT_SETTINGS.cookieCompat, true);
  assert.equal(DEFAULT_EXT_SETTINGS.deepseekCookieSync, true);
  assert.equal(DEFAULT_EXT_SETTINGS.deepseekBgTab, true);
  for (const id of Object.keys(PLATFORM_SPECS)) {
    assert.equal(DEFAULT_EXT_SETTINGS.cookiePlatforms[id], true);
  }
});

test('Edge 商店审核拦截外部更新地址、开发文档、安装入口及非默认开启配置', (context) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-store-'));
  context.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'src'));
  fs.mkdirSync(path.join(dir, 'rules'));
  const validConfig = 'export const STORE_BUILD = true; export const DEFAULT_EXT_SETTINGS = { cookieCompat: true, deepseekCookieSync: true, deepseekBgTab: true };';
  fs.writeFileSync(path.join(dir, 'src/config.js'), validConfig);
  fs.writeFileSync(path.join(dir, 'rules/frame-headers.json'), '[]');
  const manifestPath = path.join(dir, 'manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify({ manifest_version: 3, update_url: 'https://example.org/update' }));
  assert.throws(() => auditStoreDirectory(dir), /update_url/);
  fs.writeFileSync(manifestPath, JSON.stringify({ manifest_version: 3 }));
  assert.doesNotThrow(() => auditStoreDirectory(dir));
  fs.writeFileSync(
    path.join(dir, 'src/config.js'),
    'export const STORE_BUILD = true; export const DEFAULT_EXT_SETTINGS = { cookieCompat: false, deepseekCookieSync: true, deepseekBgTab: true };',
  );
  assert.throws(() => auditStoreDirectory(dir), /商店包默认配置必须开启/);
  fs.writeFileSync(path.join(dir, 'src/config.js'), validConfig);
  for (const [name, content] of [['README.md', ''], ['old.zip', ''], ['popup.html', '/downloads/ac-bridge-extension.zip'], ['options.js', 'edge://extensions']]) {
    const file = path.join(dir, name);
    fs.writeFileSync(file, content);
    assert.throws(() => auditStoreDirectory(dir), /商店包不得/);
    fs.unlinkSync(file);
  }
});

test('platformByHostname: 共用域名的 CF Gym 按 /gym/ 路径区分', () => {
  assert.equal(platformByHostname('codeforces.com', 'https://codeforces.com/contest/1000/problem/A'), 'codeforces');
  assert.equal(platformByHostname('codeforces.com', 'https://codeforces.com/gym/100155/problem/A'), 'cf-gyms');
  assert.equal(platformByHostname('codeforces.com', 'https://codeforces.com/gym/100155/submit'), 'cf-gyms');
  assert.equal(platformByHostname('codeforces.com', 'https://codeforces.com/gyms'), 'cf-gyms');
  assert.equal(platformByHostname('ac.nowcoder.com', 'https://ac.nowcoder.com/acm/contest/1/A'), 'nowcoder');
  assert.equal(platformByHostname('www.luogu.com.cn', 'https://www.luogu.com.cn/problem/B2175'), 'luogu');
  assert.equal(platformByHostname('example.org', 'https://example.org/x'), null);
});

test('DNR 规则只作用于本站发起的 sub frame，不干扰用户直接访问原站', () => {
  const rules = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'rules', 'frame-headers.json'), 'utf8'));
  assert.equal(rules.length, 1);
  assert.deepEqual(rules[0].condition.resourceTypes, ['sub_frame']);
  assert.ok(rules[0].condition.initiatorDomains.includes('ac.yslsy.top'));
});

/* ---------------- 2. 全五平台 URL 解析 ---------------- */

test('resolveOriginUrls 正确生成当前全部五个平台的原题/提交/记录地址', () => {
  const nc = resolveOriginUrls('nowcoder', 'nc141882pa', {
    contestId: '141882',
    index: 'A',
    url: 'https://ac.nowcoder.com/acm/contest/141882/A',
  });
  assert.equal(nc.statementUrl, 'https://ac.nowcoder.com/acm/contest/141882/A');
  assert.equal(nc.submitUrl, 'https://ac.nowcoder.com/acm/contest/141882/A');
  assert.match(nc.statusUrl, /ac\.nowcoder\.com\/acm\/contest\/141882/);

  const ac = resolveOriginUrls('atcoder', 'abc300_a', { contestId: 'abc300' });
  assert.equal(ac.statementUrl, 'https://atcoder.jp/contests/abc300/tasks/abc300_a');
  assert.equal(ac.submitUrl, 'https://atcoder.jp/contests/abc300/submit?taskScreenName=abc300_a');
  assert.equal(ac.statusUrl, 'https://atcoder.jp/contests/abc300/submissions/me');

  const cf = resolveOriginUrls('codeforces', '1000A', { contestId: 1000, index: 'A' });
  assert.equal(cf.submitUrl, 'https://codeforces.com/contest/1000/submit?submittedProblemIndex=A');
  assert.equal(cf.statusUrl, 'https://codeforces.com/contest/1000/my');

  const gym = resolveOriginUrls('cf-gyms', '100155A', { contestId: 100155, index: 'A' });
  assert.equal(gym.statementUrl, 'https://codeforces.com/gym/100155/problem/A');
  assert.equal(gym.submitUrl, 'https://codeforces.com/gym/100155/submit?submittedProblemIndex=A');

  const lg = resolveOriginUrls('luogu', 'B2175', { url: 'https://www.luogu.com.cn/problem/B2175' });
  assert.equal(lg.statementUrl, 'https://www.luogu.com.cn/problem/B2175');
  assert.equal(lg.submitUrl, 'https://www.luogu.com.cn/problem/B2175#submit');
  assert.equal(lg.statusUrl, 'https://www.luogu.com.cn/record/list?pid=B2175');

  // 未来未知平台带合法 URL 时也能降级构造
  const future = resolveOriginUrls('future-oj', 'F1', { url: 'https://future.example.org/p/1' });
  assert.equal(future.statementUrl, 'https://future.example.org/p/1');
  assert.equal(future.supportsOneClickSubmit, false);
});

/* ---------------- 3. 协议与配置归一化 ---------------- */

test('origin-bridge 消息构造、校验与设置归一化', () => {
  const msg = createBridgeMessage(BRIDGE_TYPES.HELLO, { platform: 'nowcoder' }, 'req_1');
  assert.equal(msg.ns, BRIDGE_NS);
  assert.equal(msg.v, BRIDGE_VERSION);
  assert.equal(isBridgeMessage(msg), true);
  assert.equal(isBridgeMessage({ ns: 'other', v: 1, type: 'HELLO' }), false);

  assert.deepEqual(normalizeOriginEmbed(null), { ...DEFAULT_ORIGIN_EMBED, langMap: {} });
  const clamped = normalizeOriginEmbed({
    enabled: false,
    autoLoad: false,
    defaultTab: 'invalid',
    height: 99999,
    compactOrigin: true,
    confirmSubmit: true,
    langMap: { atcoder: { cpp: '5001', python: '5055' } },
  });
  assert.equal(clamped.enabled, false);
  assert.equal(clamped.defaultTab, 'statement');
  assert.equal(clamped.height, 1600);
  assert.equal(clamped.compactOrigin, true);
  assert.equal(clamped.langMap.atcoder.cpp, '5001');
});

test('判题状态归一化与语言匹配', () => {
  assert.equal(normalizeOriginVerdict('AC'), 'ac');
  assert.equal(normalizeOriginVerdict('Accepted'), 'ac');
  assert.equal(normalizeOriginVerdict('答案正确'), 'ac');
  assert.equal(normalizeOriginVerdict('WJ'), 'pending');
  assert.equal(normalizeOriginVerdict('In queue'), 'pending');
  assert.equal(normalizeOriginVerdict('评测中…'), 'pending');
  assert.equal(normalizeOriginVerdict('Wrong Answer'), 'fail');
  assert.equal(normalizeOriginVerdict('TLE'), 'fail');

  const langs = [
    { id: '1', label: 'C (GCC)' },
    { id: '5001', label: 'C++ 20 (gcc 12.2)' },
    { id: '5055', label: 'Python (CPython 3.11)' },
  ];
  assert.equal(pickPreferredLangOption(langs, 'cpp', null, { cpp: ['C++ 20'] }).id, '5001');
  assert.equal(pickPreferredLangOption(langs, 'cpp', '1', { cpp: ['C++ 20'] }).id, '1');
  assert.equal(pickPreferredLangOption(langs, 'python', null, { python: ['Python'] }).id, '5055');
});

/* ---------------- 4. 五平台适配器解析与一键提交模拟 ---------------- */

test('AtCoder 适配器：解析语言/CSRF/提交/判题结果', async () => {
  const submitHtml = `
    <form>
      <input type="hidden" name="csrf_token" value="tok_ac_123" />
      <select name="data.LanguageId">
        <option value="5001">C++ 20 (gcc 12.2)</option>
        <option value="5055">Python (CPython 3.11)</option>
      </select>
    </form>
  `;
  const meHtml = `
    <table><tbody>
      <tr>
        <td><a href="/contests/abc300/tasks/abc300_a">A</a></td>
        <td><span class="label label-success">AC</span></td>
        <td>14 ms</td><td>3500 KB</td>
        <td><a href="/contests/abc300/submissions/987654">Detail</a></td>
      </tr>
    </tbody></table>
  `;
  const parsed = parseAtCoderSubmitPage(submitHtml);
  assert.equal(parsed.csrf, 'tok_ac_123');
  assert.equal(parsed.languages.length, 2);

  const sub = parseAtCoderSubmissionsMe(meHtml, '987654');
  assert.equal(sub.status, 'AC');
  assert.equal(sub.timeMs, 14);
  assert.equal(sub.final, true);

  let postBody = '';
  const mockFetch = async (url, init = {}) => {
    if (url.endsWith('/submissions/me')) return new Response('<table><tbody></tbody></table>');
    if (init.method === 'POST') {
      postBody = init.body;
      return { ok: true, status: 200, url: 'https://atcoder.jp/contests/abc300/submissions/me', headers: new Headers(), text: async () => meHtml };
    }
    return { ok: true, status: 200, url, headers: new Headers(), text: async () => submitHtml };
  };
  const res = await atcoderAdapter.submit(
    { contestId: 'abc300', problemIndex: 'abc300_a', langId: '5001', code: 'int main(){}' },
    mockFetch,
  );
  assert.equal(res.ok, true);
  assert.equal(res.data.submissionId, '987654');
  assert.match(postBody, /csrf_token=tok_ac_123/);
  assert.match(postBody, /data\.LanguageId=5001/);
});

test('AtCoder 适配器：页头含 Turnstile 脚本但提交表单无验证组件时不误拦，直接提交成功', async () => {
  const htmlWithGlobalTurnstileScript = `
    <html>
      <head>
        <title>Submit - AtCoder</title>
        <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>
      </head>
      <body>
        <form action="/contests/abc300/submit" method="POST">
          <input type="hidden" name="csrf_token" value="tok_ok" />
          <select name="data.LanguageId"><option value="5001">C++ 20 (gcc 12.2)</option></select>
          <textarea name="sourceCode"></textarea>
        </form>
      </body>
    </html>
  `;
  const meHtmlWithScript = `
    <html>
      <head><script src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script></head>
      <body><table><tbody><tr>
        <td><a href="/contests/abc300/tasks/abc300_a">A</a></td>
        <td><span class="label label-success">AC</span></td>
        <td><a href="/contests/abc300/submissions/112233">Detail</a></td>
      </tr></tbody></table></body>
    </html>
  `;

  assert.equal(detectBlockingChallenge(htmlWithGlobalTurnstileScript, 200, new Headers()), null);
  assert.equal(detectSubmitFormCaptcha(htmlWithGlobalTurnstileScript, 'submit'), null);

  const mockFetch = async (url, init = {}) => {
    if (url.endsWith('/submissions/me')) return new Response('<table><tbody></tbody></table>');
    if (init.method === 'POST') {
      return {
        ok: true,
        status: 200,
        url: 'https://atcoder.jp/contests/abc300/submissions/me',
        headers: new Headers(),
        text: async () => meHtmlWithScript,
      };
    }
    return { ok: true, status: 200, url, headers: new Headers(), text: async () => htmlWithGlobalTurnstileScript };
  };

  const res = await atcoderAdapter.submit(
    { contestId: 'abc300', problemIndex: 'abc300_a', langId: '5001', code: 'int main(){}' },
    mockFetch,
  );
  assert.equal(res.ok, true);
  assert.equal(res.data.submissionId, '112233');
});

test('AtCoder 适配器：提交表单真含 .cf-challenge 组件时支持已验证内嵌页提交，未验证不绕过', async () => {
  const htmlWithFormWidget = `
    <html>
      <head><title>Submit - AtCoder</title></head>
      <body>
        <form action="/contests/abc300/submit" method="POST">
          <input type="hidden" name="csrf_token" value="tok_w" />
          <select name="data.LanguageId"><option value="5001">C++ 20 (gcc 12.2)</option></select>
          <div class="cf-challenge" data-sitekey="0x4AAA"></div>
        </form>
      </body>
    </html>
  `;
  assert.equal(detectSubmitFormCaptcha(htmlWithFormWidget, 'submit'), 'captcha');

  let inFrameSubmitted = false;
  const getOnlyFetch = async (url) => ({
    ok: true,
    status: 200,
    url,
    headers: new Headers(),
    text: async () => url.endsWith('/submissions/me')
      ? `<table><tbody>${inFrameSubmitted ? '<tr><td><a href="/contests/abc300/tasks/abc300_a">A</a><a href="/contests/abc300/submissions/554433">详情</a></td></tr>' : ''}</tbody></table>`
      : htmlWithFormWidget,
  });

  // 场景 A：用户已在内嵌页完成验证，submitInFrame 直接提交成功
  const okRes = await atcoderAdapter.submit(
    { contestId: 'abc300', problemIndex: 'abc300_a', langId: '5001', code: 'int main(){}' },
    getOnlyFetch,
    {
      submitInFrame: async (opts) => {
        assert.equal(opts.requireSubmitPath, '/contests/abc300/submit');
        inFrameSubmitted = true;
        return { ok: true, submitted: true };
      },
    },
  );
  assert.equal(okRes.ok, true);
  assert.equal(okRes.data.submissionId, '554433');

  // 场景 B：验证尚未完成，返回 needUser: 'captcha'（绝不绕过）
  const pendingRes = await atcoderAdapter.submit(
    { contestId: 'abc300', problemIndex: 'abc300_a', langId: '5001', code: 'int main(){}' },
    getOnlyFetch,
    {
      submitInFrame: async () => ({
        ok: false,
        needUser: 'captcha',
        filled: true,
        error: '已填入代码，请先完成验证',
      }),
    },
  );
  assert.equal(pendingRes.ok, false);
  assert.equal(pendingRes.needUser, 'captcha');
  assert.equal(pendingRes.filled, true);
});

test('Codeforces 适配器：解析提交页、检测 Cloudflare 挑战与判题表格', async () => {
  const cfHtml = `
    <meta name="X-Csrf-Token" content="cf_tok_99" />
    <input type="hidden" name="ftaa" value="ftaa_val" />
    <select name="programTypeId">
      <option value="89">GNU G++20 (64 bit)</option>
    </select>
  `;
  const parsed = parseCodeforcesSubmitPage(cfHtml);
  assert.equal(parsed.csrf, 'cf_tok_99');
  assert.equal(parsed.hidden.ftaa, 'ftaa_val');
  assert.equal(parsed.languages[0].id, '89');

  const statusHtml = `
    <tr data-submission-id="24680" waiting="false">
      <td><span class="submissionVerdictWrapper">Accepted</span></td>
      <td>31 ms</td><td>1200 KB</td>
    </tr>
  `;
  const row = parseCodeforcesStatusTable(statusHtml, '24680');
  assert.equal(row.status, 'Accepted');
  assert.equal(row.final, true);

  // 遇 Cloudflare 挑战时返回 needUser: 'captcha'（绝不绕过）
  const challengeFetch = async (url) => ({
    ok: false,
    status: 403,
    url,
    headers: new Headers({ 'cf-mitigated': 'challenge' }),
    text: async () => '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script>',
  });
  const blocked = await codeforcesAdapter.submit(
    { contestId: '1000', problemIndex: 'A', code: 'int main(){}' },
    challengeFetch,
  );
  assert.equal(blocked.ok, false);
  assert.equal(blocked.needUser, 'captcha');
  assert.equal(detectCaptchaOrChallenge('<div class="cf-turnstile"></div>'), 'captcha');
});

test('牛客适配器：解析页面、核验比赛题目后直接提交', async () => {
  const ncHtml = `
    <script>
      window.pageInfo = { questionId: 556677, problemId: 319567, tagId: 4, subTagId: 1, doneQuestionId: 141882, selfType: 8, contestId: 141882, isLogin: true };
    </script>
  `;
  const info = parseNowCoderPageInfo(ncHtml);
  assert.equal(info.questionId, '556677');
  assert.equal(info.contestId, '141882');
  assert.equal(info.loggedIn, true);

  const mockFetch = async (url, init = {}) => {
    if (init.method === 'POST') {
      return Response.json({ code: 0, data: { submissionId: '88001' } });
    }
    if (url.includes('/problem-list?')) return Response.json({ code: 0, data: { data: [{ index: 'A', problemId: 319567 }] } });
    return { ok: true, status: 200, url, headers: new Headers(), text: async () => ncHtml };
  };
  const res = await nowcoderAdapter.submit(
    { statementUrl: 'https://ac.nowcoder.com/acm/contest/141882/A', contestId: '141882', code: 'int main(){}' },
    mockFetch,
  );
  assert.equal(res.ok, true);
  assert.equal(res.data.submissionId, '88001');

  const st = normalizeNowCoderJudgeStatus({ status: 5, judgeReplyDesc: '答案正确', timeConsumption: 12, memoryConsumption: 1024 });
  assert.equal(st.final, true);
  assert.equal(st.status, '答案正确');
});

test('洛谷适配器：解析 CSRF/lentille 上下文、提交与记录状态', async () => {
  const lgHtml = `
    <meta name="csrf-token" content="lg_csrf_abc" />
    <script id="lentille-context" type="application/json">{"user":{"uid":123},"data":{"problem":{"acceptLanguages":[28,7]}}}</script>
  `;
  const parsed = parseLuoguProblemPage(lgHtml);
  assert.equal(parsed.csrf, 'lg_csrf_abc');
  assert.equal(parsed.loggedIn, true);
  assert.deepEqual(parsed.languages.map((l) => l.id), ['28', '7']);

  const mockFetch = async (url, init = {}) => {
    if (init.method === 'POST') {
      return { ok: true, status: 200, headers: new Headers(), json: async () => ({ rid: 991122 }) };
    }
    return { ok: true, status: 200, url, headers: new Headers(), text: async () => lgHtml };
  };
  const res = await luoguAdapter.submit(
    { problemId: 'B2175', problemIndex: 'B2175', code: 'int main(){}', langId: '28' },
    mockFetch,
  );
  assert.equal(res.ok, true);
  assert.equal(res.data.submissionId, '991122');

  const rec = normalizeLuoguRecord({ id: 991122, status: 12, time: 25, memory: 800 });
  assert.equal(rec.status, 'Accepted');
  assert.equal(rec.final, true);
});

test('hasPlatformAuthCookie 准确识别各平台登录 Cookie，不误判访客 Cookie', () => {
  // AtCoder：访客也有 REVEL_SESSION，但只有在解码后含 UserName/UserScreenName 时才是已登录
  assert.equal(hasPlatformAuthCookie('atcoder', [{ name: 'REVEL_SESSION', value: 'csrf_token%3Aabc' }]), false);
  assert.equal(
    hasPlatformAuthCookie('atcoder', [
      { name: 'REVEL_SESSION', value: encodeURIComponent('abc\x00UserName:tourist\x00SessionKey:xyz') },
    ]),
    true,
  );

  // Codeforces / CF Gym：访客有 JSESSIONID/39ce7/RCPC，登录态看 X-User-Sha1 或 X-User
  const cfGuest = [
    { name: 'JSESSIONID', value: 'sess-1' },
    { name: '39ce7', value: 'guest' },
    { name: 'RCPC', value: 'rcpc' },
  ];
  assert.equal(hasPlatformAuthCookie('codeforces', cfGuest), false);
  assert.equal(hasPlatformAuthCookie('cf-gyms', cfGuest), false);
  assert.equal(hasPlatformAuthCookie('codeforces', [...cfGuest, { name: 'X-User-Sha1', value: 'sha1val' }]), true);
  assert.equal(hasPlatformAuthCookie('cf-gyms', [...cfGuest, { name: 'X-User', value: 'uval' }]), true);

  // 牛客：访客有 NOWCODERCLINETID/acw_tc，登录态看 t Cookie
  assert.equal(hasPlatformAuthCookie('nowcoder', [{ name: 'NOWCODERCLINETID', value: 'client-id' }]), false);
  assert.equal(hasPlatformAuthCookie('nowcoder', [{ name: 't', value: 'short' }]), false);
  assert.equal(hasPlatformAuthCookie('nowcoder', [{ name: 't', value: 'real-nowcoder-token-123' }]), true);

  // 洛谷：访客可能有 _uid=0 和 __client_id，必须为正整数 _uid
  assert.equal(hasPlatformAuthCookie('luogu', [{ name: '__client_id', value: 'cid' }, { name: '_uid', value: '0' }]), false);
  assert.equal(hasPlatformAuthCookie('luogu', [{ name: '__client_id', value: 'cid' }, { name: '_uid', value: '123456' }]), true);
});

test('getAllPlatformsAuthStatus 返回五平台状态与 loginUrl 并按兼容开关区分状态', async (context) => {
  const before = globalThis.chrome;
  context.after(() => {
    if (before) globalThis.chrome = before;
    else delete globalThis.chrome;
  });

  const cookieMap = {
    'atcoder.jp': [{ name: 'REVEL_SESSION', value: encodeURIComponent('UserName:alice') }],
    'codeforces.com': [{ name: 'JSESSIONID', value: 'only-guest' }],
    'nowcoder.com': [{ name: 't', value: 'nc-session-token-value' }],
    'www.luogu.com.cn': [{ name: '_uid', value: '0' }],
  };
  let settings = {
    cookieCompat: true,
    cookiePlatforms: { atcoder: true, codeforces: true, 'cf-gyms': true, nowcoder: true, luogu: false },
  };
  globalThis.chrome = {
    storage: {
      local: {
        async get() {
          return { acBridgeSettings: settings };
        },
      },
    },
    cookies: {
      async getAll({ domain }) {
        return cookieMap[domain] || [];
      },
    },
  };

  const statuses = await getAllPlatformsAuthStatus({ autoSync: false });
  assert.deepEqual(
    statuses.map((item) => [item.id, item.state, item.synced]),
    [
      ['atcoder', 'synced', true],
      ['codeforces', 'need_login', false],
      ['cf-gyms', 'need_login', false],
      ['nowcoder', 'synced', true],
      ['luogu', 'compat_off', false],
    ],
  );
  assert.equal(statuses.find((s) => s.id === 'codeforces')?.loginUrl, 'https://codeforces.com/enter');
});
