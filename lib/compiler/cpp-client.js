import { CompilerWorkerClient, inputBuffer } from './worker-client.js';

export { isCrossOriginIsolated } from './worker-client.js';

const modules = new Map();
const level = (value) => value === 'O1' || value === 'O2' ? value : 'O0';

export function artifactKey(version, { source, std, optimization }) {
  if (!version || !source || source.length > 512000) return null;
  if (/__(?:TIME|DATE|TIMESTAMP|FILE(?:_NAME)?|BASE_FILE)__|__builtin_(?:FILE|source_location)|\bsource_location\b|__has_include|##|\\\r?\n|#\s*(?:embed|include_next|import)\b/.test(source)) return null;
  for (const match of source.matchAll(/#\s*include\b([^\n]*)/g)) {
    if (!/^\s*<[\w+./-]+>/.test(match[1]) || match[1].includes('..')) return null;
  }
  return `${version}\n${std}\n${level(optimization)}\n${source}`;
}

function remember(key, artifact) {
  modules.delete(key);
  modules.set(key, artifact);
  if (modules.size > 4) modules.delete(modules.keys().next().value);
}

export class CppClient extends CompilerWorkerClient {
  constructor() {
    super('/compiler-js/cpp-worker.js');
  }

  ensureWorker() {
    if (this.worker) return this.readyPromise;
    this.createWorker();
    this.readyPromise = new Promise((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });
    this.readyPromise.catch(() => {});
    return this.readyPromise;
  }

  reset(error) {
    this.cacheVersion = null;
    this.warmed = null;
    this.rejectReady?.(error);
    this.resolveReady = null;
    this.rejectReady = null;
    this.readyPromise = null;
    this.exnref = null;
  }

  send(entry) {
    const { payload } = entry;
    payload.optimization = level(payload.optimization);
    if (payload.type === 'run' || payload.type === 'run-cases' || payload.predict) {
      entry.key = artifactKey(this.cacheVersion, payload);
      payload.cacheable = !!entry.key;
      const artifact = modules.get(entry.key);
      if (artifact) {
        try {
          this.worker.postMessage({ ...payload, artifact });
          remember(entry.key, artifact);
          return;
        } catch {
          modules.delete(entry.key);
        }
      }
    }
    super.send(entry);
  }

  dispatch(message) {
    if (message.type === 'ready') {
      if (this.ready) return;
      this.ready = true;
      this.exnref = message.exnref;
      this.cacheVersion = message.cacheVersion;
      this.resolveReady(message);
      if (this.active) this.send(this.active);
    } else if (message.type === 'artifact') {
      const entry = this.active;
      if (entry?.key && message.id === entry.payload.id && message.artifact instanceof WebAssembly.Module) {
        remember(entry.key, message.artifact);
      }
    } else if (message.type === 'init-error') {
      this.stop(new Error(message.message));
    } else {
      super.dispatch(message);
    }
  }

  async prepare({ source, std = 'c++20', optimization = 'O0', predict = false, signal }) {
    if (this.active || signal?.aborted) return null;
    const options = { source, std, optimization };
    const key = artifactKey(this.cacheVersion || this.url, options);
    if (predict && (!key || modules.has(key))) return null;
    const warmKey = `${std}:${level(optimization)}:${source.includes('bits/stdc++.h')}`;
    if (!predict && this.warmed === warmKey) return null;
    const result = await this.request({ type: 'prepare', ...options, predict }, {
      lane: 'background', priority: -20, schedulerTimeoutMs: 60000, signal,
      onLog() {}, onProgress() {},
    });
    if (this.worker && !result.prepared?.cacheHit) this.warmed = warmKey;
    return result.prepared;
  }

  async run({ source, std = 'c++20', optimization, stdin = '', interactive = false, timeoutMs = 10000, ...handlers }) {
    const sab = inputBuffer(interactive);
    const result = await this.request({
      type: 'run', source, optimization, std, stdin, interactive: !!sab, sab,
    }, { ...handlers, timeoutMs });
    return result.run;
  }

  async runCases({ source, std = 'c++20', optimization, stdins = [], timeoutMs = 30000, perCaseTimeoutMs = 0, ...handlers }) {
    const result = await this.request({ type: 'run-cases', source, std, optimization, stdins, perCaseTimeoutMs }, { ...handlers, timeoutMs });
    return result.runCases;
  }

  async check({ source, std = 'c++20', optimization, ...handlers }) {
    const result = await this.request({ type: 'check', source, std, optimization }, handlers);
    return result.check;
  }

  async complete({ source, std = 'c++20', optimization, line, col }) {
    if (this.active && this.active.payload.type !== 'prepare') return [];
    const result = await this.request({ type: 'complete', source, std, optimization, line, col }, { lane: 'background', priority: -10, schedulerTimeoutMs: 30000 });
    return result.completions;
  }
}
