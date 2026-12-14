export const MAX_FETCH_TEXT_BYTES = 4 * 1024 * 1024;
const pendingByTab = new Map();

export function cancelTabFetches(tabId) {
  for (const controller of pendingByTab.get(tabId) ?? []) {
    controller.abort(new DOMException('标签页已关闭，原站请求已取消', 'AbortError'));
  }
}

export async function runFetchTask(tabId, execute, timeoutMs = 20_000) {
  const controller = new AbortController();
  const { signal } = controller;
  const pending = pendingByTab.get(tabId) ?? new Set();
  pending.add(controller);
  pendingByTab.set(tabId, pending);
  const timer = setTimeout(() => {
    controller.abort(new DOMException('原站请求超时', 'TimeoutError'));
  }, timeoutMs);
  let rejectOnAbort;
  const cancelled = new Promise((resolve, reject) => {
    rejectOnAbort = () => reject(signal.reason);
    signal.addEventListener('abort', rejectOnAbort, { once: true });
  });
  try {
    return await Promise.race([execute(signal), cancelled]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', rejectOnAbort);
    pending.delete(controller);
    if (!pending.size) pendingByTab.delete(tabId);
  }
}

export async function readResponseText(response, signal) {
  if (!response.body) {
    signal.throwIfAborted();
    return '';
  }
  const reader = response.body.getReader();
  const abort = () => reader.cancel(signal.reason).catch(() => {});
  signal.addEventListener('abort', abort, { once: true });
  try {
    signal.throwIfAborted();
    const tooLarge = () => new RangeError('原站响应超过 4 MiB，已停止读取');
    if (Number(response.headers.get('content-length')) > MAX_FETCH_TEXT_BYTES) throw tooLarge();
    const decoder = new TextDecoder();
    let size = 0;
    let text = '';
    for (;;) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > MAX_FETCH_TEXT_BYTES) throw tooLarge();
      text += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    reader.cancel(error).catch(() => {});
    throw error;
  } finally {
    signal.removeEventListener('abort', abort);
    reader.releaseLock();
  }
}
