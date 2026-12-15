import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { resolveOriginUrls } from '../lib/origin-platforms.mjs';

const site = 'https://ac.yslsy.top/';
const nowcoder = resolveOriginUrls('nowcoder', 'nc141882pa');
const luogu = resolveOriginUrls('luogu', 'P1000');
const atcoder = resolveOriginUrls('atcoder', 'arc060_a', { contestId: 'abc044' });
const codeforces = resolveOriginUrls('codeforces', '123A');
const gym = resolveOriginUrls('cf-gyms', '123A');
const code = 'int main() {}';
const saved = Object.fromEntries(['chrome', 'document', 'window', 'location'].map((key) => [key, globalThis[key]]));
after(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete globalThis[key];
    else globalThis[key] = value;
  }
});

let handleMessage;
let tabId = 0;
globalThis.chrome = {
  runtime: {
    onInstalled: { addListener() {} },
    onMessage: { addListener(callback) { handleMessage = callback; } },
  },
  tabs: { async sendMessage() {} },
  storage: { local: { async get() { return {}; } } },
  scripting: {},
};
await import('../extensions/ac-bridge/src/background.js');

function mockFrame(context, problem, { captcha = false, editor = null, available = true } = {}) {
  const tab = { id: ++tabId, url: site };
  const injections = [];
  const clicks = [];
  const source = { value: '', dispatchEvent() {} };
  const comment = { value: 'comment' };
  const option = (value) => ({ value, textContent: value === '77' ? 'C++17' : value });
  const task = { options: ['OTHER', problem.problemIndex].map(option), value: 'OTHER', dispatchEvent() {} };
  const language = { options: ['3', '77'].map(option), value: '3', dispatchEvent() {} };
  const wrongLanguage = { options: [option('3')], value: '3', dispatchEvent() {} };
  const group = { matches: () => false, querySelector: () => language };
  const button = {
    id: 'submit', hasAttribute: () => false, getClientRects: () => [{}],
    click: () => clicks.push([task.value, language.value, source.value]),
  };
  const form = {
    action: problem.submitUrl, isConnected: true, contains: (element) => element === group,
    querySelector(selector) {
      if (selector.includes('data.TaskScreenName') && problem.platform === 'atcoder') return task;
      if (selector.includes('submittedProblemIndex') && ['codeforces', 'cf-gyms'].includes(problem.platform)) return task;
      if (selector.includes('programTypeId')) return language;
      if (selector.includes('data.LanguageId')) return wrongLanguage;
      if (selector.includes('textarea[name="source"]')) return available ? source : editor;
      if (selector.includes('challenge-form') && captcha) return {};
      return null;
    },
    querySelectorAll(selector) {
      if (selector.startsWith('textarea[name="source"]')) return available ? [source] : [];
      if (selector === 'textarea') return [comment];
      if (selector.includes('.monaco-editor')) return editor ? [editor] : [];
      if (selector.startsWith('button')) return [button];
      return [];
    },
  };
  for (const element of [task, language, button]) element.form = form;
  globalThis.document = {
    ...form,
    getElementById: (id) => id === `select-lang-${problem.problemIndex}` ? group : null,
  };
  globalThis.window = { HTMLTextAreaElement: class {} };
  globalThis.location = new URL(problem.submitUrl);
  chrome.scripting.executeScript = async ({ target, func, args }) => {
    injections.push(target);
    return [{ result: await func(...args) }];
  };
  context.mock.method(globalThis, 'setTimeout', (callback) => queueMicrotask(callback));
  const announce = (url = problem.submitUrl, frameId = 1, type = 'ORIGIN_FRAME_HELLO', documentId = String(frameId)) =>
    new Promise((resolve) => handleMessage({ channel: 'ac-bridge-origin', type }, { tab, frameId, documentId, url }, resolve));
  const fill = (overrides = {}) => new Promise((resolve) => handleMessage({
    channel: 'ac-bridge-site', type: 'FILL_FRAME', payload: { ...problem, code, langId: '77', ...overrides },
  }, { tab, frameId: 0, url: site }, resolve));
  return { announce, fill, injections, clicks, source, comment, task, language, wrongLanguage, button };
}

