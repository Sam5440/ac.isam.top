(() => {
  if (location.origin !== 'https://chat.deepseek.com') return;
  const session = /^#ac-bridge=([a-f0-9-]{36})$/i.exec(location.hash)?.[1];
  if (!session || (self !== top && parent !== top)) return;

  const route = /^\/a\/chat\/s\/[a-f0-9-]{36}$/i;
  const sendSelector = [
    'button[type="submit"]', '[data-testid="send-button"]', '[data-testid="send_message_button"]',
    '[aria-label="发送"]', '[aria-label="发送消息"]', '[aria-label="Send"]', '[aria-label="Send message"]',
    '[title="发送"]', '[title="Send"]',
  ].join(',');
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const rpc = (type, fields = {}) => chrome.runtime.sendMessage({ channel: 'ac-deepseek', type, session, ...fields });
  const status = (state, message, path) => rpc('status', { state, message, path }).catch(() => null);
  let connected = false;
  let busy = false;
  let prompt;

  function disconnect() {
    connected = false;
    prompt?.close();
    window.removeEventListener('click', intercept, true);
    window.removeEventListener('keydown', intercept, true);
  }

  function confirmAttachment(context) {
    const dialog = document.createElement('dialog');
    prompt = dialog;
    dialog.style.cssText = 'position:fixed;inset:0;margin:auto;box-sizing:border-box;width:min(380px,90vw);border:1px solid GrayText;border-radius:16px;padding:20px;color:CanvasText;background:Canvas;color-scheme:light dark;font:14px/1.65 system-ui;box-shadow:0 12px 48px #0003';
    const heading = document.createElement('strong');
    heading.textContent = 'AC 题库 · 确认附加 TXT';
    const description = document.createElement('p');
    description.style.cssText = 'margin:10px 0 18px;overflow-wrap:anywhere';
    description.textContent = `将「${context.label || '当前题目'}」的所选内容（可能包含代码、样例和报错，共 ${context.text.length} 字符）上传到 DeepSeek，并在当前对话中发送。请确认题目和对话无误。`;
    dialog.append(heading, description);
    return new Promise((resolve) => {
      let approved = false;
      for (const text of ['取消', '附加并发送']) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = text;
        button.style.cssText = 'cursor:pointer;min-height:40px;border:1px solid GrayText;border-radius:8px;padding:6px 14px;margin-right:10px;font:inherit;color:CanvasText;background:Canvas';
        button.addEventListener('click', (event) => {
          if (!event.isTrusted) return;
          approved = text === '附加并发送';
          dialog.close();
        });
        dialog.append(button);
      }
      dialog.addEventListener('close', () => {
        dialog.remove();
        prompt = null;
        resolve(approved);
      }, { once: true });
      document.body.append(dialog);
      dialog.showModal();
    });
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
    const controls = composer();
    if (!controls) return;
    const { input, button, root } = controls;
    if (event.type === 'keydown') {
      if (event.target !== input || event.key !== 'Enter' || event.isComposing || event.keyCode === 229 ||
        event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return;
    } else if (!button.contains(event.target)) return;
    if (!busy && (!input.value.trim() || !enabled(button))) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (busy || event.repeat) return;
    busy = true;
    const path = location.pathname;
    let edited = false;
    const markEdited = () => { edited = true; };
    const current = () => connected && !edited && location.pathname === path && input.isConnected && root.isConnected;
    input.addEventListener('input', markEdited);
    try {
      const file = fileControl(root);
      if (!file || !(path === '/' || route.test(path))) throw new Error('未找到可用的 TXT 附件入口');
      const context = await rpc('request');
      if (!context?.ok || !current()) throw new Error('题库上下文不可用');
      if (!await confirmAttachment(context)) return;
      if (!(await rpc('verify'))?.ok || !current() || !file.isConnected || file.files.length) throw new Error('题目或对话已变化');
      void status('attaching');
      const name = await upload(root, file, context.text, current);
      const verified = await rpc('verify');
      const active = composer();
      if (!verified?.ok || !current() || !document.hasFocus() || active?.input !== input || !enabled(active.button) ||
          !input.value.trim() || !attachment(root, name)) throw new Error('页面或输入已变化');
      active.button.click();
      await observeSend(input, path);
    } catch (error) {
      if (!connected) return;
      const message = `${error.message || '附件处理失败'}。自动附加已暂停，请核对对话与附件后手动发送。`;
      void status('manual', message);
      disconnect();
      const notice = document.createElement('div');
      notice.setAttribute('role', 'alert');
      notice.style.cssText = 'position:fixed;z-index:2147483647;top:12px;left:5%;width:90%;box-sizing:border-box;background:Canvas;color:CanvasText;color-scheme:light dark;border:1px solid GrayText;border-radius:12px;padding:12px;font:14px/1.6 system-ui';
      notice.textContent = `AC 题库：${message}`;
      const dismiss = document.createElement('button');
      dismiss.type = 'button';
      dismiss.textContent = '关闭提示';
      dismiss.style.cssText = 'cursor:pointer;color:inherit;background:transparent;border:none;text-decoration:underline;padding:4px';
      dismiss.addEventListener('click', () => notice.remove());
      notice.append(dismiss);
      document.body.append(notice);
      setTimeout(() => notice.remove(), 12000);
    } finally {
      busy = false;
      input.removeEventListener('input', markEdited);
    }
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.channel === 'ac-deepseek-close') disconnect();
  });
  status('ready').then((result) => {
    if (!result?.ok) return;
    connected = true;
    window.addEventListener('click', intercept, true);
    window.addEventListener('keydown', intercept, true);
  });
})();
