import { CompilerWorkerClient, inputBuffer } from './worker-client.js';

export { isCrossOriginIsolated } from './worker-client.js';

const INTERACTIVE_FLUSH_SUFFIX = `
#include <cstdio>
#include <iostream>
namespace { [[maybe_unused]] const int __ys_interactive_unbuffered = (std::setvbuf(stdout, nullptr, _IONBF, 0), std::cout.setf(std::ios::unitbuf), 0); }
`;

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
    this.rejectReady?.(error);
    this.resolveReady = null;
    this.rejectReady = null;
    this.readyPromise = null;
    this.exnref = null;
  }

  dispatch(message) {
    if (message.type === 'ready') {
      if (this.ready) return;
      this.ready = true;
      this.exnref = message.exnref;
      this.resolveReady(message);
      if (this.active) this.send(this.active);
    } else if (message.type === 'init-error') {
      this.stop(new Error(message.message));
    } else {
      super.dispatch(message);
    }
  }

  async run({ source, std = 'c++20', stdin = '', interactive = false, timeoutMs = 10000, ...handlers }) {
    const sab = inputBuffer(interactive);
    const result = await this.request({
      type: 'run', source: sab ? source + INTERACTIVE_FLUSH_SUFFIX : source, std, stdin, interactive: !!sab, sab,
    }, { ...handlers, timeoutMs });
    return result.run;
  }

  async runCases({ source, std = 'c++20', stdins = [], timeoutMs = 30000, perCaseTimeoutMs = 0, ...handlers }) {
    const result = await this.request({ type: 'run-cases', source, std, stdins, perCaseTimeoutMs }, { ...handlers, timeoutMs });
    return result.runCases;
  }

  async check({ source, std = 'c++20', ...handlers }) {
    const result = await this.request({ type: 'check', source, std }, handlers);
    return result.check;
  }

  async complete({ source, std = 'c++20', line, col }) {
    if (this.active) return [];
    const result = await this.request({ type: 'complete', source, std, line, col }, { lane: 'background', priority: -10, schedulerTimeoutMs: 30000 });
    return result.completions;
  }
}
