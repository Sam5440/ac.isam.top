/**
 * AC 题库原站联动扩展 · MV3 薄原语 Background Service Worker
 *
 * 设计原则（完全符合 Microsoft Edge Add-ons / Chrome Web Store MV3 规范）：
 * - 扩展内不包含任何各 OJ 平台的业务解析与提交编排逻辑，也不执行任何远程代码；
 * - 仅提供受严格域名白名单约束的 5 个固定原语：
 *   1. HELLO            握手与能力声明
 *   2. FETCH            仅向白名单 OJ 域名发起带会话 Cookie 的 GET/POST，返回纯文本
 *   3. FILL_FRAME       使用内置写死的编辑器填充函数写入代码/语言（遇未通过验证码绝不提交）
 *   4. CONFIGURE_FRAME  切换原站内嵌页精简顶栏
 *   5. SYNC_COOKIES     按用户配置同步白名单 OJ 会话 Cookie（SameSite=None）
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
import { installCookieListener, syncAllPlatformCookies, syncPlatformCookies } from './cookies.js';
import { cancelTabFetches, readResponseText, runFetchTask } from './fetch-response.js';
import { handleDeepSeek, removeDeepSeekTab } from './deepseek.js';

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

function registerOriginFrame(tabId, frameId, info) {
  if (!tabFrames.has(tabId)) tabFrames.set(tabId, new Map());
  const prev = tabFrames.get(tabId).get(frameId);
  tabFrames.get(tabId).set(frameId, { ...prev, ...info, updatedAt: Date.now() });
}

chrome.tabs?.onRemoved?.addListener((tabId) => {
  removeDeepSeekTab(tabId).catch(() => {});
  cancelTabFetches(tabId);
  tabFrames.delete(tabId);
  tabCompactPref.delete(tabId);
});

/**
 * 固定内置的 MAIN world 编辑器填码原语（绝不执行远程代码，绝不绕过任何验证码）。
 */
