import { taskAbortError, taskScheduler } from '../task-scheduler.mjs';

const SAB_DATA_CAP = 256 * 1024;
const COMPILE_HARD_CAP_MS = 180_000;
let nextClientId = 0;

export function versionedWorkerUrl(url, buildId) {
  const versioned = new URL(url, 'https://compiler.invalid');
  versioned.searchParams.set('v', buildId);
  return `${versioned.pathname}${versioned.search}`;
}

function currentBuildId() {
  return globalThis.document?.querySelector('meta[name="ac-build"]')?.getAttribute('content') || 'dev';
}

export function isCrossOriginIsolated() {
  return typeof SharedArrayBuffer !== 'undefined' && globalThis.crossOriginIsolated === true;
}

export function inputBuffer(interactive) {
  return interactive && isCrossOriginIsolated() ? new SharedArrayBuffer(8 + SAB_DATA_CAP) : null;
}

function failure(message, kind = 'internal') {
  return Object.assign(new Error(message), { error: { kind, message } });
}

export class CompilerWorkerClient {
  constructor(url, options) {
    this.url = versionedWorkerUrl(url, currentBuildId());
    this.options = options;
    this.worker = null;
    this.active = null;
    this.reqSeq = 0;
    this.schedulerChannel = `compiler-client-${++nextClientId}`;
  }

  createWorker() {
    const worker = new Worker(this.url, this.options);
    this.worker = worker;
    worker.onmessage = ({ data }) => {
      if (worker === this.worker) this.dispatch(data);
    };
    worker.onerror = (event) => {
      if (worker === this.worker) this.stop(failure(`编译 worker 崩溃：${event.message || this.url}`));
    };
    worker.onmessageerror = () => {
      if (worker === this.worker) this.stop(failure('无法读取编译 worker 返回的数据'));
    };
  }

  request(payload, handlers = {}) {
    return taskScheduler.schedule({
      channel: this.schedulerChannel,
      lane: handlers.lane,
      priority: handlers.priority,
      signal: handlers.signal,
      timeoutMs: handlers.schedulerTimeoutMs,
      cleanup: handlers.cleanup,
      onState: handlers.onTaskState,
    }, ({ signal }) => this.performRequest(payload, { ...handlers, signal }));
  }

  performRequest(payload, handlers = {}) {
    if (this.active) this.stop();
    this.ensureWorker(payload.version);
    return new Promise((resolve, reject) => {
      const entry = {
        payload: { ...payload, id: ++this.reqSeq }, handlers, resolve, reject,
        remaining: handlers.timeoutMs, running: false, waiting: false,
      };
      entry.onAbort = () => {
        if (entry === this.active) this.stop(handlers.signal.reason instanceof Error
          ? handlers.signal.reason
          : taskAbortError());
      };
      if (handlers.signal?.aborted) {
        entry.onAbort();
        reject(handlers.signal.reason instanceof Error ? handlers.signal.reason : taskAbortError());
        return;
      }
      handlers.signal?.addEventListener('abort', entry.onAbort, { once: true });
      this.active = entry;
      entry.timer = setTimeout(() => {
        if (entry === this.active) this.stop(failure('编译或初始化超时（180s 硬上限），已强制终止', 'timeout'));
      }, COMPILE_HARD_CAP_MS);
      if (this.ready) this.send(entry);
    });
  }

  send(entry) {
    try {
      this.worker.postMessage(entry.payload);
    } catch (error) {
      this.stop(error);
    }
  }

  startClock(entry) {
    if (entry.running || entry.remaining == null || entry.timeout) return;
    clearTimeout(entry.timer);
    entry.running = true;
    entry.startedAt = performance.now();
    entry.timer = setTimeout(() => {
      if (this.active !== entry) return;
      const label = entry.payload.type === 'run-cases' ? '样例运行' : '运行';
      entry.timeout = failure(`${label}超时（${entry.handlers.timeoutMs / 1000}s），已终止`, 'timeout');
      if (!this.interrupt?.()) {
        this.stop(entry.timeout);
        return;
      }
      entry.timer = setTimeout(() => {
        if (this.active === entry) this.stop(entry.timeout);
      }, 2000);
      entry.handlers.onStage?.('中断中…');
    }, Math.max(0, entry.remaining));
  }

  waitForInput(entry) {
    if (entry.timeout || !entry.payload.sab || entry.waiting) return;
    if (entry.running) {
      clearTimeout(entry.timer);
      entry.remaining -= performance.now() - entry.startedAt;
      entry.running = false;
    }
    entry.waiting = true;
    const feed = (text) => {
      if (this.active !== entry || entry.feed !== feed) return;
      entry.feed = null;
      entry.waiting = false;
      const buffer = entry.payload.sab;
      const control = new Int32Array(buffer);
      const bytes = new TextEncoder().encode(String(text ?? ''));
      const capped = bytes.subarray(0, SAB_DATA_CAP);
      new Uint8Array(buffer, 8).set(capped);
      Atomics.store(control, 1, capped.length);
      Atomics.store(control, 0, capped.length ? 2 : 3);
      Atomics.notify(control, 0);
      this.startClock(entry);
      if (bytes.length > capped.length) entry.handlers.onLog?.(`[stdin 超过 ${SAB_DATA_CAP / 1024}KB,已截断]\n`);
    };
    entry.feed = feed;
    if (entry.handlers.onNeedInput) entry.handlers.onNeedInput(feed);
    else feed('');
  }

  dispatch(message) {
    const entry = this.active;
    if (!entry || (message.id != null && message.id !== entry.payload.id)) return;
    if (message.type === 'stage') {
      if (message.stage.startsWith('运行')) this.startClock(entry);
      entry.handlers.onStage?.(message.stage);
    } else if (message.type === 'need-input') {
      this.waitForInput(entry);
    } else if (message.type === 'out' || message.type === 'err') {
      entry.handlers.onOutput?.(message.type, message.text);
    } else if (message.type === 'case') {
      entry.handlers.onCase?.(message);
    } else if (message.type === 'log') {
      (entry.handlers.onLog ?? this.onLog)?.(message.text);
    } else if (message.type === 'progress') {
      (entry.handlers.onProgress ?? this.onProgress)?.(message.dl);
    } else if (message.id === entry.payload.id && typeof message.ok === 'boolean') {
      if (entry.timeout) return this.stop(entry.timeout);
      clearTimeout(entry.timer);
      entry.handlers.signal?.removeEventListener('abort', entry.onAbort);
      this.active = null;
      if (message.ok) entry.resolve(message);
      else entry.reject(Object.assign(new Error(message.error?.message ?? 'worker 错误'), { error: message.error }));
    }
  }

  stop(error = failure('已终止当前运行', 'cancelled')) {
    const worker = this.worker;
    const entry = this.active;
    if (!entry && error.error?.kind === 'cancelled') taskScheduler.cancelPending(this.schedulerChannel, error);
    this.worker = null;
    this.active = null;
    this.ready = false;
    this.reset(error);
    if (entry) {
      clearTimeout(entry.timer);
      entry.handlers.signal?.removeEventListener('abort', entry.onAbort);
      entry.reject(error);
    }
    worker?.terminate();
  }

  dispose() {
    this.stop();
  }
}
