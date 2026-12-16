/**
 * chat.deepseek.com 登录态同步脚本（仅读取本页 localStorage 的 userToken /
 * device id 并交给扩展后台缓存）。网页端通过扩展代理请求 DeepSeek 接口时，
 * 由扩展后台附带该登录态与官网 Cookie；本脚本不注入任何界面元素。
 */
(() => {
  if (location.origin !== 'https://chat.deepseek.com') return;

  let lastPush = 0;

  function readAuth() {
    try {
      const raw = localStorage.getItem('userToken');
      if (!raw) return null;
      let token = raw;
      try {
        const parsed = JSON.parse(raw);
        token = typeof parsed === 'string' ? parsed : parsed && parsed.value ? String(parsed.value) : '';
      } catch {}
      if (!token) return null;
      const deviceId = localStorage.getItem('deepseek-device-id:chat') || '';
      return { token: String(token), deviceId: String(deviceId) };
    } catch {
      return null;
    }
  }

  function pushAuth() {
    const now = Date.now();
    if (now - lastPush < 800) return;
    const auth = readAuth();
    if (!auth?.token) return;
    lastPush = now;
    try {
      chrome.runtime.sendMessage({ channel: 'ac-deepseek-auth', token: auth.token, deviceId: auth.deviceId }).catch(() => {});
    } catch {}
  }

  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (sender.id !== chrome.runtime.id || msg?.channel !== 'ac-deepseek-auth-get') return false;
    const auth = readAuth();
    if (auth?.token) {
      try {
        chrome.runtime.sendMessage({ channel: 'ac-deepseek-auth', token: auth.token, deviceId: auth.deviceId }).catch(() => {});
      } catch {}
    }
    respond(auth || {});
    return false;
  });

  pushAuth();
  window.addEventListener('load', pushAuth, { once: true });
  window.addEventListener('focus', pushAuth);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') pushAuth();
  });
  window.addEventListener('storage', (event) => {
    if (event.key === 'userToken' || event.key === 'deepseek-device-id:chat') pushAuth();
  });
  const timer = setInterval(pushAuth, 10000);
  window.addEventListener('pagehide', () => clearInterval(timer), { once: true });
})();
