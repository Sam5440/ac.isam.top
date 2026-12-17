/**
 * AC 题库原站联动扩展 · MV3 薄原语 Background Service Worker
 *
 * 设计原则（完全符合 Microsoft Edge Add-ons / Chrome Web Store MV3 规范）：
 * - 扩展内不包含任何各 OJ 平台的业务解析与提交编排逻辑，也不执行任何远程代码；
 * - 仅提供受严格域名白名单约束的 6 个固定原语：
 *   1. HELLO            握手与能力声明
 *   2. FETCH            仅向白名单 OJ 域名发起带会话 Cookie 的 GET/POST，返回纯文本
 *   3. FILL_FRAME       使用内置写死的编辑器填充函数写入代码/语言（遇未通过验证码绝不提交）
 *   4. CONFIGURE_FRAME  切换原站内嵌页精简顶栏
 *   5. SYNC_COOKIES     按用户配置同步白名单 OJ 会话 Cookie（SameSite=None）
 *   6. DEEPSEEK_API / DEEPSEEK_ABORT  仅代理 ac.yslsy.top 发起的 chat.deepseek.com/api/v0/ 请求并附带官网登录态与 Cookie
 */

import {
  ALLOWED_FETCH_METHODS,
  ALLOWED_FETCH_REQUEST_HEADERS,
  EXPOSED_RESPONSE_HEADERS,
  EXTENSION_VERSION,
  isAllowedOriginRequestUrl,
  isAllowedSiteUrl,
  loadExtSettings,
  PLATFORM_SPECS,
  platformByHostname,
  saveExtSettings,
  STORE_BUILD,
} from './config.js';
import {
  getAllPlatformsAuthStatus,
  installCookieListener,
  syncAllPlatformCookies,
  syncPlatformCookies,
} from './cookies.js';
import { cancelTabFetches, readResponseText, runFetchTask } from './fetch-response.js';
import {
  checkDeepSeekAuthStatus,
  clearDeepSeekAuthState,
  clearDeepSeekCookieRule,
  getDeepSeekAuth,
  getDeepSeekAuthSummary,
  handleDeepSeekAuthMessage,
  performDeepSeekRequest,
} from './deepseek.js';

const CUSTOM_CS_ID = 'ac-bridge-custom-origin';

let openingPrompt = false;

async function openPreferencePopup(sender, manual) {
  if (sender.frameId !== 0 || !sender.tab?.active || !isAllowedSiteUrl(sender.url)) return { ok: false };
  if (openingPrompt) return { ok: true, skipped: true };
  openingPrompt = true;
  try {
    const settings = await loadExtSettings();
    if (settings.cookieCompat) return { ok: true, skipped: true };
    if (!manual) {
      const { hideLoginPrompt } = await chrome.storage.local.get('hideLoginPrompt');
      const { loginPromptShown } = await chrome.storage.session.get('loginPromptShown');
      if (hideLoginPrompt || loginPromptShown) return { ok: true, skipped: true };
    }
    await chrome.action.openPopup({ windowId: sender.tab.windowId });
    await chrome.storage.session.set({ loginPromptShown: true });
    return { ok: true };
  } finally {
    openingPrompt = false;
  }
}

const tabFrames = new Map(); // tabId -> Map<frameId, { platform, url, lastSnapSig, updatedAt }>
const tabCompactPref = new Map(); // tabId -> boolean
const deepSeekControllers = new Map(); // `${tabId}:${requestId}` -> AbortController
let rulesSyncQueue = Promise.resolve();

function registerOriginFrame(tabId, frameId, info) {
  if (!tabFrames.has(tabId)) tabFrames.set(tabId, new Map());
  const prev = tabFrames.get(tabId).get(frameId);
  tabFrames.get(tabId).set(frameId, { ...prev, ...info, updatedAt: Date.now() });
}

chrome.tabs?.onRemoved?.addListener((tabId) => {
  cancelTabFetches(tabId);
  for (const [key, controller] of deepSeekControllers) {
    if (!key.startsWith(`${tabId}:`)) continue;
    try {
      controller.abort();
    } catch {}
    deepSeekControllers.delete(key);
  }
  tabFrames.delete(tabId);
  tabCompactPref.delete(tabId);
});

