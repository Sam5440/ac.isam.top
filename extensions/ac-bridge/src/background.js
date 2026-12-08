/**
 * AC 题库原站联动扩展 · MV3 Background Service Worker
 */

import { ADAPTERS, getAdapter } from './adapters/index.js';
import {
  EXTENSION_VERSION,
  isAllowedSiteUrl,
  loadExtSettings,
  PLATFORM_SPECS,
  platformByHostname,
  saveExtSettings,
} from './config.js';
import { installCookieListener, syncAllPlatformCookies, syncPlatformCookies } from './cookies.js';
import { classifyCaptchaState } from './captcha.js';

const tabFrames = new Map(); // tabId -> Map<frameId, { platform, url, compactOrigin }>
const tabCompactPref = new Map(); // tabId -> boolean

function registerOriginFrame(tabId, frameId, info) {
  if (!tabFrames.has(tabId)) tabFrames.set(tabId, new Map());
  tabFrames.get(tabId).set(frameId, { ...info, updatedAt: Date.now() });
}

chrome.tabs?.onRemoved?.addListener((tabId) => {
  tabFrames.delete(tabId);
  tabCompactPref.delete(tabId);
});

/**
 * 在 iframe 的 MAIN world 内安全填充代码与语言（支持 Monaco / Ace / CodeMirror 5 / CodeMirror 6 / textarea），
 * 可选在 submit=true 时点击原站提交按钮（绝不绕过任何验证码）。
 */
function mainWorldFillEditor(payload) {
  const { code, langId, langLabel, problemIndex, siteLang, langHints, triggerSubmit } = payload || {};
  const result = { ok: false, editorKind: null, langChanged: false, submitted: false, filled: false, needUser: null, error: null };

  // 检查是否存在尚未通过的人机验证：若用户已在可见内嵌页中手动通过（token 已生成），不再误拦；
  // 绝不自动点击、求解或绕过任何验证码。
  const hasToken = (selector) =>
    Array.from(document.querySelectorAll(selector)).some((el) => String(el?.value ?? el?.textContent ?? '').trim().length > 0);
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

  // 0. AtCoder 提交页如存在题目下拉框，先同步目标题号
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

  // 1. 尝试切换语言下拉框（标准 <select>）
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

  // 2. 写入代码：依次尝试 Monaco → Ace → CodeMirror 5 → CodeMirror 6 → Textarea
  if (typeof code === 'string' && code.length > 0) {
    // 2a. Monaco Editor（牛客新版 / 部分现代 OJ）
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

    // 2b. Ace Editor（AtCoder / Codeforces / 牛客旧版）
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

    // 2c. CodeMirror 5（AtCoder / 洛谷等）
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

    // 2d. CodeMirror 6（洛谷新版等）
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

    // 2e. 标准 textarea（兼容 React / Vue 受控输入）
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

  // 3. 如被显式要求触发提交（仅限无待完成验证码场景）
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
    // 优先匹配同平台、满足路径要求且最近活跃的子帧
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
 * 动态注册两组 DNR 规则：
 * 1) 扩展自身 Service Worker 发起的一键提交 POST 自动对齐目标站的 Origin/Referer（部分 OJ 校验 Referer）；
 * 2) 用户在选项页手动添加的未来新 OJ 域名，自动应用同样的 sub_frame 放行规则。
 */
async function syncDynamicRules() {
  if (!chrome.declarativeNetRequest?.updateDynamicRules) return;
  const settings = await loadExtSettings();
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existing.map((r) => r.id);

  const addRules = [];
  let nextId = 100;

  // 为扩展后台发起的 API 请求补全目标站 Origin / Referer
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

  // 用户在选项页补充的自定义未来平台域名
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
        initiatorDomains: ['ac.yslsy.top', 'localhost', '127.0.0.1'],
        resourceTypes: ['sub_frame'],
      },
    });
  }

  try {
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules });
  } catch (err) {
    console.warn('[ac-bridge] updateDynamicRules warning:', err);
  }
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
        version: EXTENSION_VERSION,
        caps: ['frame', 'submit', 'verdict', 'fill', 'cookies', 'captcha'],
        platforms: Object.keys(ADAPTERS),
        cookieCompat: settings.cookieCompat,
      },
    };
  }

  if (type === 'SYNC_COOKIES') {
    const res = payload.platform
      ? await syncPlatformCookies(payload.platform)
      : await syncAllPlatformCookies();
    return { ok: true, data: res };
  }

  if (type === 'CONFIGURE_FRAME') {
    if (tabId != null) {
      tabCompactPref.set(tabId, Boolean(payload.compactOrigin));
      const frames = tabFrames.get(tabId);
      if (frames) {
        for (const frameId of frames.keys()) {
          chrome.tabs.sendMessage(
            tabId,
            { channel: 'ac-bridge-origin', type: 'SET_COMPACT', compactOrigin: Boolean(payload.compactOrigin) },
            { frameId },
          ).catch(() => {});
        }
      }
    }
    return { ok: true };
  }

  if (type === 'FILL_FRAME') {
    if (tabId == null) return { ok: false, error: '无法定位当前标签页' };
    return fillOriginFrame(tabId, payload, false);
  }

  const adapter = getAdapter(payload.platform);
  if (!adapter) {
    return {
      ok: false,
      needUser: 'unsupported',
      error: `暂未找到平台 ${payload.platform || '未知'} 的提交适配器，请直接在下方内嵌原站页面提交`,
    };
  }

  // 在执行后台请求前先确保 Cookie 兼容同步一次
  if (payload.platform) {
    await syncPlatformCookies(payload.platform).catch(() => {});
  }

  if (type === 'GET_LANGS') {
    return adapter.getLanguages(payload);
  }

  if (type === 'SUBMIT') {
    return adapter.submit(payload, fetch, {
      submitInFrame: (framePayload) =>
        tabId != null ? fillOriginFrame(tabId, { ...payload, ...framePayload }, true) : Promise.resolve({ ok: false }),
    });
  }

  if (type === 'POLL_VERDICT') {
    return adapter.pollVerdict(payload);
  }

  return { ok: false, error: `未知桥命令: ${type}` };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false;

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

  // 2. 原站 iframe content-origin.js 注册与状态上报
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
      // 人机验证状态（尤其 CF 的 Cloudflare 挑战）必须外显：这里把原站快照判定成
      // { present, passed, provider }，只在状态变化时推给站点页面，避免每 2.5s 刷屏。
      const frames = tabFrames.get(tabId);
      const entry = frames?.get(frameId);
      const captcha = classifyCaptchaState(msg.payload?.snapshot || {});
      const prev = entry?.captcha;
      const changed =
        !prev ||
        prev.present !== captcha.present ||
        prev.passed !== captcha.passed ||
        prev.provider !== captcha.provider;
      if (entry) entry.captcha = captcha;
      if (changed) {
        chrome.tabs
          .sendMessage(
            tabId,
            {
              channel: 'ac-bridge-push',
              type: 'FRAME_STATE',
              payload: {
                platform: msg.payload?.platform || entry?.platform || null,
                url: msg.payload?.url || entry?.url || '',
                hasCaptcha: captcha.present,
                captcha,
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
          await syncDynamicRules();
          if (settings.cookieCompat) await syncAllPlatformCookies();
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

chrome.runtime.onInstalled.addListener(() => {
  syncDynamicRules();
  syncAllPlatformCookies();
});

chrome.runtime.onStartup?.addListener(() => {
  syncDynamicRules();
  syncAllPlatformCookies();
});

installCookieListener();
syncDynamicRules();
