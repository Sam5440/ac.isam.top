let blockedUntil = 0;

export function pauseCompilerPreparation(host = globalThis.window) {
  blockedUntil = Date.now() + 60000;
  host?.dispatchEvent(new Event('ysc-editor-stalled'));
}

export function scheduleCompilerPreparation({ snapshot, predict, getClient, runtimeReady, valid }, host = globalThis.window) {
  if (!host || Date.now() < blockedUntil || host.navigator?.connection?.saveData) return;
  const controller = new AbortController();
  const { signal } = controller;
  let idle;
  const ready = () => !signal.aborted && valid() && !host.navigator?.scheduling?.isInputPending?.();
  async function prepare() {
    try {
      if (!ready() || !await runtimeReady('cpp', snapshot.version) || !ready()) return;
      await getClient('cpp').prepare({
        source: snapshot.code, std: snapshot.version, optimization: snapshot.optimization, predict, signal,
      });
    } catch {}
  }
  const timer = host.setTimeout(() => {
    if (!ready()) return;
    if (host.requestIdleCallback) idle = host.requestIdleCallback(prepare);
    else prepare();
  }, predict ? 2200 : 4000);
  function cancel() {
    host.clearTimeout(timer);
    if (idle != null) host.cancelIdleCallback?.(idle);
    controller.abort();
    host.removeEventListener('ysc-editor-stalled', cancel);
  }
  host.addEventListener('ysc-editor-stalled', cancel);
  return cancel;
}
