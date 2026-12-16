(() => {
  if (location.origin !== 'https://chat.deepseek.com' || (self !== top && parent !== top)) return;
  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (self !== top || sender.id !== chrome.runtime.id || msg?.channel !== 'ac-deepseek-reopen') return;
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
  const chip = document.createElement('span');
  chip.style.cssText = 'min-width:0;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600';
  const send = action('附加并发送', true);
  send.dataset.acDeepseekSend = '';
  const cancel = action('取消');
  cancel.dataset.acDeepseekCancel = '';
  bar.append(chip, description, send);
  const observer = new MutationObserver(mount);
  let connected = false;
  let closed = false;
  let busy = false;
  let confirmPending;
  let mountFrame;
  let mountedInput;
  let login = false;
  let draft;
  let generation = 0;
  let refreshPending = false;
  let revision = 0;

  function action(text, primary = false) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.style.cssText = `flex:none;cursor:pointer;min-height:32px;padding:4px 10px;border-radius:8px;border:1px solid GrayText;font:inherit;font-weight:500;${primary ? 'background:CanvasText;color:Canvas' : 'background:Canvas;color:CanvasText'}`;
    return button;
  }

  function render(state = 'idle', message = draft ? '本地待发，确认后上传' : '正在准备 TXT…') {
    bar.dataset.state = state;
    description.setAttribute('role', state === 'error' ? 'alert' : 'status');
    description.textContent = message;
    send.disabled = state !== 'idle' && state !== 'confirm';
    send.style.opacity = send.disabled ? '0.55' : '1';
    send.style.cursor = send.disabled ? 'wait' : 'pointer';
    if (state === 'confirm') send.before(cancel);
    else cancel.remove();
  }

  function clearDraft() {
    draft = null;
    chip.textContent = '';
    chip.removeAttribute('data-ac-deepseek-file');
    chip.removeAttribute('data-revision');
    chip.removeAttribute('data-bytes');
  }

  async function prepare() {
    const ticket = ++generation;
    const context = await rpc('request').catch(() => null);
    if (!connected || ticket !== generation) return null;
    if (!context?.ok || !context.text?.trim() || !context.name) {
      clearDraft();
      void status('unavailable');
      render('idle', '未取得题库上下文，请检查关联后重试');
      return null;
    }
    if (context.text !== draft?.text || context.name !== draft?.file.name) {
      const file = new File([context.text], context.name, { type: 'text/plain;charset=utf-8' });
      draft = { file, text: context.text, label: context.label };
      chip.textContent = file.name + ' · ' + file.size + ' B';
      chip.dataset.bytes = String(file.size);
      chip.dataset.revision = String(++revision);
      chip.dataset.acDeepseekFile = '';
      void status('staged');
    }
    if (!busy) render();
    return draft;
  }

  function refresh() {
    generation++;
    if (busy) {
      refreshPending = true;
      confirmPending?.(false);
    } else if (connected && mountedInput?.isConnected) {
      void prepare();
    }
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
      let anchor = controls.input;
      while (anchor.parentElement && anchor.parentElement !== controls.root && anchor.parentElement !== document.body) {
        const style = getComputedStyle(anchor.parentElement);
        if (!style.display.includes('flex') || !style.flexDirection.startsWith('row')) break;
        anchor = anchor.parentElement;
      }
      if (anchor.parentElement === controls.root && getComputedStyle(controls.root).display.includes('flex') &&
          getComputedStyle(controls.root).flexDirection.startsWith('row')) controls.root.before(bar);
      else anchor.before(bar);
      void status('composer');
      refresh();
    });
  }

  function disconnect(message) {
    closed = true;
    connected = false;
    clearDraft();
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

  function inputText(input) {
    return (input.value ?? input.innerText ?? '').trim();
  }

  function composer() {
    const input = [...document.querySelectorAll('textarea#chat-input,textarea[placeholder*="DeepSeek" i],textarea[data-testid="chat-input"],#chat-input[contenteditable="true"],[contenteditable="true"][role="textbox"][aria-label*="DeepSeek" i]')]
      .find((node) => !node.disabled && node.getClientRects().length);
    if (!input) return null;
    const container = input.closest('form,[data-testid="chat-composer"],#composer');
    let area;
    for (let root = input.parentElement; root && root !== document.body; root = root.parentElement) {
      if (!area && root.querySelector('input[type="file"]')) area = root;
      const visible = (node) => !bar.contains(node) && node.getClientRects().length;
      const labelled = [...root.querySelectorAll(sendSelector)].filter(visible);
      const buttons = labelled.length ? labelled : [...root.querySelectorAll('.ds-icon-button[role="button"][aria-disabled]:not([aria-label]):not([title])')].filter(visible);
      if (buttons.length === 1 && (labelled.length || area)) return { input, button: buttons[0], root: container || root };
      if (root === container) break;
    }
    return { input, root: container || area || input.parentElement, button: null };
  }

  function enabled(button) {
    return !!button && !button.matches(':disabled,[aria-disabled="true"],[aria-busy="true"]') && getComputedStyle(button).pointerEvents !== 'none';
  }

  function fileControl(root) {
    const within = root.querySelectorAll('input[type="file"]');
    const files = [...(within.length ? within : document.querySelectorAll('input[type="file"]'))].filter((node) =>
      !node.disabled && (!node.accept || /\*\/\*|text\/|\.txt/i.test(node.accept)));
    if (files.length > 1 || files[0]?.files.length) throw new Error('已有文件或上传入口不唯一');
    return files[0] || null;
  }

  function attachment(root, name) {
    return [...root.querySelectorAll('[data-filename],[data-file-name],[title],span,div')].find((node) =>
      !bar.contains(node) && !node.isContentEditable && node.getClientRects().length &&
      (node.dataset.filename === name || node.dataset.fileName === name || node.title === name ||
        (!node.querySelector('textarea,[contenteditable="true"]') && node.textContent.trim() === name)));
  }

  async function upload(root, input, file, draftFile, current) {
    const name = draftFile.name;
    if (attachment(root, name)) throw new Error('当前输入区已有同名附件');
    const transfer = new DataTransfer();
    transfer.items.add(draftFile);
    if (file) {
      file.files = transfer.files;
      file.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
    }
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
        if (!sent && !inputText(input)) {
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
    } else if (!direct && !button?.contains(event.target)) return;
    if (!busy && !button) {
      event.preventDefault();
      event.stopImmediatePropagation();
      render('idle', '未识别到发送按钮，请检查输入区，尚未上传 TXT');
      return;
    }
    if (!busy && (!inputText(input) || !enabled(button))) {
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
    const current = () => connected && !refreshPending && !edited && location.pathname === path && input.isConnected && root.isConnected;
    input.addEventListener('input', markEdited);
    try {
      if (!(path === '/' || route.test(path))) throw new Error('请先打开目标对话');
      render('loading', '正在获取题库上下文…');
      const context = await prepare();
      if (!context || !current()) return;
      if (!direct) {
        render('confirm', `确认将「${context.label || '当前题目'}」的所选内容（可能含代码、样例和报错，${context.text.length} 字符）作为 TXT 上传至当前对话？`);
        const approved = await new Promise((resolve) => { confirmPending = resolve; });
        confirmPending = null;
        if (!approved) return;
      }
      if ((!direct && await prepare() !== context) || !current()) {
        if (location.pathname !== path) throw new Error('对话已变化');
        return;
      }
      render('uploading', '正在核对并附加 TXT…');
      if (!(await rpc('verify'))?.ok || !current() || !document.hasFocus() || composer()?.input !== input ||
          !enabled(button) || !inputText(input)) throw new Error('题目或对话已变化');
      const file = fileControl(root);
      void status('attaching');
      const name = await upload(root, input, file, context.file, current);
      const verified = await rpc('verify');
      const active = composer();
      if (!verified?.ok || !current() || !document.hasFocus() || active?.input !== input || !enabled(active.button) ||
          !inputText(input) || !attachment(root, name)) throw new Error('页面或输入已变化');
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
      if (connected) {
        render('idle', draft ? undefined : '未取得上下文，请重试');
        if (refreshPending) {
          refreshPending = false;
          refresh();
        }
      }
    }
  }

  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    if (msg?.channel === 'ac-deepseek-close') disconnect();
    if (msg?.channel === 'ac-deepseek-refresh' && msg.session === session) {
      respond({ ok: connected });
      refresh();
    }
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
