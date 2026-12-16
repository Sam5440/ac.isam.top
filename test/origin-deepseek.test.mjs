import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { isAllowedOriginRequestUrl, platformByHostname } from '../extensions/ac-bridge/src/config.js';
import { handleDeepSeek, removeDeepSeekTab, supportsDeepSeekSplit } from '../extensions/ac-bridge/src/deepseek.js';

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
  assert.equal(matches[0].all_frames, true);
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
  const tabs = new Map([
    [1, { id: 1, windowId: 10, active: true, splitViewId: -1, url: owner.url }],
  ]);
  let nextTab = 1;
  globalThis.chrome = {
    tabs: {
      SPLIT_VIEW_ID_NONE: -1,
      async get(tabId) { return { ...tabs.get(tabId) }; },
      async create(data) {
        const id = ++nextTab;
        const splitViewId = 41;
        tabs.set(1, { ...tabs.get(1), splitViewId });
        tabs.set(id, { id, windowId: data.windowId, active: false, splitViewId, url: data.url });
        calls.push(data);
        return { ...tabs.get(id) };
      },
      async update(tabId, data) { tabs.set(tabId, { ...tabs.get(tabId), ...data }); calls.push({ tabId, ...data }); },
      async remove(tabId) { tabs.delete(tabId); },
      async sendMessage(tabId, msg, target) {
        calls.push({ tabId, msg, target });
        return { ok: true, text: '本次 TXT' };
      },
    },
    storage: { session: {
      async get(key) { return key == null ? { ...session } : { [key]: session[key] }; },
      async set(value) { Object.assign(session, value); },
      async remove(key) { delete session[key]; },
    } },
  };
  return { session, calls, tabs };
}

test('DeepSeek 同窗分屏只绑定本次题库与目标文档，不能向其他文档转交 TXT，退出即解绑', async (context) => {
  const mock = installMock(context);
  const session = crypto.randomUUID();
  const path = `/a/chat/s/${crypto.randomUUID()}`;
  const send = (msg, sender = { ...deepseek, url: `${origin}${path}#ac-bridge=${session}` }) => handleDeepSeek({ session, ...msg }, sender);
  const ready = { type: 'status', state: 'ready' };
  const ask = { type: 'request' };
  assert.equal((await send(ready)).ok, false);
  for (const bad of ['//example.org', `${path}?private`, '/anything']) {
    assert.equal((await send({ type: 'open', path: bad }, owner)).ok, false);
  }
  assert.equal((await send({ type: 'open', path }, owner)).ok, true);
  assert.deepEqual(mock.calls[0], { url: 'about:blank', windowId: 10, active: false, splitWithTabId: 1 });
  assert.equal(mock.calls[1].url, `${origin}${path}#ac-bridge=${session}`);
  assert.equal(mock.tabs.get(1).splitViewId, mock.tabs.get(2).splitViewId);
  assert.equal(mock.tabs.get(1).windowId, mock.tabs.get(2).windowId);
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
  assert.deepEqual(mock.session, { 'ac-deepseek:1': { ownerTab: 1, childTab: 2, splitViewId: 41 } });
  const next = crypto.randomUUID();
  assert.equal((await send({ type: 'open', session: next, path: '/' }, owner)).ok, true);
  assert.equal(mock.calls.at(-1).msg.channel, 'ac-deepseek-reopen');
  assert.equal(mock.tabs.size, 2);
  assert.equal((await send(ready)).ok, false);
  assert.equal((await send({ ...ready, session: next })).ok, true);
  mock.tabs.get(2).splitViewId = -1;
  assert.equal((await send({ type: 'verify', session: next })).ok, false);
  assert.equal((await send({ ...ask, session: next })).ok, false);
});

test('浏览器无分屏接口、已占用或分屏未创建时不会导航到 DeepSeek', async (context) => {
  const mock = installMock(context);
  const open = () => handleDeepSeek({ type: 'open', session: crypto.randomUUID(), path: '/' }, owner);
  delete chrome.tabs.SPLIT_VIEW_ID_NONE;
  assert.equal((await open()).state, 'incompatible');
  chrome.tabs.SPLIT_VIEW_ID_NONE = -1;
  mock.tabs.get(1).splitViewId = 101;
  assert.equal((await open()).state, 'conflict');
  mock.tabs.get(1).splitViewId = -1;
  chrome.tabs.create = async () => {
    mock.tabs.set(2, { id: 2, splitViewId: -1 });
    return mock.tabs.get(2);
  };
  assert.equal((await open()).state, 'incompatible');
  assert.equal(mock.tabs.size, 1);
  assert.deepEqual(mock.calls, []);
});

test('开发版内嵌只允许本地题库主动关联的文档获取和更新 TXT，关闭即清理', async (context) => {
  const mock = installMock(context);
  const local = { ...owner, url: 'http://127.0.0.1:3173/problems/atcoder/abc001_1' };
  const session = crypto.randomUUID();
  const frame = { ...deepseek, frameId: 4, tab: { id: 1, url: local.url } };
  const send = (type, sender, fields = {}) => handleDeepSeek({ type, mode: 'embed', session, ...fields }, sender);
  assert.equal((await send('open', owner, { path: '/' })).ok, false);
  assert.equal((await send('status', frame, { state: 'ready' })).ok, false);
  assert.equal((await send('open', local, { path: '/' })).ok, true);
  assert.equal(mock.calls.length, 0);
  assert.equal((await send('refresh', local)).ok, false);
  assert.equal((await send('status', frame, { state: 'ready' })).ok, true);
  assert.equal((await send('request', { ...frame, documentId: 'another' })).ok, false);
  assert.equal((await send('request', frame)).text, '本次 TXT');
  assert.equal((await send('refresh', { ...local, documentId: 'other' })).ok, false);
  assert.equal((await send('refresh', local)).ok, true);
  assert.equal(mock.calls.at(-1).msg.channel, 'ac-deepseek-refresh');
  assert.deepEqual(mock.calls.at(-1).target, { documentId: frame.documentId });
  assert.doesNotMatch(JSON.stringify(mock.session), /本次 TXT/);
  assert.equal((await send('close', local)).ok, true);
  assert.equal((await send('request', frame)).ok, false);
  assert.deepEqual(mock.session, {});
});

test('DeepSeek 子框架在题库页外无效，关闭标签后失效', async (context) => {
  const mock = installMock(context);
  assert.equal(supportsDeepSeekSplit(), true);
  const session = crypto.randomUUID();
  const frame = { ...deepseek, frameId: 1, tab: { id: 1, url: owner.url } };
  const ready = { type: 'status', state: 'ready', session };
  assert.equal((await handleDeepSeek(ready, { ...frame, tab: { id: 3, url: 'https://other.com' } })).ok, false);
  assert.equal((await handleDeepSeek(ready, frame)).ok, false);
  assert.equal((await handleDeepSeek({ type: 'open', session, path: '/' }, owner)).ok, true);
  const top = { ...deepseek, url: `${origin}/#ac-bridge=${session}` };
  assert.equal((await handleDeepSeek({ type: 'status', state: 'ready', session }, top)).ok, true);
  await removeDeepSeekTab(1);
  assert.deepEqual(mock.session, {});
  assert.equal((await handleDeepSeek({ type: 'request', session }, top)).ok, false);
});