/**
 * 固定内置的 MAIN world 编辑器填码原语（绝不执行远程代码，绝不绕过任何验证码）。
 */
async function mainWorldFillEditor(payload) {
  const { code, langId, langLabel, problemIndex, siteLang, langHints, triggerSubmit, platform, pageUrl } = payload;
  const result = {
    ok: false,
    editorKind: null,
    langChanged: false,
    submitted: false,
    filled: false,
    needUser: null,
    error: null,
  };
  const fail = (error) => ({ ...result, ok: false, error });
  const stillOnTarget = () => location.href.split('#')[0] === pageUrl;
  if (!stillOnTarget()) return fail('原站窗口已切换页面，请重新打开本题提交页');

  const hasToken = (selector) =>
    Array.from(document.querySelectorAll(selector)).some(
      (el) => String(el?.value ?? el?.textContent ?? '').trim().length > 0,
    );
  const hasUnpassedCaptcha = () => {
    if (document.querySelector('#challenge-form, #cf-challenge-form')) return true;
    if (
      document.querySelector(
        'iframe[src*="challenges.cloudflare.com"], iframe[src*="turnstile"], .cf-turnstile, #cf-turnstile, .cf-challenge[data-sitekey], .cf-challenge',
      ) &&
      !hasToken('input[name="cf-turnstile-response"]')
    ) {
      return true;
    }
    if (document.querySelector('iframe[src*="recaptcha"], .g-recaptcha') && !hasToken('textarea[name="g-recaptcha-response"]')) {
      return true;
    }
    if (document.querySelector('iframe[src*="hcaptcha"], .h-captcha') && !hasToken('textarea[name="h-captcha-response"]')) {
      return true;
    }
    if (document.querySelector('.geetest_holder, .geetest_panel, #captcha') && !hasToken('input[name="geetest_challenge"]')) {
      return true;
    }
    return false;
  };
  const choose = (select, value) => {
    if (!select || select.disabled || !Array.from(select.options).some((option) => !option.disabled && option.value === value)) return false;
    if (select.value !== value) {
      select.value = value;
      select.dispatchEvent(new Event('input', { bubbles: true }));
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }
    return select.value === value;
  };
  const atcoder = platform === 'atcoder';
  const standardForm = atcoder || platform === 'codeforces' || platform === 'cf-gyms';
  const taskName = atcoder ? 'data.TaskScreenName' : 'submittedProblemIndex';
  const taskSelector = `select[name="${taskName}"]`;
  const taskSelect = standardForm && document.querySelector(taskSelector);
  if (standardForm && !choose(taskSelect, problemIndex)) return fail('原站提交表单中未找到本题，已停止填码');
  const form = taskSelect?.form || document;
  const getLanguage = () => {
    if (atcoder) {
      const group = document.getElementById(`select-lang-${problemIndex}`);
      if (group && form.contains(group)) return group.matches('select') ? group : group.querySelector('select');
      return form.querySelector('select[name="data.LanguageId"]');
    }
    if (standardForm) return form.querySelector('select[name="programTypeId"]');
    return form.querySelector('select[name="language"], select[name="languageId"], select[name="lang"], select#language');
  };
  const langSelect = getLanguage();
  let language = String(langId ?? '');
  if (langSelect) {
    if (!language) {
      const hints = langLabel ? [langLabel] : langHints?.[siteLang] || [];
      for (const hint of hints) {
        const match = Array.from(langSelect.options).find((option) => !option.disabled && option.textContent.toLowerCase().includes(hint.toLowerCase()));
        if (match) {
          language = match.value;
          break;
        }
      }
    }
    result.langChanged = langSelect.value !== language;
    if (!language || !choose(langSelect, language)) return fail('原站提交表单未提供所选语言，已停止填码');
  } else if (standardForm || triggerSubmit) {
    return fail('无法确认原站提交语言，请在原站手动操作');
  } else {
    result.warning = '已填入代码，请在原站核对语言后手动提交';
  }
  const matchesSelection = () => stillOnTarget() && (!taskSelect || (document.querySelector(taskSelector) === taskSelect && taskSelect.value === problemIndex)) &&
    (!langSelect || (getLanguage() === langSelect && langSelect.value === language));
  if (!matchesSelection()) return fail('原站题目或语言已改变，已停止填码');

  const sourceSelector = 'textarea[name="source"], textarea[name="sourceCode"], textarea[name="code"], textarea#sourceCode, textarea#editor, textarea#code';
  const editorSelector = '.monaco-editor, .ace_editor, .CodeMirror, .cm-editor';
  for (let attempt = 0; attempt < 20 && !form.querySelector(`${sourceSelector}, ${editorSelector}`); attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    if (!matchesSelection()) return fail('原站已切换题目或语言，已取消填码');
  }
  const editors = Array.from(form.querySelectorAll(editorSelector)).filter((editor) => editor.getClientRects().length);
  if (editors.length > 1) return fail('原站有多个可见编辑器，无法确定填码位置');
  const [editor] = editors;
  if (typeof code === 'string' && code.length > 0) {
    if (editor?.matches('.monaco-editor') && window.monaco?.editor) {
      try {
        const api = window.monaco.editor;
        const active = api.getEditors?.().find((item) => item.getDomNode() === editor);
        const models = active ? [active.getModel()] : api.getModels();
        if (models.length === 1 && models[0]) {
          models[0].setValue(code);
          result.ok = true;
          result.editorKind = 'monaco';
        }
      } catch {}
    }

    if (!result.ok && editor?.matches('.ace_editor') && window.ace) {
      try {
        window.ace.edit(editor).setValue(code, -1);
        result.ok = true;
        result.editorKind = 'ace';
      } catch {}
    }

    if (!result.ok && editor?.CodeMirror) {
      try {
        editor.CodeMirror.setValue(code);
        result.ok = true;
        result.editorKind = 'codemirror5';
      } catch {}
    }

    if (!result.ok && editor?.matches('.cm-editor')) {
      try {
        const view = editor.cmView?.view || editor.querySelector('.cm-content')?.cmView?.view;
        if (view && typeof view.dispatch === 'function') {
          view.dispatch({
            changes: { from: 0, to: view.state.doc.length, insert: code },
          });
          result.ok = true;
          result.editorKind = 'codemirror6';
        }
      } catch {}
    }

    if (editor && !result.ok) return fail('无法确认原站编辑器，请在原站手动填码');
    const sources = Array.from(form.querySelectorAll(sourceSelector)).filter((field) => !field.disabled && !field.readOnly);
    const codeTa = sources.length === 1 ? sources[0] : null;
    if (codeTa && (!editor || standardForm)) {
      try {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
        if (setter) setter.call(codeTa, code);
        else codeTa.value = code;
        codeTa.dispatchEvent(new Event('input', { bubbles: true }));
        codeTa.dispatchEvent(new Event('change', { bubbles: true }));
        if (!result.ok) {
          result.ok = true;
          result.editorKind = 'textarea';
        }
      } catch {}
    }
  }

  if (!result.ok) {
    result.error = '当前内嵌网页中未检测到代码输入框（可能尚未加载完或当前处于纯题面视图）';
    return result;
  }
  result.filled = true;

  // 3. 如显式要求提交（仅限无未完成验证码场景）
  if (triggerSubmit) {
    if (hasUnpassedCaptcha()) {
      result.ok = false;
      result.needUser = 'captcha';
      result.error = '已填入代码，但检测到尚未通过的人机验证，请在下方内嵌页面完成验证后点击提交';
      return result;
    }
    if (!matchesSelection() || form === document || !form.isConnected || langSelect.form !== form) {
      return fail('无法确认当前题目、语言或表单，已停止提交');
    }
    const action = new URL(form.action, location.href);
    if (action.origin !== location.origin || action.pathname !== location.pathname) return fail('原站提交表单地址不匹配，已停止提交');
    const btns = Array.from(form.querySelectorAll('button, input[type="submit"]')).filter((button) =>
      !button.disabled && button.form === form && !button.hasAttribute('formaction') && button.getClientRects().length);
    const submitBtn =
      btns.find((b) => b.id === 'submit' || b.id === 'singlePageSubmitButton') ||
      btns.find((b) => {
        const txt = (b.textContent || b.value || '').trim();
        return /^(提交|提交代码|保存并提交|Submit|Submit Code)$/i.test(txt) && !b.disabled;
      });
    if (submitBtn) {
      submitBtn.click();
      result.submitted = true;
    } else {
      result.error = '已填入代码，但未找到提交按钮，请直接在下方内嵌网页点击提交';
    }
  }

  return result;
}

