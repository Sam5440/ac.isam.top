import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_ORIGIN_EMBED,
  describeCaptchaState,
  normalizeCaptchaState,
  normalizeOriginEmbed,
} from '../lib/origin-bridge.mjs';
import {
  classifyCaptchaState,
  detectCaptchaProvider,
  isChallengeInterstitial,
} from '../extensions/ac-bridge/src/captcha.js';

/* ---------------- 1. 默认隐藏原题网页 ---------------- */

test('默认设置：原题网页按需加载（autoLoad = false）', () => {
  assert.equal(DEFAULT_ORIGIN_EMBED.autoLoad, false);
  assert.equal(normalizeOriginEmbed(null).autoLoad, false);
  assert.equal(normalizeOriginEmbed({}).autoLoad, false);
  // 用户显式开启时仍然尊重
  assert.equal(normalizeOriginEmbed({ autoLoad: true }).autoLoad, true);
});

/* ---------------- 2. Cloudflare 挑战页识别 ---------------- */

test('classifyCaptchaState: Cloudflare 挑战页 = 待完成', () => {
  const state = classifyCaptchaState({
    url: 'https://codeforces.com/contest/1000/submit',
    title: 'Just a moment...',
    bodyText: 'codeforces.com\nVerifying you are human. This may take a few seconds.',
    widgets: ['cf-turnstile'],
    hasContent: false,
    hasToken: false,
  });
  assert.deepEqual(state, { present: true, passed: false, provider: 'cloudflare', kind: 'challenge' });
});

test('classifyCaptchaState: 挑战页放行后的真实页面 = 无验证（由面板延续为已通过）', () => {
  const state = classifyCaptchaState({
    url: 'https://codeforces.com/contest/1000/submit',
    title: 'Submit - Codeforces',
    bodyText: 'Problem 1000A ... Submit code',
    widgets: [],
    hasContent: true,
    hasToken: false,
  });
  assert.deepEqual(state, { present: false, passed: true, provider: null, kind: 'none' });
});

test('classifyCaptchaState: 页面内 Turnstile 组件未拿到 token = 待完成', () => {
  const pending = classifyCaptchaState({
    title: 'Sign in - Codeforces',
    bodyText: 'Login',
    widgets: ['cf-turnstile'],
    hasContent: true,
    hasToken: false,
  });
  assert.equal(pending.present, true);
  assert.equal(pending.passed, false);
  assert.equal(pending.kind, 'widget');

  const done = classifyCaptchaState({
    title: 'Sign in - Codeforces',
    bodyText: 'Login',
    widgets: ['cf-turnstile'],
    hasContent: true,
    hasToken: true,
  });
  assert.equal(done.present, true);
  assert.equal(done.passed, true);
});

test('detectCaptchaProvider: reCAPTCHA / hCaptcha / 极验 与普通页面', () => {
  assert.equal(detectCaptchaProvider({ widgets: ['g-recaptcha'] }), 'recaptcha');
  assert.equal(detectCaptchaProvider({ widgets: ['h-captcha'] }), 'hcaptcha');
  assert.equal(detectCaptchaProvider({ widgets: ['geetest'] }), 'geetest');
  assert.equal(detectCaptchaProvider({ title: 'Problem', bodyText: 'plain statement' }), null);
  assert.equal(isChallengeInterstitial({ title: 'Problem', bodyText: 'plain' }), false);
});

/* ---------------- 3. 面板侧的归一化与文案 ---------------- */

test('normalizeCaptchaState / describeCaptchaState: 三种展示状态', () => {
  assert.deepEqual(normalizeCaptchaState(null), { present: false, passed: true, provider: null, kind: 'none' });
  assert.deepEqual(normalizeCaptchaState('bad'), { present: false, passed: true, provider: null, kind: 'none' });

  const pending = describeCaptchaState({ present: true, passed: false, provider: 'cloudflare' });
  assert.equal(pending.tone, 'warn');
  assert.match(pending.label, /Cloudflare/);
  assert.match(pending.label, /待完成/);
  assert.match(pending.hint, /不会自动绕过|手动完成/);

  const passed = describeCaptchaState({ present: true, passed: true, provider: 'cloudflare' });
  assert.equal(passed.tone, 'ok');
  assert.match(passed.label, /已通过/);

  const none = describeCaptchaState(null);
  assert.equal(none.tone, 'none');

  // 未知 provider 进行降级，不抛错
  const unknown = normalizeCaptchaState({ present: true, passed: false, provider: 'unknown-x' });
  assert.equal(unknown.provider, null);
  assert.equal(unknown.passed, false);
});
