/**
 * 人机验证识别与状态判定（网页端纯模块，随站点部署即可演进规则，无需更新扩展）。
 *
 * 输入快照由薄原语扩展的 content-origin.js 采集：
 *   { url, title, bodyText, widgets: string[], hasContent: boolean, hasToken: boolean }
 * 输出：{ present, passed, provider, kind }
 *   **任何情况下都不尝试绕过验证码**，仅做状态识别与外显。
 */

const INTERSTITIAL_RE =
  /just a moment|attention required|checking your browser|verifying you are human|verify you are human|enable javascript and cookies to continue|正在进行安全验证|安全验证，请稍候|请完成.{0,6}验证|人机验证/i;

const PROVIDER_RULES = [
  { provider: 'cloudflare', re: /cf-turnstile|challenges\.cloudflare\.com|cf-challenge|challenge-platform|turnstile/i },
  { provider: 'recaptcha', re: /g-recaptcha|google\.com\/recaptcha|recaptcha/i },
  { provider: 'hcaptcha', re: /h-captcha|hcaptcha/i },
  { provider: 'geetest', re: /geetest|极验/i },
];

export const CAPTCHA_PROVIDERS = Object.freeze(PROVIDER_RULES.map((r) => r.provider));

/** 根据页面快照判断验证码服务商；识别不到返回 null。 */
export function detectCaptchaProvider(input = {}) {
  const widgets = Array.isArray(input.widgets) ? input.widgets : [];
  const widgetText = widgets.join(' ');
  if (widgetText) {
    for (const rule of PROVIDER_RULES) {
      if (rule.re.test(widgetText)) return rule.provider;
    }
  }
  const pageText = `${input.title || ''}\n${input.bodyText || ''}`;
  for (const rule of PROVIDER_RULES) {
    if (rule.re.test(pageText)) return rule.provider;
  }
  if (/cloudflare|注意|稍候|几分钟后重试/i.test(pageText) && INTERSTITIAL_RE.test(pageText)) {
    return 'cloudflare';
  }
  return null;
}

/** 是否是一整页的「请稍候 / 正在验证」拦截页。 */
export function isChallengeInterstitial(input = {}) {
  return INTERSTITIAL_RE.test(`${input.title || ''}\n${input.bodyText || ''}`);
}

/** 汇总为面板可直接消费的状态（由网页端实时判定，规则变更无需更新扩展）。 */
export function classifyCaptchaState(snapshot = {}) {
  const title = String(snapshot.title || '');
  const bodyText = String(snapshot.bodyText || '').slice(0, 4000);
  const widgets = Array.isArray(snapshot.widgets) ? snapshot.widgets.slice(0, 12).map(String) : [];
  const hasToken = Boolean(snapshot.hasToken);

  const provider = detectCaptchaProvider({ title, bodyText, widgets });

  if (isChallengeInterstitial({ title, bodyText })) {
    return { present: true, passed: false, provider: provider || 'cloudflare', kind: 'challenge' };
  }
  if (provider) {
    return { present: true, passed: hasToken, provider, kind: 'widget' };
  }
  return { present: false, passed: true, provider: null, kind: 'none' };
}