test('牛客首次填码等待正确窗口，不匹配同前缀题号、不同场次或另一平台', async (context) => {
  const frame = mockFrame(context, nowcoder);
  await frame.announce(nowcoder.submitUrl + '1', 1);
  await frame.announce(nowcoder.submitUrl.replace('141882', '141883'), 2);
  await frame.announce(luogu.submitUrl, 3);
  const pending = frame.fill();
  assert.equal(frame.injections.length, 0);
  await frame.announce(nowcoder.submitUrl, 4);
  assert.equal((await pending).ok, true);
  assert.deepEqual(frame.injections.map((target) => target.documentIds), [['4']]);
  assert.equal(frame.source.value, code);
  assert.equal(frame.comment.value, 'comment');
  await frame.announce(nowcoder.submitUrl, 4, 'ORIGIN_FRAME_GONE');
  assert.equal((await frame.fill()).ok, false);
  assert.equal(frame.injections.length, 1);
});

test('同一窗口导航后不再使用旧路径，注入时再次核对页面', async (context) => {
  const frame = mockFrame(context, nowcoder);
  await frame.announce();
  const other = nowcoder.submitUrl.replace(/A$/, 'B');
  await frame.announce(other, 1, 'ORIGIN_FRAME_STATE');
  assert.equal((await frame.fill()).ok, false);
  assert.equal(frame.injections.length, 0);
  await frame.announce(nowcoder.submitUrl, 1, 'ORIGIN_FRAME_STATE');
  globalThis.location = new URL(other);
  assert.equal((await frame.fill()).ok, false);
  assert.equal(frame.injections.length, 1);
  assert.equal(frame.source.value, '');
});

test('洛谷兼容 #submit，不操作评论框或其他 Monaco 模型', async (context) => {
  const editor = { matches: (selector) => selector === '.monaco-editor', getClientRects: () => [{}] };
  const frame = mockFrame(context, luogu, { editor, available: false });
  await frame.announce(luogu.statementUrl);
  const writes = [];
  const selected = { setValue: (value) => writes.push(value) };
  window.monaco = { editor: { getModels: () => [{ setValue: () => writes.push('other') }, selected] } };
  assert.equal((await frame.fill()).ok, false);
  assert.deepEqual(writes, []);
  window.monaco.editor.getEditors = () => [{ getDomNode: () => editor, getModel: () => selected }];
  const result = await frame.fill();
  assert.equal(result.ok, true);
  assert.match(result.warning, /核对语言/);
  assert.deepEqual(writes, [code]);
  assert.equal(frame.comment.value, 'comment');
});

test('CF/Gym 同域同场号按路径与题目参数隔离，目标语言缺失则不回退', async (context) => {
  const frame = mockFrame(context, gym);
  await frame.announce(codeforces.submitUrl, 1);
  await frame.announce(gym.submitUrl + '1', 2);
  assert.equal((await frame.fill()).ok, false);
  assert.equal((await frame.fill({ submitUrl: codeforces.submitUrl })).ok, false);
  assert.equal((await frame.fill({ submitUrl: gym.submitUrl.replace('https:', 'http:') })).ok, false);
  assert.equal(frame.injections.length, 0);
  await frame.announce(gym.submitUrl, 3);
  assert.equal((await frame.fill({ langId: '55', langHints: { cpp: ['C++'] }, siteLang: 'cpp' })).ok, false);
  assert.equal(frame.source.value, '');
  assert.equal((await frame.fill()).ok, true);
  assert.equal(frame.language.value, '77');
  assert.equal(frame.task.value, 'A');
  frame.task.options.pop();
  frame.source.value = 'unchanged';
  assert.equal((await frame.fill()).ok, false);
  assert.equal(frame.source.value, 'unchanged');
});

test('AtCoder 仅选择本题语言，确认后只点一次提交；按钮禁用时拒绝点击', async (context) => {
  const frame = mockFrame(context, atcoder);
  await frame.announce();
  const request = { triggerSubmit: true, requireSubmitPath: '/contests/abc044/submit' };
  const result = await frame.fill(request);
  assert.equal(result.submitted, true);
  assert.deepEqual(frame.clicks, [['arc060_a', '77', code]]);
  assert.equal(frame.wrongLanguage.value, '3');
  frame.button.disabled = true;
  assert.equal((await frame.fill(request)).ok, false);
  assert.equal(frame.clicks.length, 1);
});

test('AtCoder 未完成验证时保留已填的代码，不提交也不重试', async (context) => {
  const frame = mockFrame(context, atcoder, { captcha: true });
  await frame.announce();
  const result = await frame.fill({ triggerSubmit: true });
  assert.equal(result.needUser, 'captcha');
  assert.equal(result.filled, true);
  assert.equal(frame.source.value, code);
  assert.equal(frame.injections.length, 1);
  assert.equal(frame.clicks.length, 0);
});
