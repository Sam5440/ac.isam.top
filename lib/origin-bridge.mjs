/**
 * 站点 ↔ 浏览器扩展（AC 题库原站联动扩展）的统一通信协议与配置纯模块。
 *
 * 协议：`ac-bridge/v1`，经 window.postMessage 双向传输：
 *   { ns: 'ac-bridge', v: 1, type, id?, payload? }
 *
 * 消息流：
 *   Page -> Extension:
 *     HELLO         探测扩展是否就绪
 *     GET_LANGS     拉取目标平台该题的提交语言列表（用于一键提交）
 *     SUBMIT        一键提交代码（扩展后台执行；遇验证码/未登录返回 needUser）
 *     POLL_VERDICT  查询指定提交的判题进度
 *     FILL_FRAME    把代码与语言填入当前内嵌 iframe 的原站编辑器
 *     CONFIGURE_FRAME 通知内嵌 iframe 切换原站精简/完整显示
 *     SYNC_COOKIES  主动触发一次当前平台 Cookie SameSite 兼容同步
 *
 *   Extension -> Page:
 *     READY         { impl: 'extension', version, caps, platforms, cookieCompat }
 *     RESPONSE      { ok, data?, error?, needUser?: 'login'|'captcha'|'forbidden'|'unsupported', url? } (带对应 id)
 *     VERDICT       { platform, problemId, submissionId, status, normalized, timeMs?, memoryKb?, final, url? }
 *     FRAME_STATE   { platform, problemId, url, loggedIn?, hasCaptcha?, ready }
 */

export const BRIDGE_NS = 'ac-bridge';
export const BRIDGE_VERSION = 1;

export const BRIDGE_TYPES = Object.freeze({
  HELLO: 'HELLO',
  READY: 'READY',
  GET_LANGS: 'GET_LANGS',
  SUBMIT: 'SUBMIT',
  POLL_VERDICT: 'POLL_VERDICT',
  FILL_FRAME: 'FILL_FRAME',
  CONFIGURE_FRAME: 'CONFIGURE_FRAME',
  SYNC_COOKIES: 'SYNC_COOKIES',
  RESPONSE: 'RESPONSE',
  VERDICT: 'VERDICT',
  FRAME_STATE: 'FRAME_STATE',
});

export const EXTENSION_DOWNLOAD_PATH = '/downloads/ac-bridge-extension.zip';
export const EXTENSION_LOCAL_DIR = 'extensions/ac-bridge';

export const DEFAULT_ORIGIN_EMBED = Object.freeze({
  enabled: true,
  autoLoad: true,
  defaultTab: 'statement', // 'statement' | 'submit' | 'records'
  height: 760,
  compactOrigin: false,
  confirmSubmit: false,
  langMap: {},
});

const VALID_TABS = new Set(['statement', 'submit', 'records']);

export function normalizeOriginEmbed(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_ORIGIN_EMBED, langMap: {} };
  }
  const heightNum = Number(raw.height);
  const height = Number.isFinite(heightNum)
    ? Math.min(1600, Math.max(400, Math.round(heightNum)))
    : DEFAULT_ORIGIN_EMBED.height;

  const langMap = {};
  if (raw.langMap && typeof raw.langMap === 'object' && !Array.isArray(raw.langMap)) {
    for (const [platform, entry] of Object.entries(raw.langMap)) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const clean = {};
      if (typeof entry.cpp === 'string' && entry.cpp.trim()) clean.cpp = entry.cpp.trim().slice(0, 64);
      if (typeof entry.python === 'string' && entry.python.trim()) clean.python = entry.python.trim().slice(0, 64);
      if (Object.keys(clean).length) langMap[String(platform).slice(0, 32)] = clean;
    }
  }

  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_ORIGIN_EMBED.enabled,
    autoLoad: typeof raw.autoLoad === 'boolean' ? raw.autoLoad : DEFAULT_ORIGIN_EMBED.autoLoad,
    defaultTab: VALID_TABS.has(raw.defaultTab) ? raw.defaultTab : DEFAULT_ORIGIN_EMBED.defaultTab,
    height,
    compactOrigin: typeof raw.compactOrigin === 'boolean' ? raw.compactOrigin : DEFAULT_ORIGIN_EMBED.compactOrigin,
    confirmSubmit: typeof raw.confirmSubmit === 'boolean' ? raw.confirmSubmit : DEFAULT_ORIGIN_EMBED.confirmSubmit,
    langMap,
  };
}

export function createBridgeMessage(type, payload = {}, id = undefined) {
  const msg = { ns: BRIDGE_NS, v: BRIDGE_VERSION, type, payload };
  if (id !== undefined && id !== null) msg.id = String(id);
  return msg;
}

export function isBridgeMessage(data) {
  return Boolean(
    data &&
      typeof data === 'object' &&
      data.ns === BRIDGE_NS &&
      data.v === BRIDGE_VERSION &&
      typeof data.type === 'string',
  );
}

/**
 * 归一化各 OJ 平台的判题状态文本，供 UI 徽章与 view-history.recordJudge 消费。
 * 返回 'ac' | 'fail' | 'pending'。
 */
export function normalizeOriginVerdict(rawStatus) {
  const s = String(rawStatus || '').trim();
  if (!s) return 'pending';
  const upper = s.toUpperCase();

  // 进行中 / 排队 / 编译中 / 运行中
  if (
    /^(?:WJ|WR)(?:\b|$)|^(?:PENDING|QUEUED|IN QUEUE|TESTING|RUNNING|JUDGING|COMPILING|WAITING|SUBMITTED)\b/.test(upper) ||
    /等待|排队|评测中|判题中|编译中|运行中|正在/.test(s)
  ) {
    return 'pending';
  }

  // 通过
  if (
    upper === 'AC' ||
    upper === 'OK' ||
    upper === 'ACCEPTED' ||
    /^AC\b/.test(upper) ||
    /\bACCEPTED\b/.test(upper) ||
    /答案正确|通过|完全正确/.test(s)
  ) {
    return 'ac';
  }

  // 其余终态（WA / TLE / MLE / RE / CE / PE / OLE / UKE / 部分通过等）
  return 'fail';
}

/**
 * 在原站语言选项列表 [{ id, label }] 中挑选最合适的语言。
 * 优先级：用户保存的平台语言 ID > 平台推荐关键词（hints）> 按语言关键词模糊匹配 > 第一项。
 */
export function pickPreferredLangOption(options, siteLang = 'cpp', savedLangId = null, hints = {}) {
  const list = Array.isArray(options) ? options.filter((o) => o && o.id != null && o.label) : [];
  if (!list.length) return null;

  if (savedLangId != null && String(savedLangId).trim() !== '') {
    const exact = list.find((o) => String(o.id) === String(savedLangId));
    if (exact) return exact;
  }

  const normalizedLang = siteLang === 'python' ? 'python' : 'cpp';
  const preferred = Array.isArray(hints?.[normalizedLang]) ? hints[normalizedLang] : [];
  for (const needle of preferred) {
    const lower = String(needle).toLowerCase();
    const hit = list.find((o) => String(o.label).toLowerCase().includes(lower));
    if (hit) return hit;
  }

  const fallbackRegex = normalizedLang === 'python' ? /python|pypy/i : /c\+\+|g\+\+|clang\+\+/i;
  const fallback = list.find((o) => fallbackRegex.test(String(o.label)));
  return fallback || list[0];
}
