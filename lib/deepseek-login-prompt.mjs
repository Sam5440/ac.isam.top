/**
 * AI 对话 DeepSeek 登录态检测与每日首次登录提示弹窗的纯逻辑工具。
 */

export const DEEPSEEK_OPENED_DAY_KEY = 'ac-deepseek-opened-day-v1';
export const DEEPSEEK_AUTO_SYNC_ATTEMPTS = 3;
export const DEEPSEEK_AUTO_SYNC_TIMEOUT_MS = 10000;

function defaultStore() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** 返回用户本机当前日历日期字符串 `YYYY-MM-DD`（使用本地时区而非 UTC）。 */
export function localDateKey(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** 判断用户当天是否已经在本设备主动打开过 DeepSeek 窗口。 */
export function hasOpenedDeepSeekToday(store = defaultStore(), now = new Date()) {
  if (!store || typeof store.getItem !== 'function') return false;
  const today = localDateKey(now);
  if (!today) return false;
  try {
    return store.getItem(DEEPSEEK_OPENED_DAY_KEY) === today;
  } catch {
    return false;
  }
}

/** 记录用户今天已经主动打开过 DeepSeek 官网窗口。 */
export function markDeepSeekOpenedToday(store = defaultStore(), now = new Date()) {
  if (!store || typeof store.setItem !== 'function') return false;
  const today = localDateKey(now);
  if (!today) return false;
  try {
    store.setItem(DEEPSEEK_OPENED_DAY_KEY, today);
    return true;
  } catch {
    return false;
  }
}

/**
 * 判定在插件已就绪的前提下，当前是否应该自动弹出 DeepSeek 未登录提示弹窗：
 * 仅当来源为 DeepSeek、插件就绪且支持 AUTH_STATUS、状态为未同步/失败/超时，
 * 且当天尚未主动打开过 DeepSeek 窗口、本次会话尚未自动弹出过时返回 true。
 */
export function shouldPromptDeepSeekLogin({
  isDeepSeek,
  extensionReady,
  hasAuthStatus,
  status,
  openedToday,
  alreadyPrompted,
}) {
  if (!isDeepSeek || !extensionReady || !hasAuthStatus) return false;
  if (status !== 'need_login' && status !== 'error' && status !== 'timeout') return false;
  if (openedToday || alreadyPrompted) return false;
  return true;
}
