const aborted = () => new DOMException('语言服务请求已取消', 'AbortError');

export function createLspRpc(worker, { signal, onNotification, onRequest, onError } = {}) {
  const pending = new Map();
  let sequence = 0;
  let closed = null;

  function close(reason) {
    if (closed) return;
    closed = reason;
    signal?.removeEventListener('abort', dispose);
    worker.removeEventListener('message', receive);
    worker.removeEventListener('error', crash);
    worker.removeEventListener('messageerror', crash);
    worker.terminate();
    for (const entry of pending.values()) entry.reject(reason);
  }

  function dispose() {
    close(aborted());
  }

  function fail(error) {
    if (closed) return;
    close(error);
    onError?.(error);
  }

  function crash(event) {
    fail(new Error(event.message || '语言服务 Worker 通信失败'));
  }

  function send(message) {
    if (closed) return;
    try {
      worker.postMessage({ jsonrpc: '2.0', ...message });
    } catch (error) {
      fail(error);
    }
  }

  async function receive({ data }) {
    if (closed || data?.jsonrpc !== '2.0') return;
    const { method, params, id, error, result } = data;
    if (method && id != null) {
      try {
        const reply = await onRequest?.(method, params);
        send({ id, result: reply ?? null });
      } catch (reason) {
        send({ id, error: { code: -32603, message: String(reason) } });
      }
    } else if (method) {
      onNotification?.(method, params);
    } else {
      const entry = pending.get(id);
      if (error) entry?.reject(Object.assign(new Error(error.message), { code: error.code }));
      else entry?.resolve(result);
    }
  }

  function notify(method, params) {
    send({ method, params });
  }

  function request(method, params, cancelSignal, timeoutMs = 15000) {
    if (closed || cancelSignal?.aborted) return Promise.reject(closed || aborted());
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => fail(new DOMException(`${method} 请求超时`, 'TimeoutError')), timeoutMs);
      const cancel = () => {
        pending.get(id)?.reject(aborted());
        notify('$/cancelRequest', { id });
      };
      const done = (finish) => (value) => {
        clearTimeout(timer);
        cancelSignal?.removeEventListener('abort', cancel);
        pending.delete(id);
        finish(value);
      };
      pending.set(id, { resolve: done(resolve), reject: done(reject) });
      cancelSignal?.addEventListener('abort', cancel, { once: true });
      send({ id, method, params });
    });
  }

  worker.addEventListener('message', receive);
  worker.addEventListener('error', crash);
  worker.addEventListener('messageerror', crash);
  if (signal?.aborted) dispose();
  else signal?.addEventListener('abort', dispose, { once: true });
  return { request, notify, dispose, fail };
}
