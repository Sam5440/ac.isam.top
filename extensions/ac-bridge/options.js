(() => {
  const globalCookieEl = document.getElementById('globalCookie');
  const listEl = document.getElementById('platformToggles');
  const customEl = document.getElementById('customDomains');
  const saveBtn = document.getElementById('saveBtn');
  const syncBtn = document.getElementById('syncBtn');
  const msgEl = document.getElementById('msg');
  const dsStatusTitleEl = document.getElementById('dsStatusTitle');
  const dsStatusHintEl = document.getElementById('dsStatusHint');
  const dsStatusBadgeEl = document.getElementById('dsStatusBadge');
  const dsSyncBtn = document.getElementById('dsSyncBtn');
  const dsClearBtn = document.getElementById('dsClearBtn');
  const dsCookieEl = document.getElementById('deepseekCookieSync');
  const dsBgTabEl = document.getElementById('deepseekBgTab');
  const dsMsgEl = document.getElementById('dsMsg');

  let platformIds = [];

  function renderDeepSeek(deepseek) {
    const loggedIn = Boolean(deepseek?.loggedIn);
    dsStatusBadgeEl.textContent = loggedIn ? '已同步' : '未同步';
    dsStatusBadgeEl.className = loggedIn ? 'badge ok' : 'badge';
    dsClearBtn.hidden = !loggedIn;
    if (loggedIn) {
      const time = deepseek?.savedAt ? `（同步于 ${new Date(deepseek.savedAt).toLocaleString('zh-CN')}）` : '';
      dsStatusTitleEl.textContent = `已同步 DeepSeek 官网登录态${time}`;
      dsStatusHintEl.textContent = '仅代理由 ac.yslsy.top 发起的 https://chat.deepseek.com/api/v0/ 请求，不修改直接访问官网时的响应头，不保存对话正文。';
    } else {
      dsStatusTitleEl.textContent = '尚未缓存 DeepSeek 官网登录态';
      dsStatusHintEl.textContent = '发送消息或点击下方同步时，扩展会在后台静默打开并关闭一次 https://chat.deepseek.com/ 读取本机登录态（若尚未登录请先打开官网登录）。仅代理 ac.yslsy.top 发起的 /api/v0/ 请求，不保存对话正文。';
    }
  }

  function render(state) {
    globalCookieEl.checked = Boolean(state.settings?.cookieCompat);
    if (dsCookieEl) dsCookieEl.checked = state.settings?.deepseekCookieSync !== false;
    if (dsBgTabEl) dsBgTabEl.checked = state.settings?.deepseekBgTab !== false;
    customEl.value = (state.settings?.customDomains || []).join('\n');
    renderDeepSeek(state.deepseek);
    listEl.innerHTML = '';
    platformIds = [];

    for (const p of state.platforms || []) {
      platformIds.push(p.id);
      const label = document.createElement('label');
      label.className = 'row';
      label.innerHTML = `
        <div>
          <strong>${p.label}</strong>
          <div class="hint">${(p.domains || []).join(', ')}</div>
        </div>
        <input type="checkbox" data-platform="${p.id}" />
      `;
      const cb = label.querySelector('input');
      cb.checked = state.settings?.cookiePlatforms?.[p.id] !== false;
      listEl.appendChild(label);
    }
  }

  chrome.runtime.sendMessage({ channel: 'ac-bridge-ui', type: 'GET_STATE' }, (res) => {
    if (!res?.ok) return;
    render(res);
    if (!res.deepseek?.loggedIn && res.settings?.deepseekBgTab !== false) {
      dsSyncBtn.disabled = true;
      dsMsgEl.textContent = '正在后台自动读取 DeepSeek 登录态…';
      chrome.runtime.sendMessage({ channel: 'ac-bridge-ui', type: 'SYNC_DEEPSEEK_AUTH' }, (syncRes) => {
        dsSyncBtn.disabled = false;
        if (!syncRes?.ok) return;
        renderDeepSeek(syncRes.deepseek);
        dsMsgEl.textContent = syncRes.synced ? 'DeepSeek 登录态已自动同步' : '未检测到 DeepSeek 登录态，请先打开官网登录';
      });
    }
  });

  saveBtn.addEventListener('click', async () => {
    const cookiePlatforms = {};
    for (const id of platformIds) {
      const cb = listEl.querySelector(`input[data-platform="${id}"]`);
      cookiePlatforms[id] = cb ? cb.checked : true;
    }
    const customDomains = customEl.value
      .split(/[\n,\s]+/)
      .map((s) => s.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, ''))
      .filter((d) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d));
    if (customDomains.some((domain) => /(^|\.)deepseek\.com$/.test(domain))) {
      msgEl.textContent = 'DeepSeek 由扩展独立代理，不能添加为自定义 OJ 域名。';
      return;
    }

    // 为用户新增的自定义 OJ 域名通过浏览器原生弹窗申请 optional_host_permissions
    if (customDomains.length > 0 && chrome.permissions?.request) {
      try {
        const origins = customDomains.map((d) => `https://${d}/*`);
        const granted = await chrome.permissions.request({ origins });
        if (!granted) {
          msgEl.textContent = '未授予自定义域名权限，已取消保存自定义域名';
          return;
        }
      } catch (err) {
        msgEl.textContent = err?.message || '请求域名权限失败';
        return;
      }
    }

    chrome.runtime.sendMessage(
      {
        channel: 'ac-bridge-ui',
        type: 'SAVE_SETTINGS',
        patch: {
          cookieCompat: globalCookieEl.checked,
          cookiePlatforms,
          deepseekCookieSync: dsCookieEl ? dsCookieEl.checked : true,
          deepseekBgTab: dsBgTabEl ? dsBgTabEl.checked : true,
          customDomains,
        },
      },
      (res) => {
        msgEl.textContent = res?.ok ? '设置已保存并立即生效' : res?.error || '保存失败';
      },
    );
  });

  syncBtn.addEventListener('click', () => {
    msgEl.textContent = '正在同步 Cookie…';
    chrome.runtime.sendMessage({ channel: 'ac-bridge-ui', type: 'SYNC_ALL_COOKIES' }, (res) => {
      msgEl.textContent = res?.ok ? `同步完成，更新 ${res.updated ?? 0} 条会话 Cookie` : res?.error || '同步失败';
    });
  });

  const saveDeepSeekToggles = () => {
    dsMsgEl.textContent = '正在保存 DeepSeek 同步设置…';
    chrome.runtime.sendMessage(
      {
        channel: 'ac-bridge-ui',
        type: 'SAVE_SETTINGS',
        patch: {
          deepseekCookieSync: dsCookieEl ? dsCookieEl.checked : true,
          deepseekBgTab: dsBgTabEl ? dsBgTabEl.checked : true,
        },
      },
      (res) => {
        if (res?.settings) {
          if (dsCookieEl) dsCookieEl.checked = res.settings.deepseekCookieSync !== false;
          if (dsBgTabEl) dsBgTabEl.checked = res.settings.deepseekBgTab !== false;
        }
        dsMsgEl.textContent = res?.ok ? '已保存 DeepSeek 同步设置' : res?.error || '保存失败';
      },
    );
  };
  dsCookieEl?.addEventListener('change', saveDeepSeekToggles);
  dsBgTabEl?.addEventListener('change', saveDeepSeekToggles);

  dsSyncBtn.addEventListener('click', () => {
    dsSyncBtn.disabled = dsClearBtn.disabled = true;
    dsMsgEl.textContent = '正在后台读取 DeepSeek 登录态…';
    chrome.runtime.sendMessage({ channel: 'ac-bridge-ui', type: 'SYNC_DEEPSEEK_AUTH' }, (res) => {
      dsSyncBtn.disabled = dsClearBtn.disabled = false;
      if (!res?.ok) {
        dsMsgEl.textContent = res?.error || '同步失败';
        return;
      }
      renderDeepSeek(res.deepseek);
      dsMsgEl.textContent = res.synced ? 'DeepSeek 登录态已同步' : '未检测到 DeepSeek 登录态，请先登录官网';
    });
  });

  dsClearBtn.addEventListener('click', () => {
    dsSyncBtn.disabled = dsClearBtn.disabled = true;
    dsMsgEl.textContent = '正在清除 DeepSeek 登录缓存…';
    chrome.runtime.sendMessage({ channel: 'ac-bridge-ui', type: 'CLEAR_DEEPSEEK_AUTH' }, (res) => {
      dsSyncBtn.disabled = dsClearBtn.disabled = false;
      if (!res?.ok) {
        dsMsgEl.textContent = res?.error || '清除失败';
        return;
      }
      renderDeepSeek(res.deepseek);
      dsMsgEl.textContent = '已清除 DeepSeek 登录态缓存';
    });
  });
})();
