/**
 * 注入各 OJ 原站的内容脚本（all_frames: true）。
 *
 * 严格守卫：
 * 1) 顶层正常访问原站时（window.top === window）立即退出，不做任何 DOM 修改；
 * 2) 在 iframe 内时向 background 确认所属标签页是 ac.yslsy.top（或本地开发站点），
 *    未获授权时同样立即退出。
 */
(() => {
  if (window.top === window) return;
  if (window.__AC_BRIDGE_ORIGIN_INSTALLED__) return;
  window.__AC_BRIDGE_ORIGIN_INSTALLED__ = true;

  let currentPlatform = null;
  let compactStyleEl = null;

  const COMPACT_CSS_BY_PLATFORM = {
    atcoder: '#navbar-collapse, .navbar-fixed-top, footer.footer { display: none !important; } body { padding-top: 8px !important; }',
    codeforces: '#header, .menu-box, #footer { display: none !important; }',
    'cf-gyms': '#header, .menu-box, #footer { display: none !important; }',
    nowcoder: '.nowcoder-header, .ft-wrap, .nc-footer { display: none !important; }',
    luogu: 'nav.lfe-body, footer { display: none !important; }',
  };

  function applyCompact(enabled) {
    if (!enabled) {
      compactStyleEl?.remove();
      compactStyleEl = null;
      return;
    }
    const css = COMPACT_CSS_BY_PLATFORM[currentPlatform];
    if (!css) return;
    if (!compactStyleEl) {
      compactStyleEl = document.createElement('style');
      compactStyleEl.id = 'ac-bridge-compact-style';
      (document.head || document.documentElement).appendChild(compactStyleEl);
    }
    compactStyleEl.textContent = css;
  }

  function detectCaptchaInDoc() {
    return Boolean(
      document.querySelector(
        'iframe[src*="challenges.cloudflare.com"], iframe[src*="turnstile"], iframe[src*="recaptcha"], iframe[src*="hcaptcha"], .cf-turnstile, .cf-challenge[data-sitekey], .cf-challenge, .g-recaptcha, .h-captcha, .geetest_holder, #challenge-form, #cf-challenge-form',
      ),
    );
  }

  /**
   * 采集人机验证快照（不做判定，判定在 background 的 captcha.js 纯模块里完成）。
   * 判定放在扩展后台而不是这里，是为了让「验证码是否通过」的规则可以被单测覆盖。
   */
  function collectCaptchaSnapshot() {
    const widgets = [];
    if (
      document.querySelector(
        'iframe[src*="challenges.cloudflare.com"], .cf-turnstile, #cf-turnstile, .cf-challenge[data-sitekey], .cf-challenge',
      )
    ) {
      widgets.push('cf-turnstile');
    }
    if (document.querySelector('iframe[src*="recaptcha"], .g-recaptcha')) widgets.push('g-recaptcha');
    if (document.querySelector('iframe[src*="hcaptcha"], .h-captcha')) widgets.push('h-captcha');
    if (document.querySelector('.geetest_holder, .geetest_panel, [class*="geetest_panel"]')) widgets.push('geetest');

    const tokens = Array.from(
      document.querySelectorAll(
        'input[name="cf-turnstile-response"], textarea[name="g-recaptcha-response"], textarea[name="h-captcha-response"], input[name="geetest_challenge"]',
      ),
    );
    const hasToken = tokens.some((el) => String(el?.value ?? el?.textContent ?? '').trim().length > 0);

    return {
      url: location.href,
      title: document.title || '',
      bodyText: (document.body?.innerText || document.body?.textContent || '').slice(0, 3000),
      widgets,
      hasContent: Boolean(
        document.querySelector(
          '#pageContent, .problem-statement, .problemindexholder, .ttypography, form[action*="/submit"], .ace_editor, .CodeMirror, .cm-editor, textarea[name="source"], textarea[name="sourceCode"], .nc-post-content, .lfe-form',
        ),
      ),
      hasToken,
    };
  }

  function reportFrameState() {
    try {
      chrome.runtime.sendMessage({
        channel: 'ac-bridge-origin',
        type: 'ORIGIN_FRAME_STATE',
        payload: {
          platform: currentPlatform,
          url: location.href,
          hasCaptcha: detectCaptchaInDoc(),
          snapshot: collectCaptchaSnapshot(),
          ready: true,
        },
      });
    } catch {}
  }

  // 人机验证可能在页面停留期间出现/通过（CF 会整页跳转，组件验证则是原地变化），
  // 因此按固定间隔重新上报；扩展后台会做去重，只在状态变化时推给站点。
  function watchCaptchaState() {
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      reportFrameState();
    }, 2500);
    window.addEventListener('hashchange', reportFrameState);
    window.addEventListener('popstate', reportFrameState);
    window.addEventListener('pagehide', () => {
      window.clearInterval(timer);
      window.removeEventListener('hashchange', reportFrameState);
      window.removeEventListener('popstate', reportFrameState);
      chrome.runtime.sendMessage({ channel: 'ac-bridge-origin', type: 'ORIGIN_FRAME_GONE' }).catch(() => {});
    }, { once: true });
  }

  // 如果用户在内嵌 iframe 里手动提交并跳转到了评测记录页，自动捕获最新判题结果同步给站点
  function watchInlineVerdict() {
    let lastReported = '';
    const inspect = () => {
      let status = null;
      let submissionId = null;

      if (currentPlatform === 'atcoder' && /\/submissions\/me/.test(location.pathname)) {
        const row = document.querySelector('table tbody tr');
        const badge = row?.querySelector('span.label');
        const link = row?.querySelector('a[href*="/submissions/"]');
        if (badge) status = badge.textContent.trim();
        if (link) submissionId = /\/submissions\/(\d+)/.exec(link.getAttribute('href') || '')?.[1] || null;
      } else if (
        (currentPlatform === 'codeforces' || currentPlatform === 'cf-gyms') &&
        /\/(my|status)/.test(location.pathname)
      ) {
        const row = document.querySelector('tr[data-submission-id]');
        if (row) {
          submissionId = row.getAttribute('data-submission-id');
          status = row.querySelector('.submissionVerdictWrapper')?.textContent?.trim() || null;
        }
      } else if (currentPlatform === 'luogu' && /\/record\/\d+/.test(location.pathname)) {
        submissionId = /\/record\/(\d+)/.exec(location.pathname)?.[1] || null;
        status = document.querySelector('.status-name, .record-status')?.textContent?.trim() || null;
      }

      if (!status) return;
      const pending = /^(WJ|WR|Waiting|Judging|Running|In queue|Testing|Pending)$/i.test(status) || /评测中|等待|排队/.test(status);
      const sig = `${submissionId || ''}:${status}`;
      if (sig === lastReported) return;
      lastReported = sig;

      try {
        chrome.runtime.sendMessage({
          channel: 'ac-bridge-origin',
          type: 'ORIGIN_VERDICT',
          payload: {
            platform: currentPlatform,
            submissionId,
            status,
            final: !pending,
            url: location.href,
          },
        });
      } catch {}
    };

    inspect();
    const timer = window.setInterval(inspect, 2500);
    window.addEventListener('pagehide', () => window.clearInterval(timer), { once: true });
  }

  try {
    chrome.runtime.sendMessage(
      { channel: 'ac-bridge-origin', type: 'ORIGIN_FRAME_HELLO', url: location.href },
      (res) => {
        if (chrome.runtime.lastError || !res?.allowed) return;
        currentPlatform = res.platform || null;
        applyCompact(Boolean(res.compactOrigin));
        reportFrameState();
        watchCaptchaState();
        watchInlineVerdict();
        window.addEventListener('pageshow', (event) => {
          if (!event.persisted) return;
          reportFrameState();
          watchCaptchaState();
          watchInlineVerdict();
        });
      },
    );
  } catch {
    return;
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.channel !== 'ac-bridge-origin') return;
    if (msg.type === 'SET_COMPACT') {
      applyCompact(Boolean(msg.compactOrigin));
    }
  });
})();
