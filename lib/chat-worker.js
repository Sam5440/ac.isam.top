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

const core = createChatWorkerCore({ sendChat, post, requestSandbox, cancelSandbox });

self.addEventListener('message', (ev) => {
  const msg = ev.data;
  if (!msg || typeof msg !== 'object') return;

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