function fillTarget(payload) {
  const { platform, submitUrl, requireSubmitPath, problemIndex } = payload;
  const spec = PLATFORM_SPECS[platform];
  if (!spec || !problemIndex || !URL.canParse(submitUrl)) return null;
  const url = new URL(submitUrl);
  if (url.origin !== spec.origin || url.username || url.password || platformByHostname(url.hostname, url.href) !== platform) return null;
  if (requireSubmitPath && requireSubmitPath !== url.pathname) return null;
  const parameter = platform === 'atcoder' ? 'taskScreenName' :
    platform === 'codeforces' || platform === 'cf-gyms' ? 'submittedProblemIndex' : null;
  if (parameter) {
    if (!url.pathname.endsWith('/submit') || url.searchParams.get(parameter) !== problemIndex || url.searchParams.getAll(parameter).length !== 1) return null;
  } else if (url.pathname.split('/').at(-1) !== problemIndex) return null;
  return url;
}

function pickOriginFrame(tabId, platform, target) {
  let best = null;
  for (const [frameId, info] of tabFrames.get(tabId) || []) {
    if (info.platform !== platform || !URL.canParse(info.url)) continue;
    const actual = new URL(info.url);
    if (actual.origin !== target.origin || actual.pathname !== target.pathname) continue;
    if ([...target.searchParams].some(([name, value]) => actual.searchParams.get(name) !== value || actual.searchParams.getAll(name).length !== 1)) continue;
    if (!best || info.updatedAt >= best.updatedAt) best = { frameId, ...info };
  }
  return best;
}

