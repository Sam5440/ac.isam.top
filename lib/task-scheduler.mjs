const DEFAULT_PRIORITIES = { background: 0, foreground: 10 };

let nextRequestId = 0;

export function taskAbortError(message = '任务已取消', kind = 'cancelled') {
  const error = new Error(message);
  error.name = kind === 'timeout' ? 'TimeoutError' : 'AbortError';
  error.error = { kind, message };
  return error;
}

function asAbortError(reason) {
  return reason instanceof Error ? reason : taskAbortError(String(reason ?? '任务已取消'));
}

function notify(onState, state, detail) {
  try {
    onState?.(state, detail);
  } catch {}
}

function delay(ms, signal) {
  if (!ms) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const finish = () => {
      signal.removeEventListener('abort', onAbort);
      clearTimeout(timer);
      resolve();
    };
    const onAbort = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      reject(asAbortError(signal.reason));
    };
    const timer = setTimeout(finish, ms);
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function raceWithSignal(operation, signal) {
  if (signal.aborted) throw asAbortError(signal.reason);
  let onAbort;
  try {
    return await Promise.race([
      operation,
      new Promise((_, reject) => {
        onAbort = () => reject(asAbortError(signal.reason));
        signal.addEventListener('abort', onAbort, { once: true });
      }),
    ]);
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
}

export class TaskScheduler {
  constructor({ priorities = DEFAULT_PRIORITIES } = {}) {
    this.priorities = priorities;
    this.channels = new Map();
  }

  schedule({
    channel = 'default',
    lane = 'foreground',
    priority = this.priorities[lane] ?? 0,
    signal: externalSignal,
    timeoutMs = 0,
    retries = 0,
    retryDelayMs = 0,
    retryOn = (error) => error?.name !== 'AbortError' && error?.error?.kind !== 'cancelled',
    onState,
    cleanup,
  } = {}, execute) {
    if (typeof execute !== 'function') throw new TypeError('任务执行器必须是函数');
    if (externalSignal?.aborted) return Promise.reject(asAbortError(externalSignal.reason));
    const previous = this.channels.get(channel);
    const occupied = previous && !previous.controller.signal.aborted && previous.phase !== 'cleanup';
    if (occupied && previous.priority > priority) {
      return Promise.reject(taskAbortError('已终止当前运行：高优先级任务正在运行'));
    }
    if (occupied && previous.priority === priority && previous.lane !== lane) {
      return Promise.reject(taskAbortError('已终止当前运行：任务通道已被同优先级任务占用'));
    }

    const controller = new AbortController();
    let resolveDone;
    const record = {
      requestId: `task-${++nextRequestId}`,
      lane,
      priority,
      controller,
      phase: 'pending',
      done: new Promise((resolve) => { resolveDone = resolve; }),
      timer: null,
    };
    this.channels.set(channel, record);

    let removeExternalAbort = null;
    if (externalSignal) {
      const onAbort = () => controller.abort(asAbortError(externalSignal.reason));
      externalSignal.addEventListener('abort', onAbort, { once: true });
      removeExternalAbort = () => externalSignal.removeEventListener('abort', onAbort);
    }
    if (timeoutMs > 0) {
      record.timer = setTimeout(() => {
        controller.abort(taskAbortError(`任务超时（${timeoutMs}ms）`, 'timeout'));
      }, timeoutMs);
    }
    if (occupied) {
      previous.controller.abort(taskAbortError(previous.priority < priority
        ? '已终止当前运行：已被更高优先级任务抢占'
        : '已终止当前运行：已被更新任务替代'));
    }

    const context = {
      requestId: record.requestId,
      channel,
      lane,
      signal: controller.signal,
      throwIfAborted() {
        if (controller.signal.aborted) throw asAbortError(controller.signal.reason);
      },
    };

    const run = async () => {
      let attempt = 0;
      try {
        if (previous) await previous.done;
        context.throwIfAborted();
        notify(onState, 'running', { requestId: record.requestId, attempt });
        record.phase = 'running';
        while (true) {
          context.throwIfAborted();
          try {
            const operation = Promise.resolve(execute({ ...context, attempt }));
            operation.catch(() => {});
            const result = await raceWithSignal(operation, controller.signal);
            context.throwIfAborted();
            record.phase = 'cleanup';
            notify(onState, 'succeeded', { requestId: record.requestId, attempt });
            return result;
          } catch (error) {
            if (controller.signal.aborted) throw asAbortError(controller.signal.reason);
            if (attempt >= retries || !retryOn(error, attempt)) throw error;
            attempt += 1;
            notify(onState, 'retrying', { requestId: record.requestId, attempt, error });
            await delay(retryDelayMs, controller.signal);
          }
        }
      } catch (error) {
        record.phase = 'cleanup';
        const failure = controller.signal.aborted ? asAbortError(controller.signal.reason) : error;
        const cancelled = controller.signal.aborted || failure?.name === 'AbortError' || failure?.error?.kind === 'cancelled';
        notify(onState, failure?.error?.kind === 'timeout' ? 'timed-out' : cancelled ? 'cancelled' : 'failed', {
          requestId: record.requestId,
          error: failure,
        });
        throw failure;
      } finally {
        clearTimeout(record.timer);
        removeExternalAbort?.();
        try {
          if (cleanup) await cleanup({ requestId: record.requestId, signal: controller.signal });
        } catch {}
        if (this.channels.get(channel) === record) this.channels.delete(channel);
        resolveDone();
      }
    };

    return run();
  }

  cancelPending(channel, reason) {
    return this.channels.get(channel)?.phase === 'pending' ? this.cancel(channel, null, reason) : 0;
  }

  cancel(channel, lane, reason = taskAbortError()) {
    const task = this.channels.get(channel);
    if (!task || task.phase === 'cleanup' || task.controller.signal.aborted || (lane != null && task.lane !== lane)) return 0;
    task.controller.abort(reason);
    return 1;
  }

  get size() {
    return this.channels.size;
  }
}

export const taskScheduler = new TaskScheduler();
