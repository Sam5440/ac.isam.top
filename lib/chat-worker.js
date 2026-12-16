/**
 * AI 对话引擎的 Web Worker 入口。
 *
 * 为什么放在 worker 里：题目页切换只会卸载 React 组件，worker 不属于任何
 * 组件树，因此流式请求、Agent 轮次与消息状态都不会随路由变化中断 —— 这就是
 * 「切到 B 题，A 题的对话继续在后台生成」的实现基础。
 *
 * 本文件只做接线，编排逻辑在 lib/chat-worker-core.mjs（无 DOM、可单测）：
 *  - 网络流式：直接复用 lib/chat.js 的 sendChat（SSE 解析、失败降级）；
 *  - 沙盒运行：worker 里没有 localStorage（cp-settings）也不宜嵌套 wasm
 *    worker，所以通过 postMessage 交给主线程执行，结果再回传；
 *  - 落盘：worker 没有 localStorage，persist 消息由主线程写 lib/chat-store。
 */

import { sendChat } from './chat.js';
import { createChatWorkerCore } from './chat-worker-core.mjs';

/** runId → { scope, resolve }：等待主线程返回沙盒结果。 */
const pendingSandbox = new Map();
let seq = 0;

const post = (msg) => {
  try {
    self.postMessage(msg);
  } catch {
    /* 主线程已销毁 */
  }
};

function requestSandbox({ scope, reqs, req, samples }) {
  return new Promise((resolve) => {
    const runId = `sb${++seq}`;
    pendingSandbox.set(runId, { scope, resolve });
    post({ t: 'sandbox-run', scope, runId, reqs, req, samples });
  });
}

function cancelSandbox(scope) {
  for (const [runId, entry] of pendingSandbox) {
    if (entry.scope !== scope) continue;
    pendingSandbox.delete(runId);
    entry.resolve({ report: '【沙盒运行结果】已取消。' });
  }
}

/** runId → { onDelta, resolve, reject }：等待主线程执行 DeepSeek 网页对话。 */
const pendingDeepSeek = new Map();
let deepseekSeq = 0;

/**
 * DeepSeek 网页对话的 PoW / SSE / 扩展代理都在主线程执行（worker 里没有
 * window 与扩展桥），这里通过 postMessage 往返，流式增量与站内 AI 完全同路。
 */
function rpcDeepSeek({ messages, cfg, onDelta, signal }) {
  return new Promise((resolve, reject) => {
    const runId = `ds${++deepseekSeq}`;
    let settled = false;
    const finish = (fn) => {
      if (settled) return;
      settled = true;
      pendingDeepSeek.delete(runId);
      signal?.removeEventListener('abort', onAbort);
      fn();
    };
    const onAbort = () => {
      try {
        post({ t: 'deepseek-abort', runId });
      } catch {}
      finish(() => {
        const err = new Error('已停止生成');
        err.name = 'AbortError';
        reject(err);
      });
    };
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    pendingDeepSeek.set(runId, {
      onDelta,
      resolve: (value) => finish(() => resolve(value)),
      reject: (err) => finish(() => reject(err)),
    });
    post({ t: 'deepseek-run', runId, messages, cfg });
  });
}

async function engineSendChat(args) {
  if (args?.cfg?.source === 'deepseek') return rpcDeepSeek(args);
  return sendChat(args);
}

const core = createChatWorkerCore({ sendChat: engineSendChat, post, requestSandbox, cancelSandbox });

self.addEventListener('message', (ev) => {
  const msg = ev.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.t === 'deepseek-delta') {
    const entry = pendingDeepSeek.get(msg.runId);
    entry?.onDelta?.('', String(msg.content || ''), String(msg.reasoning || ''));
    return;
  }

  if (msg.t === 'deepseek-done') {
    const entry = pendingDeepSeek.get(msg.runId);
    if (!entry) return;
    if (msg.error) {
      const err = new Error(msg.error);
      if (msg.aborted) err.name = 'AbortError';
      entry.reject(err);
    } else {
      entry.resolve(String(msg.content || ''));
    }
    return;
  }

  if (msg.t === 'sandbox-answer') {
    const entry = pendingSandbox.get(msg.runId);
    if (!entry) return;
    pendingSandbox.delete(msg.runId);
    entry.resolve({ report: msg.report });
    return;
  }

  if (msg.t === 'sandbox-stage') {
    const entry = pendingSandbox.get(msg.runId);
    if (entry) core.handle({ t: 'stage', scope: entry.scope, stage: msg.stage });
    return;
  }

  core.handle(msg);
});