async function fillOriginFrame(tabId, payload, triggerSubmit = false) {
  const target = fillTarget(payload);
  if (!target) return { ok: false, error: '原站地址与题目不匹配，请刷新题目页后重试' };
  let frame = pickOriginFrame(tabId, payload.platform, target);
  for (let attempt = 0; !frame && attempt < 40; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    frame = pickOriginFrame(tabId, payload.platform, target);
  }
  if (!frame) return { ok: false, error: '未找到本题的原站提交页，请先在下方加载本题提交页' };
  try {
    const frameTarget = frame.documentId ? { documentIds: [frame.documentId] } : { frameIds: [frame.frameId] };
    const injected = await chrome.scripting.executeScript({
      target: { tabId, ...frameTarget },
      world: 'MAIN',
      func: mainWorldFillEditor,
      args: [{ ...payload, triggerSubmit, pageUrl: frame.url.split('#')[0] }],
    });
    const out = injected?.[0]?.result;
    if (!out) return { ok: false, error: '无法访问内嵌窗口脚本环境' };
    if (triggerSubmit && !out.submitted) {
      return {
        ok: false,
        needUser: out.needUser || null,
        filled: Boolean(out.filled),
        error: out.error || '未能在内嵌页面触发提交按钮',
      };
    }
    return out;
  } catch (err) {
    return { ok: false, error: err?.message || '向内嵌原站填码失败' };
  }
}

/**
 * 薄原语 FETCH：仅允许向白名单 OJ 域名（含用户显式授权的自定义域名）发 GET/POST 请求，
 * 过滤请求头与响应头，仅返回纯 HTTP 文本数据，绝不执行任何远程脚本。
 */
async function executeAllowlistedFetch(payload, signal) {
  const settings = await loadExtSettings();
  const url = String(payload?.url || '');
  if (!isAllowedOriginRequestUrl(url, settings.customDomains)) {
    return { ok: false, error: '目标地址不在已授权的 OJ 域名白名单内' };
  }

  const method = String(payload?.method || 'GET').toUpperCase();
  if (!ALLOWED_FETCH_METHODS.has(method)) {
    return { ok: false, error: `不支持的请求方法：${method}` };
  }

  const headers = {};
  if (payload?.headers && typeof payload.headers === 'object') {
    for (const [k, v] of Object.entries(payload.headers)) {
      const lower = String(k || '').toLowerCase();
      if (ALLOWED_FETCH_REQUEST_HEADERS.has(lower) && typeof v === 'string') {
        headers[k] = v.slice(0, 4096);
      }
    }
  }

  if (payload?.platform) {
    await syncPlatformCookies(payload.platform).catch(() => {});
  }

  const init = {
    method,
    credentials: 'include',
    redirect: 'follow',
    headers,
  };
  if (method === 'POST' && typeof payload?.body === 'string') {
    init.body = payload.body;
  }

  signal.throwIfAborted();
  const res = await fetch(url, { ...init, signal });
  const text = await readResponseText(res, signal);

  const exposedHeaders = {};
  for (const name of EXPOSED_RESPONSE_HEADERS) {
    const val = res.headers?.get?.(name);
    if (val != null) exposedHeaders[name] = val;
  }

  return {
    ok: true,
    data: {
      status: res.status,
      url: res.url || url,
      headers: exposedHeaders,
      text,
    },
  };
}

