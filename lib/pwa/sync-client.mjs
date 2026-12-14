export async function abortSwSync({
  serviceWorker = globalThis.navigator?.serviceWorker,
  timeoutMs = 5000,
  createChannel = () => new MessageChannel(),
} = {}) {
  if (!serviceWorker) return false;
  const channels = [];
  let timer;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('等待离线同步停止超时，请刷新页面后重试')), timeoutMs);
  });
  try {
    const initialController = serviceWorker.controller;
    const registration = await Promise.race([serviceWorker.getRegistration?.(), timeout]);
    const workers = new Set([initialController, serviceWorker.controller, registration?.active]);
    const requests = [];
    for (const worker of workers) {
      if (!worker || worker.state === 'redundant') continue;
      requests.push(new Promise((resolve, reject) => {
        const channel = createChannel();
        channels.push(channel);
        channel.port1.onmessage = ({ data }) => {
          if (data?.type === 'SYNC_ABORTED') resolve(data.aborted === true);
          else reject(new Error('未收到有效的离线同步停止确认'));
        };
        channel.port1.onmessageerror = () => reject(new Error('无法读取离线同步停止确认'));
        worker.postMessage({ type: 'ABORT_SYNC' }, [channel.port2]);
      }));
    }
    const confirmations = await Promise.race([Promise.all(requests), timeout]);
    return confirmations.some(Boolean);
  } finally {
    clearTimeout(timer);
    for (const { port1, port2 } of channels) {
      port1.onmessage = null;
      port1.onmessageerror = null;
      port1.close();
      port2.close();
    }
  }
}

export function syncResult({ meta, failed = 0, added = 0, total = 0 }) {
  const failures = meta?.failed ?? failed;
  if (meta?.compilerFiles != null) {
    const count = meta.compilerFiles;
    return failures
      ? { ok: false, message: `C++ 运行时未就绪，已缓存 ${Math.max(0, count - failures)}/${count} 个文件，失败 ${failures} 个，请重试` }
      : { ok: true, message: `C++ 运行时同步完成，已缓存 ${count} 个文件` };
  }
  return failures
    ? { ok: false, message: `离线题库有 ${failures} 个页面或资源同步失败，请重试` }
    : { ok: true, message: `离线题库同步完成，已缓存 ${meta?.pages ?? total} 页，新增 ${added} 页` };
}
