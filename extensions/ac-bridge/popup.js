(() => {
  const verEl = document.getElementById('ver');
  const toggleEl = document.getElementById('cookieToggle');
  const platformsEl = document.getElementById('platforms');
  const syncBtn = document.getElementById('syncBtn');
  const optBtn = document.getElementById('optBtn');
  const statusEl = document.getElementById('status');

  function setStatus(text) {
    statusEl.textContent = text;
  }

  chrome.runtime.sendMessage({ channel: 'ac-bridge-ui', type: 'GET_STATE' }, (res) => {
    if (!res?.ok) return;
    verEl.textContent = `v${res.version}`;
    toggleEl.checked = Boolean(res.settings?.cookieCompat);
    platformsEl.innerHTML = '';
    for (const p of res.platforms || []) {
      const span = document.createElement('span');
      span.className = 'chip';
      span.textContent = p.label;
      platformsEl.appendChild(span);
    }
  });

  toggleEl.addEventListener('change', () => {
    const enabled = toggleEl.checked;
    chrome.runtime.sendMessage(
      { channel: 'ac-bridge-ui', type: 'SAVE_SETTINGS', patch: { cookieCompat: enabled } },
      (res) => {
        setStatus(res?.ok ? (enabled ? '已开启 Cookie 兼容并同步' : '已关闭 Cookie 兼容') : res?.error || '保存失败');
      },
    );
  });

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

  optBtn.addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
  });
})();
