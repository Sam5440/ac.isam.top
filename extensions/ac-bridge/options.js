(() => {
  const globalCookieEl = document.getElementById('globalCookie');
  const listEl = document.getElementById('platformToggles');
  const customEl = document.getElementById('customDomains');
  const saveBtn = document.getElementById('saveBtn');
  const syncBtn = document.getElementById('syncBtn');
  const msgEl = document.getElementById('msg');

  let platformIds = [];

  function render(state) {
    globalCookieEl.checked = Boolean(state.settings?.cookieCompat);
    customEl.value = (state.settings?.customDomains || []).join('\n');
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
    if (res?.ok) render(res);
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
      msgEl.textContent = 'DeepSeek 只支持确认后附加 TXT，不能添加为自定义 OJ。';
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
})();
