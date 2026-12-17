/**
 * 注入 ac.yslsy.top（及本地开发服务）的桥接脚本：
 * 双向转发 window.postMessage (ac-bridge/v1) ↔ chrome.runtime.sendMessage。
 *
 * 页面发出的 DEEPSEEK_API 走与 OJ FETCH 相同的受控请求-响应通道；流式分片由
 * 扩展后台通过 ac-bridge-push 消息推送（DEEPSEEK_CHUNK），中止用 DEEPSEEK_ABORT。
 */
(() => {
  if (window.__AC_BRIDGE_SITE_INSTALLED__) return;
  window.__AC_BRIDGE_SITE_INSTALLED__ = true;

  const NS = 'ac-bridge';
  const VERSION = 1;

  document.addEventListener('click', async (event) => {
    if (!event.isTrusted || window !== window.top || !document.hasFocus()) return;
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

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.acBridgeSettings) announceReady();
    if (changes.acDeepSeekAuth) {
      const next = changes.acDeepSeekAuth.newValue;
      postToPage('DEEPSEEK_AUTH_CHANGED', {
        loggedIn: Boolean(next?.token),
        savedAt: typeof next?.savedAt === 'number' ? next.savedAt : null,
      });
    }
  });

  function postToPage(type, payload, id) {
    const msg = { ns: NS, v: VERSION, type, payload };
    if (id !== undefined && id !== null) msg.id = String(id);
    window.postMessage(msg, window.location.origin);
  }

  function announceReady() {
    if (typeof chrome === 'undefined' || !chrome.runtime?.id) return;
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

  function onWindowMessage(event) {
    if (typeof chrome === 'undefined' || !chrome.runtime?.id) {
      window.removeEventListener('message', onWindowMessage);
      return;
    }
    if (event.source !== window || event.origin !== location.origin) return;
    const data = event.data;
    if (!data || typeof data !== 'object' || data.ns !== NS || data.v !== VERSION) return;
    const { type, id, payload } = data;
    if (type === 'DEEPSEEK_ABORT') {
      try {
        chrome.runtime.sendMessage({ channel: 'ac-bridge-site', type, payload: payload || {} }).catch(() => {});
      } catch {}
      return;
    }
    if (
      type === 'DEEPSEEK_ACK' ||
      type === 'DEEPSEEK_CHUNK' ||
      type === 'DEEPSEEK_AUTH_CHANGED' ||
      type === 'DEEPSEEK_REQUEST' ||
      type === 'DEEPSEEK_STATUS' ||
      type === 'PROMPT_UNAVAILABLE'
    ) {
      return;
    }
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
  }

  window.addEventListener('message', onWindowMessage);

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.channel !== 'ac-bridge-push') return;
    postToPage(msg.type, msg.payload || {});
  });

  // 主动广播就绪信号（同时兼容页面先加载或脚本先加载两种时序）
  announceReady();
  window.addEventListener('DOMContentLoaded', announceReady, { once: true });
})();
