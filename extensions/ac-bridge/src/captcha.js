/**
 * 人机验证识别与状态判定（纯模块，Node 可直接单测）。
 *
 * 背景：Codeforces / CF Gym 会在提交或高频访问时弹出 Cloudflare 挑战页
 * （标题「Just a moment...」+ Turnstile 组件），牛客/洛谷偶发 reCAPTCHA、hCaptcha、极验。
 * 需求是「验证码必须外显，并且能看到它是否已通过」，所以这里只做「识别 + 状态判定」，
 * 具体展示由站点题目页的原站面板完成；**任何情况下都不尝试绕过验证码**。
 *
 * 输入快照由原站内容脚本采集（见 content-origin.js 的 collectCaptchaSnapshot）：
 *   { url, title, bodyText, widgets: string[], hasContent: boolean, hasToken: boolean }
 * 输出：{ present, passed, provider, kind }
 *   present  当前页面是否存在人机验证（挑战页或未完成的验证组件）
 *   passed   验证是否已通过（挑战页永远为 false，直到页面被放行）
 *   provider 'cloudflare' | 'turnstile' | 'recaptcha' | 'hcaptcha' | 'geetest' | null
 *   kind     'challenge'（整页挑战）| 'widget'（页面内验证组件）| 'none'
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

/** 根据页面信息判断验证码服务商；识别不到返回 null。 */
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
  // Cloudflare 挑战页可能既不暴露 widget src（跨域 iframe），标题也已被本地化
  if (/cloudflare|注意|稍候|几分钟后重试/i.test(pageText) && INTERSTITIAL_RE.test(pageText)) {
    return 'cloudflare';
  }
  return null;
}

/** 是否是一整页的「请稍候 / 正在验证」拦截页。 */
export function isChallengeInterstitial(input = {}) {
  return INTERSTITIAL_RE.test(`${input.title || ''}\n${input.bodyText || ''}`);
}

/** 汇总为面板可直接消费的状态（供 background 转发 FRAME_STATE 使用）。 */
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