function mainWorldFillEditor(payload) {
  const { code, langId, langLabel, problemIndex, siteLang, langHints, triggerSubmit } = payload || {};
  const result = {
    ok: false,
    editorKind: null,
    langChanged: false,
    submitted: false,
    filled: false,
    needUser: null,
    error: null,
  };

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
  const unpassedCaptcha = hasUnpassedCaptcha();

  // 0. 题目下拉框（如 AtCoder data.TaskScreenName）
  if (problemIndex) {
    const taskSelect = document.querySelector('select[name="data.TaskScreenName"]');
    if (taskSelect) {
      const opt = Array.from(taskSelect.options).find((o) => String(o.value) === String(problemIndex));
      if (opt && taskSelect.value !== opt.value) {
        taskSelect.value = opt.value;
        taskSelect.dispatchEvent(new Event('change', { bubbles: true }));
        if (window.jQuery) {
          try {
            window.jQuery(taskSelect).trigger('change');
          } catch {}
        }
      }
    }
  }

  // 1. 切换语言下拉框（标准 <select>）
  const selects = Array.from(document.querySelectorAll('select'));
  const langSelect =
    selects.find((s) => /lang|programType/i.test(`${s.name || ''} ${s.id || ''} ${s.className || ''}`)) ||
    selects.find((s) => Array.from(s.options).some((o) => /c\+\+|python|g\+\+|gcc/i.test(o.textContent || '')));

  if (langSelect && langSelect.options.length > 0) {
    const opts = Array.from(langSelect.options);
    let targetOpt = null;
    if (langId != null && String(langId) !== '') {
      targetOpt = opts.find((o) => String(o.value) === String(langId));
    }
    if (!targetOpt && langLabel) {
      const lower = String(langLabel).toLowerCase();
      targetOpt = opts.find((o) => (o.textContent || '').toLowerCase().includes(lower));
    }
    if (!targetOpt) {
      const hints = (langHints && langHints[siteLang === 'python' ? 'python' : 'cpp']) || [];
      for (const h of hints) {
        targetOpt = opts.find((o) => (o.textContent || '').toLowerCase().includes(String(h).toLowerCase()));
        if (targetOpt) break;
      }
    }
    if (targetOpt && langSelect.value !== targetOpt.value) {
      langSelect.value = targetOpt.value;
      langSelect.dispatchEvent(new Event('input', { bubbles: true }));
      langSelect.dispatchEvent(new Event('change', { bubbles: true }));
      if (window.jQuery) {
        try {
          window.jQuery(langSelect).trigger('change');
        } catch {}
      }
      result.langChanged = true;
    }
  }

  // 2. 写入代码：Monaco → Ace → CodeMirror 5 → CodeMirror 6 → Textarea
  if (typeof code === 'string' && code.length > 0) {
    if (!result.ok && window.monaco?.editor?.getModels) {
      try {
        const models = window.monaco.editor.getModels();
        if (models && models.length > 0) {
          models[0].setValue(code);
          result.ok = true;
          result.editorKind = 'monaco';
        }
      } catch {}
    }

    if (!result.ok && window.ace) {
      try {
        const aceEl = document.querySelector('.ace_editor');
        if (aceEl) {
          const ed = window.ace.edit(aceEl);
          if (ed && typeof ed.setValue === 'function') {
            ed.setValue(code, -1);
            result.ok = true;
            result.editorKind = 'ace';
          }
        }
      } catch {}
    }

    if (!result.ok) {
      try {
        const cmEl = document.querySelector('.CodeMirror');
        if (cmEl && cmEl.CodeMirror && typeof cmEl.CodeMirror.setValue === 'function') {
          cmEl.CodeMirror.setValue(code);
          result.ok = true;
          result.editorKind = 'codemirror5';
        }
      } catch {}
    }

    if (!result.ok) {
      try {
        const cm6 = document.querySelector('.cm-editor');
        const view = cm6?.cmView?.view || cm6?.querySelector?.('.cm-content')?.cmView?.view;
        if (view && typeof view.dispatch === 'function') {
          view.dispatch({
            changes: { from: 0, to: view.state.doc.length, insert: code },
          });
          result.ok = true;
          result.editorKind = 'codemirror6';
        }
      } catch {}
    }

    const textareas = Array.from(document.querySelectorAll('textarea'));
    const codeTa =
      textareas.find((t) => /source|code|editor/i.test(`${t.name || ''} ${t.id || ''} ${t.className || ''}`)) ||
      textareas.find((t) => t.offsetParent !== null && !/comment|search|remark/i.test(`${t.name || ''} ${t.id || ''}`));

    if (codeTa) {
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
    if (unpassedCaptcha) {
      result.ok = false;
      result.needUser = 'captcha';
      result.error = '已填入代码，但检测到尚未通过的人机验证，请在下方内嵌页面完成验证后点击提交';
      return result;
    }
    const btns = Array.from(document.querySelectorAll('button, input[type="submit"], a.btn'));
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

async function pickOriginFrameId(tabId, platform, requirePath = null) {
  const frames = tabFrames.get(tabId);
  if (frames && frames.size > 0) {
    let best = null;
    for (const [fid, info] of frames.entries()) {
      if (platform && info.platform && info.platform !== platform) continue;
      if (requirePath && !(info.url || '').includes(requirePath)) continue;
      if (!best || info.updatedAt > best.updatedAt) best = { fid, ...info };
    }
    if (best) return best.fid;
    if (requirePath) return null;
    const any = [...frames.entries()].sort((a, b) => b[1].updatedAt - a[1].updatedAt)[0];
    if (any) return any[0];
  }
  return null;
}

async function fillOriginFrame(tabId, payload, triggerSubmit = false) {
  const frameId = await pickOriginFrameId(tabId, payload?.platform, payload?.requireSubmitPath || null);
  if (frameId == null) {
    return {
      ok: false,
      error: '尚未检测到已加载的原站内嵌窗口，请先等待下方原站网页加载完成',
    };
  }
  try {
    const injected = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [frameId] },
      world: 'MAIN',
      func: mainWorldFillEditor,
      args: [{ ...payload, triggerSubmit }],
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

  if (type === 'HELLO') {
    const settings = await loadExtSettings();
    return {
      ok: true,
      ready: {
        impl: 'extension',
        architecture: 'thin-primitives',
        version: EXTENSION_VERSION,
        caps: ['frame', 'fetch', 'fill', 'cookies', 'snapshot', 'loginPrompt', 'DEEPSEEK_TXT'],
        platforms: Object.keys(PLATFORM_SPECS),
        customDomains: settings.customDomains,
        cookieCompat: settings.cookieCompat,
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

  if (msg.channel === 'ac-deepseek') {
    handleDeepSeek(msg, sender).then(sendResponse).catch(() => sendResponse({ ok: false }));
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
      registerOriginFrame(tabId, frameId, { platform, url: sender.url || '' });
      sendResponse({
        allowed: true,
        platform,
        compactOrigin: Boolean(tabCompactPref.get(tabId)),
      });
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
      const frames = tabFrames.get(tabId);
      const entry = frames?.get(frameId);
      const snapshot = msg.payload?.snapshot || {};
      const sig = JSON.stringify({
        url: snapshot.url || '',
        title: snapshot.title || '',
        widgets: snapshot.widgets || [],
        hasToken: Boolean(snapshot.hasToken),
        hasContent: Boolean(snapshot.hasContent),
        bodyHead: String(snapshot.bodyText || '').slice(0, 240),
      });
      if (!entry || entry.lastSnapSig !== sig) {
        if (entry) entry.lastSnapSig = sig;
        chrome.tabs
          .sendMessage(
            tabId,
            {
              channel: 'ac-bridge-push',
              type: 'FRAME_STATE',
              payload: {
                platform: msg.payload?.platform || entry?.platform || null,
                url: msg.payload?.url || entry?.url || '',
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
      loadExtSettings().then((settings) =>
        sendResponse({
          ok: true,
          version: EXTENSION_VERSION,
          platforms: Object.values(PLATFORM_SPECS).map((p) => ({ id: p.id, label: p.label, domains: p.domains })),
          settings,
        }),
      );
      return true;
    }
    if (msg.type === 'SAVE_SETTINGS') {
      saveExtSettings(msg.patch || {})
        .then(async (settings) => {
          const failures = await syncDynamicRulesAndScripts().catch(() => ['扩展规则']);
          if (settings.cookieCompat) await syncAllPlatformCookies();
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

function refreshSettings() {
  syncDynamicRulesAndScripts().catch((error) => console.warn('[ac-bridge] 设置同步失败', error));
}

chrome.runtime.onInstalled.addListener(() => {
  refreshSettings();
  syncAllPlatformCookies();
});

chrome.runtime.onStartup?.addListener(() => {
  refreshSettings();
  syncAllPlatformCookies();
});

installCookieListener();
refreshSettings();
