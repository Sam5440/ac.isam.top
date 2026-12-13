import { pythonVersion } from './runtimes.js';
import { CompilerWorkerClient, inputBuffer } from './worker-client.js';

export { isCrossOriginIsolated } from './worker-client.js';

export class PyClient extends CompilerWorkerClient {
  constructor() {
    super('/compiler-js/py-worker.js', { type: 'module' });
  }

  ensureWorker(version) {
    if (this.worker && version && this.loadedVersionId !== version.id) this.stop();
    if (!this.worker) this.createWorker();
    this.ready = true;
  }

  reset() {
    this.interruptSab = null;
    this.pythonVersion = null;
    this.loadedVersionId = null;
  }

  send(entry) {
    super.send(entry);
    if (this.active === entry && entry.payload.version.id === this.loadedVersionId) this.startClock(entry);
  }

  dispatch(message) {
    if (message.type === 'ready' && this.active) {
      this.pythonVersion = message.pythonVersion;
      this.interruptSab = message.interruptSab;
      this.loadedVersionId = this.active.payload.version.id;
      this.startClock(this.active);
    } else {
      super.dispatch(message);
    }
  }

  async run({ code, stdin = '', interactive = false, versionId, timeoutMs = 10000, ...handlers }) {
    const sab = inputBuffer(interactive);
    const result = await this.request({
      type: 'run', code, stdin, interactive: !!sab, sab, version: pythonVersion(versionId),
    }, { ...handlers, timeoutMs });
    return result.run;
  }

  async lint({ code, versionId, ...handlers }) {
    const result = await this.request({ type: 'lint', code, version: pythonVersion(versionId) }, handlers);
    return result.lint;
  }

  interrupt() {
    if (!this.interruptSab) return false;
    Atomics.store(new Int32Array(this.interruptSab), 0, 2);
    return true;
  }
}