/**
 * 动态注册规则与自定义域内容脚本：
 * 1) 为扩展自身发出的 OJ API 请求补全目标站 Origin/Referer；
 * 2) 为用户在选项页授权的自定义新 OJ 域名自动注册 sub_frame 放行规则与 content-origin.js。
 */
async function syncDynamicRulesAndScripts() {
  const failures = [];
  const settings = await loadExtSettings();
  const siteInitiators = STORE_BUILD ? ['ac.yslsy.top'] : ['ac.yslsy.top', 'localhost', '127.0.0.1'];

  if (chrome.declarativeNetRequest?.updateDynamicRules) {
    const existing = await chrome.declarativeNetRequest.getDynamicRules();
    const removeRuleIds = existing.map((r) => r.id);
    const addRules = [];
    let nextId = 100;

    const seenOrigins = new Set();
    for (const spec of Object.values(PLATFORM_SPECS)) {
      if (!spec.origin || seenOrigins.has(spec.origin)) continue;
      seenOrigins.add(spec.origin);
      addRules.push({
        id: nextId++,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          requestHeaders: [
            { header: 'origin', operation: 'set', value: spec.origin },
            { header: 'referer', operation: 'set', value: `${spec.origin}/` },
          ],
        },
        condition: {
          requestDomains: spec.domains,
          initiatorDomains: [chrome.runtime.id],
          resourceTypes: ['xmlhttprequest', 'other'],
        },
      });
    }

    addRules.push({
      id: nextId++,
      priority: 1,
      action: {
        type: 'modifyHeaders',
        requestHeaders: [
          { header: 'origin', operation: 'set', value: 'https://chat.deepseek.com' },
          { header: 'referer', operation: 'set', value: 'https://chat.deepseek.com/' },
        ],
      },
      condition: {
        requestDomains: ['chat.deepseek.com'],
        initiatorDomains: [chrome.runtime.id],
        resourceTypes: ['xmlhttprequest', 'other'],
      },
    });

    if (settings.customDomains.length > 0) {
      addRules.push({
        id: 200,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          responseHeaders: [
            { header: 'x-frame-options', operation: 'remove' },
            { header: 'content-security-policy', operation: 'remove' },
            { header: 'content-security-policy-report-only', operation: 'remove' },
            { header: 'cross-origin-opener-policy', operation: 'remove' },
            { header: 'cross-origin-embedder-policy', operation: 'set', value: 'credentialless' },
            { header: 'cross-origin-resource-policy', operation: 'set', value: 'cross-origin' },
          ],
        },
        condition: {
          requestDomains: settings.customDomains,
          initiatorDomains: siteInitiators,
          resourceTypes: ['sub_frame'],
        },
      });

      for (const domain of settings.customDomains) {
        addRules.push({
          id: nextId++,
          priority: 1,
          action: {
            type: 'modifyHeaders',
            requestHeaders: [
              { header: 'origin', operation: 'set', value: `https://${domain}` },
              { header: 'referer', operation: 'set', value: `https://${domain}/` },
            ],
          },
          condition: {
            requestDomains: [domain],
            initiatorDomains: [chrome.runtime.id],
            resourceTypes: ['xmlhttprequest', 'other'],
          },
        });
      }
    }

    try {
      await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules });
    } catch (err) {
      failures.push('动态规则');
      console.warn('[ac-bridge] updateDynamicRules warning:', err);
    }
  }

  if (chrome.scripting?.registerContentScripts && chrome.scripting?.unregisterContentScripts) {
    try {
      const filter = { ids: [CUSTOM_CS_ID] };
      const registered = await chrome.scripting.getRegisteredContentScripts(filter);
      if (registered.length) await chrome.scripting.unregisterContentScripts(filter);
      if (settings.customDomains.length > 0) {
        const matches = settings.customDomains.map((d) => `https://${d}/*`);
        await chrome.scripting.registerContentScripts([
          {
            id: CUSTOM_CS_ID,
            matches,
            js: ['src/content-origin.js'],
            allFrames: true,
            runAt: 'document_idle',
          },
        ]);
      }
    } catch (err) {
      failures.push('内容脚本');
      console.warn('[ac-bridge] registerContentScripts warning:', err);
    }
  }
  return failures;
}

