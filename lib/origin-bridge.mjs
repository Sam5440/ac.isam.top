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
 *     FRAME_STATE   { platform, problemId, url, loggedIn?, hasCaptcha?, captcha?, ready }
 *                   captcha = { present, passed, provider, kind }
 *                   —— 人机验证（尤其 Codeforces 的 Cloudflare Turnstile）必须外显：
 *                   页面据此展示「待完成 / 已通过」并自动展开原站网页让用户手动完成。
 */

export const BRIDGE_NS = 'ac-bridge';
export const BRIDGE_VERSION = 1;

export const BRIDGE_TYPES = Object.freeze({
  HELLO: 'HELLO',
  READY: 'READY',
  FETCH: 'FETCH',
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
export const LATEST_EXTENSION_VERSION = '2.0.1';

/** 扩展版本更新记录（按版本降序，供网页比对已装版本与最新版本差异时展示）。 */
export const EXTENSION_RELEASE_NOTES = Object.freeze([
  {
    version: '2.0.1',
    summary: '原站请求超时或响应超过 4 MiB 时停止读取并报告错误。扩展设置已保存但同步失败时显示具体提示。',
  },
  {
    version: '2.0.0',
    summary: '架构升级为「薄原语插件 + 网页端五平台适配器」，符合 Edge Add-ons 商店规则，后续适配变更无需频繁更新插件',
  },
  {
    version: '1.2.0',
    summary: '修复 AtCoder 提交页误判人机验证，支持验证通过后一键提交，并识别 AtCoder .cf-challenge 组件状态',
  },
  {
    version: '1.1.0',
    summary: '原题网页默认按需加载，外显 Cloudflare 等人机验证「待完成 / 已通过」状态，修复 CF Gym 帧识别',
  },
  {
    version: '1.0.0',
    summary: '首发支持全部公开平台原站完整网页内嵌、自动填码、一键提交与 Cookie SameSite 兼容同步',
  },
]);

function parseSemverParts(v) {
  const m = /^\s*v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(String(v || ''));
  if (!m) return null;
  return [Number(m[1] || 0), Number(m[2] || 0), Number(m[3] || 0)];
}

/** 比较两个语义化版本号：a < b 返回 -1，a === b 返回 0，a > b 返回 1；无法解析返回 null。 */
export function compareSemver(a, b) {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

/**
 * 比较当前已安装扩展版本与站点最新版本的差异，返回状态、徽章文案与待升级变更列表。
 * status: 'outdated' | 'current' | 'ahead' | 'unknown'
 */
export function describeExtensionVersionDiff(installedVersion, latestVersion = LATEST_EXTENSION_VERSION) {
  const installed = String(installedVersion || '').trim().replace(/^v/i, '');
  const latest = String(latestVersion || LATEST_EXTENSION_VERSION).trim().replace(/^v/i, '');
  const cmp = compareSemver(installed, latest);

  if (cmp === null) {
    return {
      installed: installed || null,
      latest,
      cmp: null,
      status: 'unknown',
      hasUpdate: false,
      label: installed ? `v${installed}` : '版本未知',
      detail: `无法识别当前扩展版本，站点最新扩展版本为 v${latest}。`,
      changes: [],
    };
  }

  if (cmp < 0) {
    const changes = EXTENSION_RELEASE_NOTES.filter((item) => {
      const gtInstalled = compareSemver(item.version, installed);
      const lteLatest = compareSemver(item.version, latest);
      return gtInstalled !== null && gtInstalled > 0 && lteLatest !== null && lteLatest <= 0;
    });
    return {
      installed,
      latest,
      cmp,
      status: 'outdated',
      hasUpdate: true,
      label: `v${installed} → 最新 v${latest}`,
      detail: `当前已安装 v${installed}，站点最新扩展为 v${latest}（落后 ${changes.length || 1} 个版本），建议下载更新或在扩展页点击「重新加载」。`,
      changes,
    };
  }

  if (cmp === 0) {
    return {
      installed,
      latest,
      cmp,
      status: 'current',
      hasUpdate: false,
      label: `v${installed} · 最新`,
      detail: `当前扩展 v${installed} 已是最新版本。`,
      changes: [],
    };
  }

  return {
    installed,
    latest,
    cmp,
    status: 'ahead',
    hasUpdate: false,
    label: `v${installed}（高于站点 v${latest}）`,
    detail: `当前扩展 v${installed} 高于站点声明的 v${latest}（可能为本地开发版）。`,
    changes: [],
  };
}

export const DEFAULT_ORIGIN_EMBED = Object.freeze({
  enabled: true,
  // 默认隐藏原站完整网页：只有点击「一键提交」等按钮时才真正加载，
  // 避免每道题都拉取并渲染整个原站页面（带宽与首屏成本）。
  autoLoad: false,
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

/* ---------------- 人机验证（Cloudflare / reCAPTCHA …）状态外显 ---------------- */

export const CAPTCHA_PROVIDER_LABELS = Object.freeze({
  cloudflare: 'Cloudflare 人机验证',
  turnstile: 'Cloudflare Turnstile',
  recaptcha: 'Google reCAPTCHA',
  hcaptcha: 'hCaptcha',
  geetest: '极验验证码',
});

const CAPTCHA_PROVIDERS = new Set(Object.keys(CAPTCHA_PROVIDER_LABELS));

/** 把扩展上报的 captcha 状态归一化；没有验证时 present=false / passed=true。 */
export function normalizeCaptchaState(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { present: false, passed: true, provider: null, kind: 'none' };
  }
  const present = Boolean(raw.present);
  const provider = CAPTCHA_PROVIDERS.has(raw.provider) ? raw.provider : null;
  return {
    present,
    passed: present ? Boolean(raw.passed) : true,
    provider,
    kind: typeof raw.kind === 'string' && raw.kind ? raw.kind : present ? 'widget' : 'none',
  };
}

/**
 * 生成验证状态的可视化描述（徽章文案 / 提示语），供题目页与设置页共用。
 * tone: 'ok'（已通过）| 'warn'（待完成）| 'none'（无需验证）
 */
export function describeCaptchaState(state) {
  const norm = normalizeCaptchaState(state);
  const name = CAPTCHA_PROVIDER_LABELS[norm.provider] || '人机验证';
  if (!norm.present) {
    return { tone: 'none', name: null, label: '无需验证', hint: '当前页面没有检测到人机验证。' };
  }
  if (norm.passed) {
    return {
      tone: 'ok',
      name,
      label: `${name}：已通过`,
      hint: `${name}已通过，可以继续填写或提交代码。`,
    };
  }
  return {
    tone: 'warn',
    name,
    label: `${name}：待完成`,
    hint: `检测到${name}，请在内嵌的原站网页中手动完成验证（不会自动绕过），通过后状态会自动变为「已通过」。`,
  };
}
