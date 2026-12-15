import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { isAllowedOriginRequestUrl, platformByHostname } from '../extensions/ac-bridge/src/config.js';
import { handleDeepSeek, removeDeepSeekTab } from '../extensions/ac-bridge/src/deepseek.js';

const origin = 'https://chat.deepseek.com';
const site = 'https://ac.yslsy.top';
const deepseek = { frameId: 0, tab: { id: 2 }, documentId: 'chat', origin, url: `${origin}/` };
const owner = { frameId: 0, tab: { id: 1, active: true }, documentId: 'owner', url: `${site}/problems/atcoder/abc001_1` };

test('DeepSeek 只有单独内容脚本，不能成为 OJ 请求、Cookie 或响应头修改目标', () => {
  const read = (file) => JSON.parse(fs.readFileSync(new URL(`../extensions/ac-bridge/${file}`, import.meta.url), 'utf8'));
  const manifest = read('manifest.json');
  const matches = manifest.content_scripts.filter((item) => item.matches.includes(`${origin}/*`));
  assert.equal(matches.length, 1);
  assert.deepEqual(matches[0].matches, [`${origin}/*`]);
  assert.deepEqual(matches[0].js, ['src/content-deepseek.js']);
  assert.equal(manifest.host_permissions.some((pattern) => pattern.includes('deepseek.com')), false);
  assert.equal(platformByHostname('chat.deepseek.com'), null);
  assert.equal(isAllowedOriginRequestUrl(origin, ['deepseek.com', 'chat.deepseek.com']), false);
  assert.doesNotMatch(JSON.stringify(read('rules/frame-headers.json')), /deepseek/i);
});

function installMock(context) {
  const before = globalThis.chrome;
  context.after(() => {
    if (before) globalThis.chrome = before;
    else delete globalThis.chrome;
  });
  const session = {};
  const calls = [];
  globalThis.chrome = {
    storage: { session: {
      async get(key) { return key == null ? { ...session } : { [key]: session[key] }; },
      async set(value) { Object.assign(session, value); },
      async remove(key) { delete session[key]; },
    } },
    windows: { async create() { return { tabs: [{ id: 2 }] }; } },
    tabs: {
      async update(tabId, data) { calls.push({ tabId, ...data }); },
      async sendMessage(tabId, msg, target) {
        calls.push({ tabId, msg, target });
        return { ok: true, text: '本次 TXT' };
      },
    },
  };
  return { session, calls };
}

test('DeepSeek 弹窗只绑定本次题库与目标文档，不能向其他文档转交 TXT，退出即解绑', async (context) => {
  const mock = installMock(context);
  const session = crypto.randomUUID();
  const path = `/a/chat/s/${crypto.randomUUID()}`;
  const send = (msg, sender = deepseek) => handleDeepSeek({ session, ...msg }, sender);
  const ready = { type: 'status', state: 'ready' };
  const ask = { type: 'request' };
  assert.equal((await send(ready)).ok, false);
  for (const bad of ['//example.org', `${path}?private`, '/anything']) {
    assert.equal((await send({ type: 'open', path: bad }, owner)).ok, false);
  }
  assert.equal((await send({ type: 'open', path }, owner)).ok, true);
  assert.equal(mock.calls[0].url, `${origin}${path}#ac-bridge=${session}`);
  assert.equal((await send(ask)).ok, false);
  assert.equal((await send(ready)).ok, true);
  assert.equal((await send(ready)).ok, false);
  for (const override of [{ origin: 'https://other.com' }, { url: 'https://other.com' }, { tab: { id: 3 } }, { documentId: 'other' }]) {
    assert.equal((await send(ask, { ...deepseek, ...override })).ok, false);
  }
  assert.equal((await send(ask)).text, '本次 TXT');
  assert.equal(mock.calls.at(-1).tabId, 1);
  assert.deepEqual(mock.calls.at(-1).target, { documentId: 'owner' });
  assert.doesNotMatch(JSON.stringify(mock.session), /本次 TXT/);
  assert.equal((await send({ type: 'status', state: 'linked', path: path + '?bad' })).ok, false);
  assert.equal((await send({ type: 'status', state: 'linked', path })).ok, true);
  assert.equal((await send({ type: 'close' }, { ...owner, documentId: 'new' })).ok, false);
  assert.equal((await send({ type: 'close' }, owner)).ok, true);
  assert.equal((await send(ask)).ok, false);
  assert.deepEqual(mock.session, {});
});

test('DeepSeek 子框架在题库页外无效，关闭标签后失效', async (context) => {
  const mock = installMock(context);
  const session = crypto.randomUUID();
  const frame = { ...deepseek, frameId: 1, tab: { id: 1, url: owner.url } };
  const ready = { type: 'status', state: 'ready', session };
  assert.equal((await handleDeepSeek(ready, { ...frame, tab: { id: 3, url: 'https://other.com' } })).ok, false);
  assert.equal((await handleDeepSeek(ready, frame)).ok, true);
  await removeDeepSeekTab(1);
  assert.deepEqual(mock.session, {});
  assert.equal((await handleDeepSeek({ type: 'request', session }, frame)).ok, false);
});
