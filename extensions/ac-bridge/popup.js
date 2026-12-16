(() => {
  const verEl = document.getElementById('ver');
  const allow = document.getElementById('allow');
  const disable = document.getElementById('disable');
  const later = document.getElementById('later');
  const mute = document.getElementById('mute');
  const platformsEl = document.getElementById('platforms');
  const syncBtn = document.getElementById('syncBtn');
  const optBtn = document.getElementById('optBtn');
  const dsStateEl = document.getElementById('dsState');
  const dsHintEl = document.getElementById('dsHint');
  const dsSyncBtn = document.getElementById('dsSyncBtn');
  const dsClearBtn = document.getElementById('dsClearBtn');
  const statusEl = document.getElementById('status');

  function setStatus(text) {
    statusEl.textContent = text;
  }

  function renderDeepSeek(deepseek) {
    const loggedIn = Boolean(deepseek?.loggedIn);
    dsStateEl.textContent = loggedIn ? '已同步登录态' : '未同步登录态';
    dsStateEl.className = loggedIn ? 'pill ok' : 'pill';
    dsClearBtn.hidden = !loggedIn;
    if (loggedIn) {
      const time = deepseek?.savedAt ? `（${new Date(deepseek.savedAt).toLocaleString('zh-CN')}）` : '';
      dsHintEl.textContent = `已缓存官网登录态${time}，仅代理由 ac.yslsy.top 发起的 chat.deepseek.com/api/v0/ 请求，不保存对话正文。`;
    } else {
      dsHintEl.textContent = '尚未同步登录态。请先登录 chat.deepseek.com，再点击同步。仅代理 ac.yslsy.top 发起的 /api/v0/ 请求，不保存对话正文。';
    }
  }

  function showPreference(enabled) {
    document.getElementById('heading').textContent = enabled ? '原站登录兼容已开启' : '启用原站登录兼容？';
    document.getElementById('enabled').hidden = !enabled;
    document.getElementById('consent').hidden = enabled;
    syncBtn.hidden = !enabled;
  }

  chrome.storage.local.get('hideLoginPrompt').then(({ hideLoginPrompt }) => {
    mute.checked = Boolean(hideLoginPrompt);
  });
  mute.addEventListener('change', async () => {
    try {
      await chrome.storage.local.set({ hideLoginPrompt: mute.checked });
    } catch {
      mute.checked = !mute.checked;
      setStatus('无法保存提醒偏好，请重试。');
    }
  });
  later.addEventListener('click', () => window.close());

  chrome.runtime.sendMessage({ channel: 'ac-bridge-ui', type: 'GET_STATE' }, (res) => {
    if (!res?.ok) return setStatus('无法读取设置，请重新打开扩展。');
    verEl.textContent = `v${res.version}`;
    showPreference(res.settings?.cookieCompat);
    renderDeepSeek(res.deepseek);
    platformsEl.innerHTML = '';
    for (const p of res.platforms || []) {
      if (res.settings?.cookiePlatforms?.[p.id] === false) continue;
      const span = document.createElement('span');
      span.className = 'chip';
      span.textContent = p.label;
      platformsEl.appendChild(span);
    }
    if (!platformsEl.childElementCount) {
      allow.disabled = true;
      setStatus('请先在详细设置中选择平台。');
    }
  });

  function savePreference(enabled) {
    allow.disabled = disable.disabled = later.disabled = true;
    setStatus('正在保存…');
    chrome.runtime.sendMessage(
      { channel: 'ac-bridge-ui', type: 'SAVE_SETTINGS', patch: { cookieCompat: enabled } },
      (res) => {
        allow.disabled = disable.disabled = later.disabled = false;
        if (res?.settings) showPreference(res.settings.cookieCompat);
        if (!res?.ok) return setStatus(res?.error || '保存失败，请重新检查设置');
        if (enabled) window.close();
        else setStatus('已停止后续同步');
      },
    );
  }
  allow.addEventListener('click', () => savePreference(true));
  disable.addEventListener('click', () => savePreference(false));

  syncBtn.addEventListener('click', () => {
    setStatus('正在同步全平台登录态…');
    chrome.runtime.sendMessage({ channel: 'ac-bridge-ui', type: 'SYNC_ALL_COOKIES' }, (res) => {
      if (res?.ok) {
        setStatus(res.skipped ? 'Cookie 兼容处于关闭状态' : `同步完成，已更新 ${res.updated ?? 0} 条会话 Cookie`);
      } else {
        setStatus(res?.error || '同步失败');
      }
    });
  });

  dsSyncBtn.addEventListener('click', () => {
    dsSyncBtn.disabled = dsClearBtn.disabled = true;
    setStatus('正在同步 DeepSeek 登录态…');
    chrome.runtime.sendMessage({ channel: 'ac-bridge-ui', type: 'SYNC_DEEPSEEK_AUTH' }, (res) => {
      dsSyncBtn.disabled = dsClearBtn.disabled = false;
      if (!res?.ok) {
        setStatus(res?.error || '同步 DeepSeek 登录态失败');
        return;
      }
      renderDeepSeek(res.deepseek);
      setStatus(res.synced ? 'DeepSeek 登录态已同步' : '未检测到 DeepSeek 登录态，请先登录官网');
    });
  });

  dsClearBtn.addEventListener('click', () => {
    dsSyncBtn.disabled = dsClearBtn.disabled = true;
    setStatus('正在清除 DeepSeek 登录缓存…');
    chrome.runtime.sendMessage({ channel: 'ac-bridge-ui', type: 'CLEAR_DEEPSEEK_AUTH' }, (res) => {
      dsSyncBtn.disabled = dsClearBtn.disabled = false;
      if (!res?.ok) {
        setStatus(res?.error || '清除缓存失败');
        return;
      }
      renderDeepSeek(res.deepseek);
      setStatus('已清除 DeepSeek 登录态缓存');
    });
  });

  optBtn.addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
  });
})();
