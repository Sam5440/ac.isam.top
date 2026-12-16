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
  const sessions = new Map();

  function linked(session, mode) {
    if (!sessions.has(session) || sessions.get(session) !== mode) return false;
    if (mode === 'split') return true;
    return [...document.querySelectorAll('iframe[data-ac-deepseek-frame]')].some((frame) => {
      const url = new URL(frame.src, location.href);
      return url.origin === 'https://chat.deepseek.com' && url.hash === '#ac-bridge=' + session;
    });
  }

  function closeSession(session) {
    const mode = sessions.get(session);
    if (!mode) return;
    sessions.delete(session);
    for (const request of pending.values()) {
      if (session === request.session) request.finish({ ok: false });
    }
    chrome.runtime.sendMessage({ channel: 'ac-deepseek', type: 'close', session, mode }).catch(() => {});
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
      if (state === 'closed' || state === 'manual') sessions.delete(session);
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
    const launch = event.target.closest?.('button[data-ac-deepseek-split],button[data-ac-deepseek-embed]');
    if (launch && !launch.disabled) {
      const { acDeepseekSplit, acDeepseekEmbed, acDeepseekPath: path = '/' } = launch.dataset;
      const mode = acDeepseekEmbed ? 'embed' : 'split';
      const session = acDeepseekEmbed || acDeepseekSplit;
      if (sessions.has(session)) return;
      sessions.set(session, mode);
      let state = 'error';
      try {
        const result = await chrome.runtime.sendMessage({ channel: 'ac-deepseek', type: 'open', session, path, mode });
        if (!sessions.has(session)) return;
        if (result?.ok) {
          if (mode === 'embed') postToPage('DEEPSEEK_STATUS', { session, mode, state: 'opening' });
          return;
        }
        if (['incompatible', 'conflict'].includes(result?.state)) state = result.state;
      } catch {}
      sessions.delete(session);
      postToPage('DEEPSEEK_STATUS', { session, mode, state });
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
    for (const session of sessions.keys()) closeSession(session);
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
        const name = typeof payload.name === 'string' && /^AC-[a-z0-9._-]{1,90}\.txt$/i.test(payload.name) ? payload.name : 'AC-context.txt';
        request.finish({ ok: true, text, name, label: typeof label === 'string' ? label.slice(0, 120) : '' });
      }
      return;
    }
    if (type === 'DEEPSEEK_CHANGED') {
      const { session, mode } = payload || {};
      if (linked(session, mode)) chrome.runtime.sendMessage({ channel: 'ac-deepseek', type: 'refresh', session, mode }).catch(() => {});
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
