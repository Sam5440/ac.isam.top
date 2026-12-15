/**
 * 注入 ac.yslsy.top（及本地开发服务）的桥接脚本：
 * 双向转发 window.postMessage (ac-bridge/v1) ↔ chrome.runtime.sendMessage。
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
    if (event.source !== window) return;
    const data = event.data;
    if (!data || typeof data !== 'object' || data.ns !== NS || data.v !== VERSION) return;
    const { type, id, payload } = data;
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
