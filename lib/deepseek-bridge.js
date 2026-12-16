'use client';

/**
 * 浏览器侧 DeepSeek 网页版对话接线：
 *  - 通过扩展桥（window.postMessage → content-site → background）转发所有
 *    chat.deepseek.com 请求；扩展负责附带登录 Token 与官网 Cookie；
 *  - PoW 求解器（public/deepseek/sha3_wasm_bg.wasm）与 SSE 增量解析在网页端完成；
 *  - 与站内 AI 共用 chat worker 编排、会话存储与消息渲染。
 */

import { BRIDGE_TYPES, createBridgeMessage, isBridgeMessage } from './origin-bridge.mjs';
import {
  DeepSeekWebClient,
  DeepSeekWebError,
  createDeepSeekStore,
  runDeepSeekChat,
} from './deepseek-web.mjs';

const EXT_ACK_TIMEOUT = 10000;
const IDLE_TIMEOUT = 90000;

function abortError() {
  const err = new Error('已停止生成');
  err.name = 'AbortError';
  return err;
}

/**
 * 扩展代理传输：把 `{path, method, body, headers}` 发给扩展后台，由扩展向
 * https://chat.deepseek.com 发起带 Cookie / 登录态的请求。流式响应通过
 * `DEEPSEEK_CHUNK` 推送累计文本快照（节流），最终由 RESPONSE 返回完整文本。
 */
export function createDeepSeekExtensionTransport() {
  return ({ path, method = 'POST', body, headers = {}, signal, onText }) =>
    new Promise((resolve, reject) => {
      if (typeof window === 'undefined') {
        reject(new DeepSeekWebError('DeepSeek 请求只能在浏览器中发起'));
        return;
      }
      const id =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      let settled = false;
      let acked = false;
      let timer = null;

      const cleanup = () => {
        if (timer) clearTimeout(timer);
        timer = null;
        window.removeEventListener('message', onMessage);
        signal?.removeEventListener('abort', onAbort);
      };

      const arm = (ms, message) => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new DeepSeekWebError(message, { needLogin: false }));
        }, ms);
      };

      const finish = (fn) => {
        if (settled) return;
        settled = true;
        cleanup();
        fn();
      };

      const onAbort = () => {
        finish(() => {
          try {
            window.postMessage(createBridgeMessage(BRIDGE_TYPES.DEEPSEEK_ABORT, { id }), location.origin);
          } catch {}
          reject(abortError());
        });
      };

      const onMessage = (event) => {
        if (event.source !== window || event.origin !== location.origin || !isBridgeMessage(event.data)) return;
        const { type, id: messageId, payload } = event.data;
        if (type === BRIDGE_TYPES.DEEPSEEK_ACK && payload?.id === id) {
          if (settled) return;
          if (!acked) {
            acked = true;
            arm(IDLE_TIMEOUT, 'DeepSeek 响应超时，请重试');
          }
          return;
        }
        if (type === BRIDGE_TYPES.DEEPSEEK_CHUNK && payload?.id === id) {
          if (settled) return;
          acked = true;
          arm(IDLE_TIMEOUT, 'DeepSeek 响应中断，请重试');
          if (typeof payload.text === 'string' && onText) {
            try {
              onText(payload.text);
            } catch {}
          }
          return;
        }
        if (type === BRIDGE_TYPES.RESPONSE && messageId === id) {
          finish(() => {
            if (!payload?.ok) {
              reject(
                new DeepSeekWebError(payload?.error || 'DeepSeek 扩展代理请求失败', {
                  status: payload?.status ?? null,
                  needLogin: Boolean(payload?.needLogin),
                }),
              );
              return;
            }
            const data = payload.data || {};
            resolve({
              status: data.status ?? 200,
              headers: data.headers || {},
              text: typeof data.text === 'string' ? data.text : '',
            });
          });
        }
      };

      if (signal?.aborted) {
        reject(abortError());
        return;
      }
      signal?.addEventListener('abort', onAbort, { once: true });
      window.addEventListener('message', onMessage);
      arm(EXT_ACK_TIMEOUT, '未收到浏览器扩展响应：请安装或更新扩展后刷新页面');
      window.postMessage(
        createBridgeMessage(BRIDGE_TYPES.DEEPSEEK_API, { id, path, method, body, headers }, id),
        location.origin,
      );
    });
}

let browserClient = null;
let browserStore = null;

function getClient() {
  if (!browserClient) {
    browserClient = new DeepSeekWebClient({ request: createDeepSeekExtensionTransport() });
  }
  return browserClient;
}

function getStore() {
  if (!browserStore) browserStore = createDeepSeekStore();
  return browserStore;
}

/** 浏览器端执行一轮 DeepSeek 网页对话（与站内 AI 的 sendChat 同签名）。 */
export function runBrowserDeepSeekChat({ messages, cfg, onDelta, signal }) {
  return runDeepSeekChat({
    messages,
    cfg,
    onDelta,
    signal,
    client: getClient(),
    store: getStore(),
  });
}

/** 读取当前登录账号信息（用于扩展状态检查；未登录时抛 DeepSeekWebError）。 */
export async function fetchDeepSeekAccount() {
  const data = await getClient().currentUser();
  return data;
}

/** 清空本机保存的 DeepSeek 会话映射（设置页清空全部对话时调用）。 */
export function clearDeepSeekConversations() {
  try {
    if (browserStore) browserStore.clear();
    else createDeepSeekStore().clear();
  } catch {}
  browserStore = null;
}
