/**
 * 注入 ac.yslsy.top（及本地开发服务）的桥接脚本：
 * 双向转发 window.postMessage (ac-bridge/v1) ↔ chrome.runtime.sendMessage。
 */
(() => {
  if (window.__AC_BRIDGE_SITE_INSTALLED__) return;
  window.__AC_BRIDGE_SITE_INSTALLED__ = true;

  const NS = 'ac-bridge';
  const VERSION = 1;
  const pending = new Map();
  const splits = new Set();

  function linked(session, mode) {
    return mode === 'split' && splits.has(session);
  }

  function closeSession(session) {
    splits.delete(session);
    for (const request of pending.values()) {
      if (session === request.session) request.finish({ ok: false });
    }
    chrome.runtime.sendMessage({ channel: 'ac-deepseek', type: 'close', session }).catch(() => {});
  }

  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (msg?.channel !== 'ac-deepseek-site' || sender.id !== chrome.runtime.id) return false;
    const { type, session, mode, state, message, path } = msg;
    if (!linked(session, mode)) {
      respond({ ok: false });
      return false;
    }
    if (type !== 'request') {
      if (type === 'status') postToPage('DEEPSEEK_STATUS', { session, mode, state, message, path });
      if (state === 'closed' || state === 'manual') splits.delete(session);
      respond({ ok: true });
      return false;
    }
    const id = crypto.randomUUID();
    const timer = setTimeout(() => finish({ ok: false }), 5000);
    function finish(result) {
      clearTimeout(timer);
      pending.delete(id);
      respond(result);
    }
    pending.set(id, { session, mode, finish });
    postToPage('DEEPSEEK_REQUEST', { session, mode }, id);
    return true;
  });

  document.addEventListener('click', async (event) => {
    if (!event.isTrusted || window !== window.top || !document.hasFocus()) return;
    const split = event.target.closest?.('button[data-ac-deepseek-split]');
    if (split && !split.disabled) {
      const { acDeepseekSplit: session, acDeepseekPath: path = '/' } = split.dataset;
      if (splits.has(session)) return;
      splits.add(session);
      let state = 'error';
      try {
        const result = await chrome.runtime.sendMessage({ channel: 'ac-deepseek', type: 'open', session, path });
        if (!splits.has(session)) return closeSession(session);
        if (result?.ok) return;
        if (['incompatible', 'conflict'].includes(result?.state)) state = result.state;
      } catch {}
      splits.delete(session);
      postToPage('DEEPSEEK_STATUS', { session, mode: 'split', state });
      return;
    }
    const button = event.target.closest?.('#origin-embed-panel button[data-login-prompt]');
    if (!button || button.disabled) return;
    const manual = button.dataset.loginPrompt === 'manual';
    try {
      const result = await chrome.runtime.sendMessage({ channel: 'ac-bridge-prompt', manual });
      if (result?.ok) {
        if (manual && result.skipped) announceReady();
        return;
      }
    } catch {}
    if (manual) postToPage('PROMPT_UNAVAILABLE', {});
  }, true);

  window.addEventListener('pagehide', () => {
    for (const session of splits) closeSession(session);
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.acBridgeSettings) announceReady();
  });

  function postToPage(type, payload, id) {
    const msg = { ns: NS, v: VERSION, type, payload };
    if (id !== undefined && id !== null) msg.id = String(id);
    window.postMessage(msg, window.location.origin);
  }

  function announceReady() {
    try {
      chrome.runtime.sendMessage(
        { channel: 'ac-bridge-site', type: 'HELLO', payload: { href: location.href } },
        (res) => {
          if (chrome.runtime.lastError || !res?.ready) return;
          postToPage('READY', res.ready);
        },
      );
    } catch {}
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== location.origin) return;
    const data = event.data;
    if (!data || typeof data !== 'object' || data.ns !== NS || data.v !== VERSION) return;
    const { type, id, payload } = data;
    if (type === 'DEEPSEEK_CONTEXT') {
      const request = pending.get(id);
      if (!request || request.session !== payload?.session || !linked(request.session, request.mode)) return;
      const { text, label } = payload;
      if (typeof text !== 'string' || !text.trim() || text.length > 500000) {
        request.finish({ ok: false });
      } else {
        request.finish({ ok: true, text, label: typeof label === 'string' ? label.slice(0, 120) : '' });
      }
      return;
    }
    if (type === 'DEEPSEEK_CLOSE') {
      if (payload?.session) closeSession(payload.session);
      return;
    }
    if (type === 'DEEPSEEK_REQUEST' || type === 'DEEPSEEK_STATUS') return;
    if (type === 'READY' || type === 'RESPONSE' || type === 'VERDICT' || type === 'FRAME_STATE') return;

    if (type === 'HELLO') {
      announceReady();
      return;
    }

    try {
      chrome.runtime.sendMessage(
        { channel: 'ac-bridge-site', type, payload: payload || {} },
        (res) => {
          if (chrome.runtime.lastError) {
            postToPage('RESPONSE', { ok: false, error: chrome.runtime.lastError.message || '扩展后台不可用' }, id);
            return;
          }
          postToPage('RESPONSE', res || { ok: false, error: '空响应' }, id);
        },
      );
    } catch (err) {
      postToPage('RESPONSE', { ok: false, error: err?.message || '发送扩展消息失败' }, id);
    }
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.channel !== 'ac-bridge-push') return;
    postToPage(msg.type, msg.payload || {});
  });

  // 主动广播就绪信号（同时兼容页面先加载或脚本先加载两种时序）
  announceReady();
  window.addEventListener('DOMContentLoaded', announceReady, { once: true });
})();
