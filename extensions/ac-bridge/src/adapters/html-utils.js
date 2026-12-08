/**
 * 轻量 HTML 解析工具（无 DOM 依赖，同时兼容 MV3 Service Worker 与 Node 单测）。
 */

export function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

export function stripTags(html) {
  return decodeHtmlEntities(String(html || '').replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractAttr(tag, attrName) {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = re.exec(tag);
  if (!m) return null;
  return decodeHtmlEntities(m[1] ?? m[2] ?? m[3] ?? '');
}

export function extractMetaContent(html, name) {
  const re = /<meta\b[^>]*>/gi;
  let m;
  while ((m = re.exec(html))) {
    const tag = m[0];
    const metaName = extractAttr(tag, 'name') || extractAttr(tag, 'property');
    if (metaName && metaName.toLowerCase() === name.toLowerCase()) {
      const content = extractAttr(tag, 'content');
      if (content != null) return content;
    }
  }
  return null;
}

export function extractHiddenInputs(html) {
  const out = {};
  const re = /<input\b[^>]*>/gi;
  let m;
  while ((m = re.exec(html))) {
    const tag = m[0];
    const type = (extractAttr(tag, 'type') || '').toLowerCase();
    const name = extractAttr(tag, 'name');
    if (!name) continue;
    if (type === 'hidden' || name.toLowerCase().includes('csrf') || name === 'ftaa' || name === 'bfaa') {
      const value = extractAttr(tag, 'value');
      if (value != null && !(name in out)) {
        out[name] = value;
      }
    }
  }
  return out;
}

export function extractSelectOptions(html, selectNameOrId) {
  const re = /<select\b([^>]*)>([\s\S]*?)<\/select>/gi;
  let m;
  while ((m = re.exec(html))) {
    const attrs = m[1];
    const body = m[2];
    const name = extractAttr(`<select ${attrs}>`, 'name') || '';
    const id = extractAttr(`<select ${attrs}>`, 'id') || '';
    const matched = !selectNameOrId
      || name === selectNameOrId
      || id === selectNameOrId
      || name.includes(selectNameOrId)
      || id.includes(selectNameOrId);
    if (!matched) continue;

    const options = [];
    const optRe = /<option\b([^>]*)>([\s\S]*?)<\/option>/gi;
    let om;
    while ((om = optRe.exec(body))) {
      const optAttrs = om[1];
      const value = extractAttr(`<option ${optAttrs}>`, 'value');
      const label = stripTags(om[2]);
      if (value != null && value !== '' && label) {
        options.push({ id: value, label });
      }
    }
    if (options.length) return options;
  }
  return [];
}

/** 探测页面是否包含 Cloudflare / Turnstile / reCAPTCHA / 滑块验证（不绕过，直接提示用户手动完成）。 */
export function detectCaptchaOrChallenge(html, status = 200, headers = null) {
  const cfMitigated = headers?.get?.('cf-mitigated') || '';
  if (/challenge/i.test(cfMitigated)) return 'captcha';
  if (status === 403 && /cloudflare|cf-chl|challenges\.cloudflare\.com/i.test(html)) {
    return 'captcha';
  }
  if (
    /challenges\.cloudflare\.com\/turnstile|cf-turnstile|cf-challenge|g-recaptcha|h-captcha|geetest|captcha-box|tcaptcha/i.test(html)
  ) {
    return 'captcha';
  }
  return null;
}

/**
 * 探测响应是否为整页拦截挑战（如 Cloudflare 403 / cf-mitigated / Just a moment 拦截页），
 * 区分「页面脚本引入了 Turnstile SDK」与「请求确实被挑战页拦截」。
 */
export function detectBlockingChallenge(html, status = 200, headers = null) {
  const cfMitigated = headers?.get?.('cf-mitigated') || '';
  if (/challenge/i.test(cfMitigated)) return 'captcha';
  if (status === 403 && /cloudflare|cf-chl|challenges\.cloudflare\.com|turnstile/i.test(html)) {
    return 'captcha';
  }
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || '';
  if (/just a moment|attention required|checking your browser/i.test(title)) {
    return 'captcha';
  }
  if (/id=["'](?:challenge-form|cf-challenge-form)["']|class=["'][^"']*cf-browser-verification/i.test(html)) {
    return 'captcha';
  }
  return null;
}

/**
 * 探测提交表单内部是否实际包含人机验证组件（而不是仅在页头/登录弹窗加载了验证脚本）。
 */
export function detectSubmitFormCaptcha(html, formActionHint = 'submit') {
  const src = String(html || '');
  const formRe = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi;
  const widgetRe =
    /class=["'][^"']*\b(?:cf-turnstile|cf-challenge|g-recaptcha|h-captcha|geetest|captcha-box|tcaptcha)\b|id=["'][^"']*(?:cf-turnstile|cf-challenge|recaptcha|hcaptcha|geetest|captcha-box)|name=["'](?:cf-turnstile-response|g-recaptcha-response|h-captcha-response|geetest_challenge)["']|data-sitekey=["'][^"']+["']/i;

  let m;
  let matchedSubmitForm = false;
  while ((m = formRe.exec(src))) {
    const attrs = m[1] || '';
    const body = m[2] || '';
    const action = extractAttr(`<form ${attrs}>`, 'action') || '';
    const isSubmitForm =
      (formActionHint && action.toLowerCase().includes(String(formActionHint).toLowerCase())) ||
      /name=["'](?:data\.LanguageId|sourceCode|programTypeId)["']/i.test(body);
    if (!isSubmitForm) continue;
    matchedSubmitForm = true;
    if (widgetRe.test(body)) return 'captcha';
  }

  // 如果存在明确的提交表单且表单内不含验证组件，则不误判为需要人机验证
  if (matchedSubmitForm) return null;
  return widgetRe.test(src) ? 'captcha' : null;
}

export function pickLanguageFromList(languages, langId, siteLang = 'cpp', hints = {}) {
  const list = Array.isArray(languages) ? languages : [];
  if (!list.length) return null;
  if (langId != null && String(langId).trim() !== '') {
    const exact = list.find((l) => String(l.id) === String(langId));
    if (exact) return exact;
  }
  const key = siteLang === 'python' ? 'python' : 'cpp';
  const listHints = Array.isArray(hints?.[key]) ? hints[key] : [];
  for (const h of listHints) {
    const lower = String(h).toLowerCase();
    const hit = list.find((l) => String(l.label).toLowerCase().includes(lower));
    if (hit) return hit;
  }
  const re = key === 'python' ? /python|pypy/i : /c\+\+|g\+\+|clang\+\+/i;
  return list.find((l) => re.test(String(l.label))) || list[0];
}
