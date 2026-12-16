(() => {
  if (self !== top || location.origin !== 'https://chat.deepseek.com') return;
  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (sender.id !== chrome.runtime.id || msg?.channel !== 'ac-deepseek-reopen') return;
    const url = new URL(msg.url);
    if (url.origin !== location.origin || !/^#ac-bridge=[a-f0-9-]{36}$/i.test(url.hash)) return;
    respond({ ok: true });
    if (url.pathname === location.pathname && !location.search) {
      history.replaceState(history.state, '', url.href);
      location.reload();
    } else location.replace(url.href);
  });
  const session = /^#ac-bridge=([a-f0-9-]{36})$/i.exec(location.hash)?.[1];
  if (!session) return;

  const route = /^\/a\/chat\/s\/[a-f0-9-]{36}$/i;
  const sendSelector = [
    'button[type="submit"]', '[data-testid="send-button"]', '[data-testid="send_message_button"]',
    '[aria-label="发送"]', '[aria-label="发送消息"]', '[aria-label="Send"]', '[aria-label="Send message"]',
    '[title="发送"]', '[title="Send"]',
  ].join(',');
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const rpc = (type, fields = {}) => chrome.runtime.sendMessage({ channel: 'ac-deepseek', type, session, ...fields });
  const status = (state, message, path) => rpc('status', { state, message, path }).catch(() => null);
  const bar = document.createElement('div');
  bar.dataset.acDeepseekBar = '';
  bar.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:6px;box-sizing:border-box;max-width:100%;margin-block:6px;padding:6px 8px;border-radius:12px;border:1px solid color-mix(in srgb,CanvasText 18%,Canvas);color-scheme:light dark;background:Canvas;color:CanvasText;font:13px/1.5 system-ui';
  const description = document.createElement('span');
  description.style.cssText = 'flex:1 1 170px;min-width:0;overflow-wrap:anywhere';
  const send = action('附加并发送', true);
  send.dataset.acDeepseekSend = '';
  const cancel = action('取消');
  cancel.dataset.acDeepseekCancel = '';
  bar.append(description, send);
  const observer = new MutationObserver(mount);
  let connected = false;
  let closed = false;
  let busy = false;
  let confirmPending;
  let mountFrame;
  let mountedInput;
  let login = false;

  function action(text, primary = false) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.style.cssText = `flex:none;cursor:pointer;min-height:32px;padding:4px 10px;border-radius:8px;border:1px solid GrayText;font:inherit;font-weight:500;${primary ? 'background:CanvasText;color:Canvas' : 'background:Canvas;color:CanvasText'}`;
    return button;
  }

  function render(state = 'idle', message = '所选上下文（可能含代码、样例和报错）将作为 TXT 上传至当前对话。') {
    bar.dataset.state = state;
    description.setAttribute('role', state === 'error' ? 'alert' : 'status');
    description.textContent = `AC 题库 · ${message}`;
    send.disabled = state !== 'idle' && state !== 'confirm';
    send.style.opacity = send.disabled ? '0.55' : '1';
    send.style.cursor = send.disabled ? 'wait' : 'pointer';
    if (state === 'confirm') send.before(cancel);
    else cancel.remove();
  }

  function mount() {
    if (!connected || (bar.isConnected && mountedInput?.isConnected) || mountFrame) return;
    mountFrame = requestAnimationFrame(() => {
      mountFrame = null;
      const controls = composer();
      if (!connected) return;
      if (!controls) {
        if (!login && location.pathname.startsWith('/sign_in')) {
          login = true;
          void status('login');
        }
        return bar.remove();
      }
      login = false;
      mountedInput = controls.input;
      let anchor = controls.root;
      while (anchor.parentElement && anchor.parentElement !== document.body) {
        const style = getComputedStyle(anchor.parentElement);
        if (!style.display.includes('flex') || !style.flexDirection.startsWith('row')) break;
        anchor = anchor.parentElement;
      }
      anchor.before(bar);
      void status('composer');
    });
  }

  function disconnect(message) {
    closed = true;
    connected = false;
    observer.disconnect();
    cancelAnimationFrame(mountFrame);
    confirmPending?.(false);
    window.removeEventListener('click', intercept, true);
    window.removeEventListener('keydown', intercept, true);
    if (!message) return bar.remove();
    render('error', message);
    const dismiss = action('关闭提示');
    dismiss.addEventListener('click', () => bar.remove());
    send.replaceWith(dismiss);
    if (!bar.isConnected) composer()?.root.before(bar);
    setTimeout(() => bar.remove(), 12000);
  }

  function composer() {
    const input = document.querySelector('textarea#chat-input,textarea[placeholder*="DeepSeek" i]');
    if (!input || input.disabled || !input.getClientRects().length) return null;
    for (let root = input.parentElement; root && root !== document.body; root = root.parentElement) {
      const labelled = root.querySelectorAll(sendSelector);
      const buttons = labelled.length ? labelled : root.querySelectorAll('.ds-icon-button[role="button"][aria-disabled]:not([aria-label]):not([title])');
      if (buttons.length !== 1 || !buttons[0].getClientRects().length) continue;
      if (!labelled.length && !root.querySelector('input[type="file"]')) continue;
      return { input, button: buttons[0], root };
    }
    return null;
  }

  function enabled(button) {
    return !button.matches(':disabled,[aria-disabled="true"],[aria-busy="true"]') && getComputedStyle(button).pointerEvents !== 'none';
  }

  function fileControl(root) {
    const within = root.querySelectorAll('input[type="file"]');
    const files = [...(within.length ? within : document.querySelectorAll('input[type="file"]'))].filter((node) =>
      !node.disabled && (!node.accept || /\*\/\*|text\/|\.txt/i.test(node.accept)));
    return files.length === 1 && !files[0].files.length ? files[0] : null;
  }

  function attachment(root, name) {
    return [...root.querySelectorAll('[data-filename],[title],span,div')].find((node) =>
      node.getClientRects().length && (node.dataset.filename === name || node.title === name ||
        (node.childElementCount === 0 && node.textContent.trim() === name)));
  }

  async function upload(root, file, text, current) {
    const name = `AC-${crypto.randomUUID().slice(0, 8)}.txt`;
    const transfer = new DataTransfer();
    transfer.items.add(new File([text], name, { type: 'text/plain' }));
    file.files = transfer.files;
    file.dispatchEvent(new Event('change', { bubbles: true }));
    let pending = false;
    let ready = 0;
    for (let count = 0; count < 150 && current(); count++) {
      const button = composer()?.button;
      const match = attachment(root, name);
      if (root.querySelector('[data-upload-status="error"],[data-status="error"],[role="alert"]')) break;
      if (!button || !enabled(button) || root.querySelector('progress,[role="progressbar"],[aria-busy="true"],[data-upload-status="uploading"]')) {
        pending = true;
        ready = 0;
      } else if (match && (pending || match.closest('[data-upload-status="success"],[data-status="done"]'))) {
        if (++ready >= 4) return name;
      } else {
        ready = 0;
      }
      await wait(100);
    }
    throw new Error('未确认附件上传完成');
  }

  async function observeSend(input, path) {
    let navigated = false;
    const cancel = (event) => { if (event.isTrusted) navigated = true; };
    window.addEventListener('pointerdown', cancel, true);
    window.addEventListener('keydown', cancel, true);
    try {
      let sent = false;
      for (let count = 0; connected && !navigated && count < 60; count++) {
        const next = location.pathname;
        if (next !== path && path !== '/') break;
        if (!sent && !input.value.trim()) {
          sent = true;
          void status('sent');
        }
        if (sent && route.test(next)) {
          void status('linked', undefined, next);
          return;
        }
        await wait(100);
      }
      if (!sent && connected) throw new Error('未确认发送结果');
    } finally {
      window.removeEventListener('pointerdown', cancel, true);
      window.removeEventListener('keydown', cancel, true);
    }
  }

  async function intercept(event) {
    if (!connected || !event.isTrusted || event.defaultPrevented || !document.hasFocus()) return;
    const direct = event.type === 'click' && send.contains(event.target);
    const cancelled = event.type === 'click' ? cancel.contains(event.target) : event.key === 'Escape' && confirmPending;
    if (direct || cancelled) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (direct && (send.disabled || !send.getClientRects().length)) return;
      if (confirmPending) return confirmPending(direct);
      if (!direct || busy) return;
    }
    const controls = composer();
    if (!controls) return;
    const { input, button, root } = controls;
    if (event.type === 'keydown') {
      if (event.target !== input || event.key !== 'Enter' || event.isComposing || event.keyCode === 229 ||
        event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return;
    } else if (!direct && !button.contains(event.target)) return;
    if (!busy && (!input.value.trim() || !enabled(button))) {
      if (direct) {
        render('idle', '请先输入问题，等待网页可以发送后再附加 TXT。');
        input.focus();
      }
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (busy || event.repeat) return;
    busy = true;
    const path = location.pathname;
    let edited = false;
    const markEdited = () => {
      edited = true;
      confirmPending?.(false);
    };
    const current = () => connected && !edited && location.pathname === path && input.isConnected && root.isConnected;
    input.addEventListener('input', markEdited);
    try {
      const file = fileControl(root);
      if (!file || !(path === '/' || route.test(path))) throw new Error('未找到可用的 TXT 附件入口');
      render('loading', '正在获取题库上下文…');
      const context = await rpc('request');
      if (!context?.ok || !context.text?.trim() || !current()) throw new Error('题库上下文不可用');
      if (!direct) {
        render('confirm', `确认将「${context.label || '当前题目'}」的所选内容（可能含代码、样例和报错，${context.text.length} 字符）作为 TXT 上传至当前对话？`);
        const approved = await new Promise((resolve) => { confirmPending = resolve; });
        confirmPending = null;
        if (!approved) return;
      }
      render('uploading', '正在核对并附加 TXT…');
      if (!(await rpc('verify'))?.ok || !current() || !document.hasFocus() || composer()?.input !== input ||
          !enabled(button) || !input.value.trim() || fileControl(root) !== file) throw new Error('题目或对话已变化');
      void status('attaching');
      const name = await upload(root, file, context.text, current);
      const verified = await rpc('verify');
      const active = composer();
      if (!verified?.ok || !current() || !document.hasFocus() || active?.input !== input || !enabled(active.button) ||
          !input.value.trim() || !attachment(root, name)) throw new Error('页面或输入已变化');
      render('sending', 'TXT 已附加，正在发送…');
      active.button.click();
      await observeSend(input, path);
    } catch (error) {
      if (!connected) return;
      const message = `${error.message || '附件处理失败'}。自动附加已暂停，请核对当前对话、附件和发送结果，避免重复发送。`;
      void status('manual', message);
      disconnect(message);
    } finally {
      busy = false;
      input.removeEventListener('input', markEdited);
      if (connected) render();
    }
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.channel === 'ac-deepseek-close') disconnect();
  });
  status('ready').then((result) => {
    if (!result?.ok || closed) return;
    connected = true;
    window.addEventListener('pagehide', () => {
      if (connected) void status('closed');
      disconnect();
    }, { once: true });
    render();
    observer.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['disabled', 'aria-disabled', 'placeholder'] });
    mount();
    window.addEventListener('click', intercept, true);
    window.addEventListener('keydown', intercept, true);
  });
})();
