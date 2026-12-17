'use client';

/**
 * 探测「AC 题库 · 原站内嵌与一键提交」扩展连接状态。
 * status: 'checking' | 'missing' | 'outdated' | 'ready'
 */
import { useEffect, useState } from 'react';
import {
  BRIDGE_TYPES,
  createBridgeMessage,
  describeExtensionVersionDiff,
  isBridgeMessage,
} from '@/lib/origin-bridge.mjs';

export const DEEPSEEK_REQUIRED_CAP = 'DEEPSEEK_API';

export function useExtensionReady() {
  const [state, setState] = useState({
    status: 'checking',
    version: null,
    caps: [],
    diff: null,
    cookieCompat: null,
    deepseekCookieSync: null,
    deepseekBgTab: null,
    hasAuthStatus: false,
  });

  useEffect(() => {
    function receive(event) {
      if (event.source !== window || event.origin !== location.origin || !isBridgeMessage(event.data)) return;
      if (event.data.type !== BRIDGE_TYPES.READY) return;
      const payload = event.data.payload || {};
      const caps = Array.isArray(payload.caps) ? payload.caps : [];
      const version = typeof payload.version === 'string' ? payload.version : null;
      const diff = version ? describeExtensionVersionDiff(version) : null;
      setState({
        status: caps.includes(DEEPSEEK_REQUIRED_CAP) ? 'ready' : 'outdated',
        version,
        caps,
        diff,
        cookieCompat: typeof payload.cookieCompat === 'boolean' ? payload.cookieCompat : null,
        deepseekCookieSync: typeof payload.deepseekCookieSync === 'boolean' ? payload.deepseekCookieSync : null,
        deepseekBgTab: typeof payload.deepseekBgTab === 'boolean' ? payload.deepseekBgTab : null,
        hasAuthStatus: caps.includes('AUTH_STATUS'),
      });
    }
    window.addEventListener('message', receive);
    try {
      window.postMessage(createBridgeMessage(BRIDGE_TYPES.HELLO), location.origin);
    } catch {}
    const timer = setTimeout(() => {
      setState((prev) => (prev.status === 'checking' ? { ...prev, status: 'missing' } : prev));
    }, 1600);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('message', receive);
    };
  }, []);

  return state;
}

export default useExtensionReady;
