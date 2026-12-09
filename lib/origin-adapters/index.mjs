/**
 * 网页端全平台适配器注册表（与 lib/platforms.js 严格对齐，由 test/origin-bridge.test.mjs 守卫）。
 *
 * 架构说明（薄原语插件 + 网页端业务编排）：
 * - 所有 OJ 平台的 HTML 解析、CSRF/语言提取、提交参数拼装、判题结果解析与人机验证判定全部放在网页端；
 * - 浏览器扩展仅提供受域名白名单约束的固定原语（FETCH / FILL_FRAME / FRAME_SNAPSHOT / SYNC_COOKIES），
 *   绝不执行任何远程代码，既满足 Edge Add-ons / Chrome Web Store MV3 规则，又让平台适配变更无需频繁发版插件。
 */

import { BRIDGE_TYPES } from '../origin-bridge.mjs';
import { atcoderAdapter } from './atcoder.mjs';
import { cfGymsAdapter, codeforcesAdapter } from './codeforces.mjs';
import { luoguAdapter } from './luogu.mjs';
import { nowcoderAdapter } from './nowcoder.mjs';

export const WEB_ADAPTERS = Object.freeze({
  atcoder: atcoderAdapter,
  codeforces: codeforcesAdapter,
  'cf-gyms': cfGymsAdapter,
  nowcoder: nowcoderAdapter,
  luogu: luoguAdapter,
});

export function getWebAdapter(platform) {
  return WEB_ADAPTERS[platform] || null;
}

/**
 * 将薄原语扩展的 FETCH 通道封装为标准 Fetch 兼容函数，供所有网页端适配器直接消费。
 * 扩展后台会严格校验目标 URL 必须属于白名单 OJ 域名，仅传输纯 HTTP 文本数据。
 */
export function createBridgeFetch(sendRequest, platform = null) {
  return async function bridgeFetch(url, init = {}) {
    const res = await sendRequest(BRIDGE_TYPES.FETCH, {
      platform,
      url: String(url),
      method: String(init.method || 'GET').toUpperCase(),
      headers: init.headers && typeof init.headers === 'object' ? Object.fromEntries(Object.entries(init.headers)) : {},
      body: typeof init.body === 'string' ? init.body : undefined,
    });
    if (!res?.ok || !res.data) {
      throw new Error(res?.error || '扩展网络请求失败');
    }
    const { status = 0, url: finalUrl = String(url), headers = {}, text = '' } = res.data;
    const hdr = new Headers();
    if (headers && typeof headers === 'object') {
      for (const [k, v] of Object.entries(headers)) {
        if (k && v != null) hdr.set(k, String(v));
      }
    }
    return {
      ok: status >= 200 && status < 300,
      status,
      url: finalUrl,
      headers: hdr,
      async text() {
        return String(text ?? '');
      },
      async json() {
        return JSON.parse(String(text ?? ''));
      },
    };
  };
}
