function abortReason(signal) {
  return signal?.reason instanceof Error ? signal.reason : new DOMException('下载已取消', 'AbortError');
}

export async function cacheResponseStream(response, cache, url, { onProgress, signal } = {}) {
  if (!response.body?.getReader || typeof ReadableStream === 'undefined') {
    if (signal?.aborted) throw abortReason(signal);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (signal?.aborted) throw abortReason(signal);
    await cache.put(url, new Response(bytes, { headers: { 'Content-Type': response.headers.get('content-type') || 'application/octet-stream' } }));
    onProgress?.({ url, got: bytes.byteLength, total: bytes.byteLength });
    return bytes.byteLength;
  }

  const reader = response.body.getReader();
  const total = Number(response.headers.get('content-length')) || 0;
  let received = 0;
  let abortListener;

  const body = new ReadableStream({
    start(controller) {
      abortListener = () => {
        const reason = abortReason(signal);
        reader.cancel(reason).catch(() => {});
        try {
          controller.error(reason);
        } catch {}
      };
      if (signal?.aborted) abortListener();
      else signal?.addEventListener('abort', abortListener, { once: true });
    },
    async pull(controller) {
      if (signal?.aborted) {
        abortListener?.();
        return;
      }
      try {
        const { done, value } = await reader.read();
        if (signal?.aborted) throw abortReason(signal);
        if (done) {
          controller.close();
          return;
        }
        received += value.byteLength;
        onProgress?.({ url, got: received, total: total || received });
        controller.enqueue(value);
      } catch (error) {
        try {
          controller.error(error);
        } catch {}
      }
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });

  const headers = { 'Content-Type': response.headers.get('content-type') || 'application/octet-stream' };
  try {
    await cache.put(url, new Response(body, { headers }));
    if (signal?.aborted) throw abortReason(signal);
    return received;
  } catch (error) {
    try {
      await reader.cancel(error);
    } catch {}
    throw error;
  } finally {
    if (abortListener) signal?.removeEventListener('abort', abortListener);
    try {
      reader.releaseLock();
    } catch {}
  }
}

export async function countResponseBytes(response, signal) {
  signal?.throwIfAborted();
  if (!response.body?.getReader) return (await response.arrayBuffer()).byteLength;
  const reader = response.body.getReader();
  const cancel = () => reader.cancel(abortReason(signal)).catch(() => {});
  signal?.addEventListener('abort', cancel, { once: true });
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) return size;
      size += value.byteLength;
    }
  } finally {
    signal?.removeEventListener('abort', cancel);
    try {
      reader.releaseLock();
    } catch {}
  }
}
