function runChecker(worker, payload, signal) {
  return new Promise(resolve => {
    const finish = status => {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      resolve(status);
    };
    const cancel = () => finish('跳过');
    const timer = setTimeout(() => finish('检验超时'), 5000);
    signal.addEventListener('abort', cancel, { once: true });
    worker.onmessage = event => finish(event.data);
    worker.onerror = () => finish('检验失败');
    worker.postMessage(payload);
  });
}

export async function checkResults(judge, samples, results, signal, publish, truncated = false) {
  if (!judge || judge.type === 'traditional') return;
  let worker;
  const checked = results.slice();
  try {
    for (const [index, result] of results.entries()) {
      if (signal.aborted) return;
      let status = '跳过';
      if (!truncated && judge.source && ['AC', 'WA'].includes(result.verdict)) {
        try {
          worker ??= new Worker(new URL('./checker.worker.js', import.meta.url));
          const { input, output } = samples[index];
          status = await runChecker(worker, {
            source: judge.source, input, expected: output, actual: result.stdout ?? result.actual,
          }, signal);
        } catch {
          status = '检验失败';
        }
        if (status === '检验超时' || status === '检验失败') {
          worker?.terminate();
          worker = null;
        }
      }
      if (signal.aborted) return;
      checked[index] = { ...result, checkerStatus: status };
      publish(checked.slice());
    }
  } finally {
    worker?.terminate();
  }
}
