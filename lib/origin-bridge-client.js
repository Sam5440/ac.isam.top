'use client';

import { BRIDGE_TYPES, createBridgeMessage, isBridgeMessage } from '@/lib/origin-bridge.mjs';

let bridgeRequestSeq = 0;

/**
 * 向浏览器扩展发送一次请求-响应消息并等待对应 id 的 RESPONSE。
 * @param {string} type
 * @param {object} [payload]
 * @param {{ timeoutMs?: number }} [opts]
 * @returns {Promise<object>}
 */
export function sendBridgeRequest(type, payload = {}, { timeoutMs = 25000 } = {}) {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined') {
      reject(new Error('仅浏览器环境支持扩展通信'));
      return;
    }
    const id = `bridge_${Date.now()}_${++bridgeRequestSeq}`;
    const cleanup = () => {
      window.clearTimeout(timer);
      window.removeEventListener('message', receive);
    };
    const receive = (event) => {
      if (event.source !== window || event.origin !== location.origin || !isBridgeMessage(event.data)) return;
      if (event.data.type !== BRIDGE_TYPES.RESPONSE || event.data.id !== id) return;
      cleanup();
      resolve(event.data.payload || {});
    };
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error('扩展响应超时，请确认扩展已启用。'));
    }, timeoutMs);
    window.addEventListener('message', receive);
    try {
      window.postMessage(createBridgeMessage(type, payload, id), location.origin);
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}