async function handleSiteBridgeRequest(msg, sender) {
  const { type, payload = {} } = msg;
  const tabId = sender.tab?.id;

  if (type === 'DEEPSEEK_ABORT') {
    const id = String(payload?.id || '');
    if (tabId != null && id) {
      const key = `${tabId}:${id}`;
      const controller = deepSeekControllers.get(key);
      if (controller) {
        try {
          controller.abort();
        } catch {}
        deepSeekControllers.delete(key);
      }
    }
    return { ok: true };
  }

  if (type === 'DEEPSEEK_API') {
    const id = String(payload?.id || '');
    if (tabId == null || !id || id.length > 128) return { ok: false, error: 'DeepSeek 代理请求参数无效' };
    const key = `${tabId}:${id}`;
    const controller = new AbortController();
    deepSeekControllers.set(key, controller);
    const pushAck = () => {
      try {
        chrome.tabs
          ?.sendMessage?.(
            tabId,
            { channel: 'ac-bridge-push', type: 'DEEPSEEK_ACK', payload: { id } },
            { frameId: 0 },
          )
          ?.catch?.(() => {});
      } catch {}
    };
    pushAck();
    const keepalive = setInterval(pushAck, 20000);
    const timeout = setTimeout(() => {
      try {
        controller.abort();
      } catch {}
    }, 300000);
    try {
      await rulesSyncQueue.catch(() => {});
      return await performDeepSeekRequest(payload, {
        signal: controller.signal,
        sendChunk: async (text) => {
          try {
            await chrome.tabs.sendMessage(
              tabId,
              { channel: 'ac-bridge-push', type: 'DEEPSEEK_CHUNK', payload: { id, text } },
              { frameId: 0 },
            );
          } catch {}
        },
      });
    } finally {
      clearInterval(keepalive);
      clearTimeout(timeout);
      deepSeekControllers.delete(key);
    }
  }

  if (type === 'HELLO') {
    const settings = await loadExtSettings();
    return {
      ok: true,
      ready: {
        impl: 'extension',
        architecture: 'thin-primitives',
        version: EXTENSION_VERSION,
        caps: ['frame', 'fetch', 'fill', 'cookies', 'snapshot', 'loginPrompt', 'DEEPSEEK_API', 'AUTH_STATUS'],
        platforms: Object.keys(PLATFORM_SPECS),
        customDomains: settings.customDomains,
        cookieCompat: settings.cookieCompat,
        deepseekCookieSync: settings.deepseekCookieSync,
        deepseekBgTab: settings.deepseekBgTab,
      },
    };
  }

  if (type === 'FETCH') {
    try {
      return await runFetchTask(tabId, (signal) => executeAllowlistedFetch(payload, signal));
    } catch (error) {
      const message = error?.message || '原站请求失败';
      const uncertain = String(payload?.method).toUpperCase() === 'POST';
      return { ok: false, error: uncertain ? `${message}。提交结果未知，请先查看原站提交记录，避免重复提交。` : message };
    }
  }

  if (type === 'SYNC_COOKIES') {
    const res = payload.platform ? await syncPlatformCookies(payload.platform) : await syncAllPlatformCookies();
    return { ok: true, data: res };
  }

  if (type === 'GET_AUTH_STATUS') {
    const scope = payload?.scope === 'platforms' || payload?.scope === 'deepseek' ? payload.scope : 'all';
    const sync = payload?.sync !== false;
    const verify = payload?.verify !== false;
    const force = Boolean(payload?.force);
    const ignoreCooldown = Boolean(payload?.ignoreCooldown);
    const settings = await loadExtSettings();
    const data = { cookieCompat: settings.cookieCompat };
    if (scope === 'all' || scope === 'platforms') {
      data.platforms = await getAllPlatformsAuthStatus({ autoSync: sync });
    }
    if (scope === 'all' || scope === 'deepseek') {
      await rulesSyncQueue.catch(() => {});
      data.deepseek = await checkDeepSeekAuthStatus({
        sync,
        verify,
        force,
        ignoreCooldown,
        maxAttempts: payload?.maxAttempts,
        timeoutMs: payload?.timeoutMs,
      });
    }
    return { ok: true, data };
  }

  if (type === 'CONFIGURE_FRAME') {
    if (tabId != null) {
      tabCompactPref.set(tabId, Boolean(payload.compactOrigin));
      const frames = tabFrames.get(tabId);
      if (frames) {
        for (const frameId of frames.keys()) {
          chrome.tabs
            .sendMessage(
              tabId,
              { channel: 'ac-bridge-origin', type: 'SET_COMPACT', compactOrigin: Boolean(payload.compactOrigin) },
              { frameId },
            )
            .catch(() => {});
        }
      }
    }
    return { ok: true };
  }

  if (type === 'FILL_FRAME') {
    if (tabId == null) return { ok: false, error: '无法定位当前标签页' };
    return fillOriginFrame(tabId, payload, Boolean(payload.triggerSubmit));
  }

  return { ok: false, error: `薄原语扩展不支持该旧命令（${type}），请刷新站点页面以使用网页端适配器` };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false;

  if (msg.channel === 'ac-deepseek-auth') {
    handleDeepSeekAuthMessage(msg, sender).then(sendResponse).catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (msg.channel === 'ac-bridge-prompt') {
    openPreferencePopup(sender, msg.manual === true)
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  // 1. 站点 content-site.js 转发来的桥请求
  if (msg.channel === 'ac-bridge-site') {
    if (!isAllowedSiteUrl(sender.url || sender.tab?.url)) {
      sendResponse({ ok: false, error: '未授权的站点来源' });
      return false;
    }
    handleSiteBridgeRequest(msg, sender)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err?.message || '扩展处理异常' }));
    return true;
  }

  // 2. 原站 iframe content-origin.js 注册与原始 DOM 快照上报（判定在网页端完成）
  if (msg.channel === 'ac-bridge-origin') {
    const tabId = sender.tab?.id;
    const frameId = sender.frameId;
    const tabUrl = sender.tab?.url || '';
    if (tabId == null || !frameId || !isAllowedSiteUrl(tabUrl)) {
      sendResponse({ allowed: false });
      return false;
    }

    if (msg.type === 'ORIGIN_FRAME_HELLO') {
      let host = '';
      try {
        host = new URL(sender.url || '').hostname;
      } catch {}
      const platform = platformByHostname(host, sender.url || '');
      registerOriginFrame(tabId, frameId, { platform, url: sender.url || '', documentId: sender.documentId, lastSnapSig: null });
      sendResponse({
        allowed: true,
        platform,
        compactOrigin: Boolean(tabCompactPref.get(tabId)),
      });
      return false;
    }

    if (msg.type === 'ORIGIN_FRAME_GONE') {
      const frames = tabFrames.get(tabId);
      if (frames?.get(frameId)?.documentId === sender.documentId) frames?.delete(frameId);
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'ORIGIN_VERDICT') {
      chrome.tabs
        .sendMessage(
          tabId,
          { channel: 'ac-bridge-push', type: 'VERDICT', payload: msg.payload || {} },
          { frameId: 0 },
        )
        .catch(() => {});
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'ORIGIN_FRAME_STATE') {
      const snapshot = msg.payload?.snapshot || {};
      const url = sender.url;
      if (!URL.canParse(url)) {
        sendResponse({ ok: false });
        return false;
      }
      const platform = platformByHostname(new URL(url).hostname, url);
      const entry = tabFrames.get(tabId)?.get(frameId);
      const sig = JSON.stringify({
        url,
        title: snapshot.title || '',
        widgets: snapshot.widgets || [],
        hasToken: Boolean(snapshot.hasToken),
        hasContent: Boolean(snapshot.hasContent),
        bodyHead: String(snapshot.bodyText || '').slice(0, 240),
      });
      if (entry?.lastSnapSig !== sig || entry.documentId !== sender.documentId) {
        registerOriginFrame(tabId, frameId, { platform, url, documentId: sender.documentId, lastSnapSig: sig });
        chrome.tabs
          .sendMessage(
            tabId,
            {
              channel: 'ac-bridge-push',
              type: 'FRAME_STATE',
              payload: {
                platform,
                url,
                snapshot,
                ready: true,
              },
            },
            { frameId: 0 },
          )
          .catch(() => {});
      }
      sendResponse({ ok: true });
      return false;
    }
  }

  // 3. Popup / Options 页面控制
  if (msg.channel === 'ac-bridge-ui') {
    if (![chrome.runtime.getURL('popup.html'), chrome.runtime.getURL('options.html')].includes(sender.url)) {
      sendResponse({ ok: false, error: '请在扩展界面中确认设置' });
      return false;
    }
    if (msg.type === 'GET_STATE') {
      Promise.all([
        loadExtSettings(),
        getDeepSeekAuthSummary(),
        getAllPlatformsAuthStatus({ autoSync: false }),
      ]).then(([settings, deepseek, platformStatuses]) =>
        sendResponse({
          ok: true,
          version: EXTENSION_VERSION,
          platforms: Object.values(PLATFORM_SPECS).map((p) => ({ id: p.id, label: p.label, domains: p.domains, loginUrl: p.loginUrl })),
          platformStatuses,
          settings,
          deepseek,
        }),
      );
      return true;
    }
    if (msg.type === 'SYNC_DEEPSEEK_AUTH') {
      getDeepSeekAuth({ force: true, ignoreCooldown: true })
        .then(async (auth) => {
          const deepseek = await getDeepSeekAuthSummary();
          sendResponse({ ok: true, synced: Boolean(auth?.token), deepseek });
        })
        .catch((err) => sendResponse({ ok: false, error: err?.message || '同步 DeepSeek 登录态失败' }));
      return true;
    }
    if (msg.type === 'CLEAR_DEEPSEEK_AUTH') {
      clearDeepSeekAuthState()
        .then(async () => {
          const deepseek = await getDeepSeekAuthSummary();
          sendResponse({ ok: true, deepseek });
        })
        .catch((err) => sendResponse({ ok: false, error: err?.message || '清除 DeepSeek 登录缓存失败' }));
      return true;
    }
    if (msg.type === 'SAVE_SETTINGS') {
      saveExtSettings(msg.patch || {})
        .then(async (settings) => {
          const failures = await refreshSettings();
          if (settings.cookieCompat) await syncAllPlatformCookies();
          if (!settings.deepseekCookieSync) await clearDeepSeekCookieRule();
          if (failures.length) {
            sendResponse({ ok: false, settings, error: `设置已保存，但${failures.join('、')}同步失败。请重新保存或重新加载扩展。` });
            return;
          }
          sendResponse({ ok: true, settings });
        })
        .catch((err) => sendResponse({ ok: false, error: err?.message || '保存失败' }));
      return true;
    }
    if (msg.type === 'SYNC_ALL_COOKIES') {
      syncAllPlatformCookies()
        .then((res) => sendResponse({ ok: true, ...res }))
        .catch((err) => sendResponse({ ok: false, error: err?.message || '同步失败' }));
      return true;
    }
  }

  return false;
});

/** 串行执行动态规则与内容脚本同步，避免安装时的并发调用产生重复规则 ID。 */
function refreshSettings() {
  const run = rulesSyncQueue.then(() => syncDynamicRulesAndScripts());
  rulesSyncQueue = run.catch(() => {});
  return run.catch((error) => {
    console.warn('[ac-bridge] 设置同步失败', error);
    return ['扩展规则'];
  });
}

chrome.runtime.onInstalled.addListener(() => {
  refreshSettings();
  syncAllPlatformCookies();
  getDeepSeekAuth({ maxAttempts: 1 }).catch(() => {});
});

chrome.runtime.onStartup?.addListener(() => {
  refreshSettings();
  syncAllPlatformCookies();
  getDeepSeekAuth({ maxAttempts: 1 }).catch(() => {});
});

installCookieListener();
refreshSettings();
