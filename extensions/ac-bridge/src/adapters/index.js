/**
 * 全平台适配器注册中心（必须覆盖仓库 lib/platforms.js 中全部公开平台）。
 */

import { atcoderAdapter } from './atcoder.js';
import { cfGymsAdapter, codeforcesAdapter } from './codeforces.js';
import { luoguAdapter } from './luogu.js';
import { nowcoderAdapter } from './nowcoder.js';

export const ADAPTERS = {
  atcoder: atcoderAdapter,
  codeforces: codeforcesAdapter,
  'cf-gyms': cfGymsAdapter,
  nowcoder: nowcoderAdapter,
  luogu: luoguAdapter,
};

export function getAdapter(platform) {
  return ADAPTERS[platform] || null;
}
