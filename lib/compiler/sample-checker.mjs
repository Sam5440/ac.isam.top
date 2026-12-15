function runChecker(worker, payload, signal) {
  return new Promise(resolve => {
    const finish = result => {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      resolve(result);
    };
    const cancel = () => finish({ status: '跳过' });
    const timer = setTimeout(() => finish({ status: '检验超时' }), 5000);
    signal.addEventListener('abort', cancel, { once: true });
    worker.onmessage = event => finish(event.data);
    worker.onerror = () => finish({ status: '检验失败' });
    try {
      worker.postMessage(payload);
    } catch {
      finish({ status: '检验失败' });
    }
  });
}

export function isAlternative(result) {
  return result?.textVerdict === 'WA' && result.checkerStatus === '通过';
}

export function awaitingCheck(judge, result) {
  return !!judge?.source && result?.verdict === 'WA' && !result.checkerStatus;
}

export function checkedResult(result, { status, reason }) {
  const accepted = result.verdict === 'WA' && status === '通过';
  return {
    ...result,
    ...(accepted ? { verdict: 'AC', textVerdict: 'WA' } : {}),
    checkerStatus: status,
    checkerReason: status === '未通过' ? reason : null,
  };
}

export async function checkResults(judge, samples, results, signal, publish, truncated = false) {
  if (!judge || judge.type === 'traditional') return results;
  const showReasons = globalThis.document?.querySelector('meta[name="ac-judge-reasons"]')?.content !== 'off';
  let worker;
  const checked = results.slice();
  try {
    for (const [index, result] of results.entries()) {
      if (signal.aborted) return checked;
      let outcome = { status: '跳过' };
      if (!truncated && judge.source && ['AC', 'WA'].includes(result.verdict)) {
        try {
          worker ??= new Worker(new URL('./checker.worker.js', import.meta.url));
          const { input, output } = samples[index];
          outcome = await runChecker(worker, {
            showReasons,
            source: judge.source, input, expected: output, actual: result.stdout ?? result.actual,
          }, signal);
        } catch {
          outcome = { status: '检验失败' };
        }
        if (outcome.status === '检验超时' || outcome.status === '检验失败') {
          worker?.terminate();
          worker = null;
        }
      }
      if (signal.aborted) return checked;
      checked[index] = checkedResult(result, outcome);
      publish(checked.slice());
    }
    return checked;
  } finally {
    worker?.terminate();
  }
}
