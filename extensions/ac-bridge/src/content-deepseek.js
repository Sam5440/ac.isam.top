/**
 * chat.deepseek.com 登录态同步脚本（仅读取本页 localStorage 的 userToken /
 * device id 并交给扩展后台缓存）。网页端通过扩展代理请求 DeepSeek 接口时，
 * 由扩展后台附带该登录态与官网 Cookie；本脚本不注入任何界面元素。
 */
(() => {
  if (location.origin !== 'https://chat.deepseek.com') return;

  let lastPush = 0;
  let hadToken = false;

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

  function pushCleared() {
    if (!hadToken) return;
    hadToken = false;
    lastPush = 0;
    try {
      chrome.runtime.sendMessage({ channel: 'ac-deepseek-auth', cleared: true }).catch(() => {});
    } catch {}
  }

  function pushAuth(force = false) {
    const auth = readAuth();
    if (!auth?.token) {
      if (hadToken && document.readyState === 'complete') pushCleared();
      return;
    }
    const now = Date.now();
    if (!force && hadToken && now - lastPush < 800) return;
    hadToken = true;
    lastPush = now;
    try {
      chrome.runtime.sendMessage({ channel: 'ac-deepseek-auth', token: auth.token, deviceId: auth.deviceId }).catch(() => {});
    } catch {}
  }

  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (sender.id !== chrome.runtime.id || msg?.channel !== 'ac-deepseek-auth-get') return false;
    const auth = readAuth();
    if (auth?.token) {
      hadToken = true;
      try {
        chrome.runtime.sendMessage({ channel: 'ac-deepseek-auth', token: auth.token, deviceId: auth.deviceId }).catch(() => {});
      } catch {}
    } else if (hadToken && document.readyState === 'complete') {
      pushCleared();
    }
    respond({ origin: location.origin, ...(auth || {}) });
    return false;
  });

  pushAuth();
  window.addEventListener('load', () => pushAuth(true), { once: true });
  window.addEventListener('focus', () => pushAuth());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') pushAuth();
  });
  window.addEventListener('storage', (event) => {
    if (event.key === 'userToken') {
      if (!event.newValue) pushCleared();
      else pushAuth(true);
    } else if (event.key === 'deepseek-device-id:chat') {
      pushAuth(true);
    } else if (event.key === null) {
      pushCleared();
    }
  });
  const timer = setInterval(() => pushAuth(), 10000);
  window.addEventListener('pagehide', () => clearInterval(timer), { once: true });
})();
