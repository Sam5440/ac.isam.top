import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { CP_SETTINGS_KEY } from '../lib/compiler/cp-settings.js';
import { simProblemHref } from '../lib/sim-contest.mjs';
import { VERSION_SEEN_KEY } from '../lib/version-update.mjs';

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:3000');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname) && /^https?:$/.test(base.protocol), '仅允许本地服务');
const problem = { platform: 'atcoder', id: 'arc233_a' };
const simulated = simProblemHref({ id: 'motion-check', name: '分屏回归', problems: [problem] }, 0);
const browser = await chromium.launch({ headless: true });

try {
  const page = await browser.newPage({
    baseURL: base.origin,
    serviceWorkers: 'block',
    viewport: { width: 1024, height: 844 },
    reducedMotion: 'reduce',
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', (route) => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
  await page.addInitScript(({ compilerKey, versionKey }) => {
    localStorage.setItem(versionKey, '99.99.99');
    localStorage.setItem(compilerKey, JSON.stringify({
      problemIdeOpen: true, problemIdeWidth: 1000, panelOpen: true, panelWidth: 1000,
      mobileLayout: 'split', mobileSplitH: 900,
    }));
  }, { compilerKey: CP_SETTINGS_KEY, versionKey: VERSION_SEEN_KEY });

  const edge = page.locator('.compiler-edge-tab');
  const track = page.locator('#compiler-dock-root');
  const panel = page.locator('#compiler-panel');
  const waitForWidth = (width) => page.waitForFunction((target) => {
    const matches = (selector) => document.querySelector(selector)?.getBoundingClientRect().width === target;
    return matches('#compiler-dock-root') && matches('#compiler-panel');
  }, width);
  const padding = () => page.locator('.site-shell').evaluate((shell) => parseFloat(getComputedStyle(shell).paddingBottom));
  const assertOpen = async (closeLabel) => {
    await page.locator('body.compiler-open #compiler-panel:not([inert])').waitFor();
    assert.equal(await track.evaluate((element) => getComputedStyle(element).transitionDuration), '0s');
    assert.equal(await edge.evaluate((button) => {
      button.focus();
      return document.activeElement === button;
    }), false, '已隐藏的展开入口不能获焦');
    const close = panel.getByRole('button', { name: closeLabel, exact: true });
    const bounds = await close.boundingBox();
    assert.ok(bounds && bounds.x + bounds.width <= page.viewportSize().width && bounds.y >= 0, '关闭按钮应在视口内');
    return close;
  };

  await page.goto(`/problems/${problem.platform}/${problem.id}`);
  await waitForWidth(704);
  await assertOpen('关闭 IDE');
  await page.setViewportSize({ width: 1440, height: 900 });
  await waitForWidth(1000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('body.compiler-cover-mode').waitFor();
  await waitForWidth(390);
  const closeIde = await assertOpen('关闭 IDE');
  await closeIde.click();
  await page.locator('.compiler-edge-tab:focus').waitFor();
  await page.keyboard.press('Enter');
  await assertOpen('关闭 IDE');
  assert.ok(await closeIde.evaluate((button) => button.matches(':focus')));

  await page.setViewportSize({ width: 1024, height: 844 });
  await page.goto(simulated);
  await waitForWidth(744);
  await assertOpen('收起编译器');
  await panel.locator('.compiler-resize-w').press('ArrowRight');
  await waitForWidth(728);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('body.compiler-split-mode').waitFor();
  await waitForWidth(390);
  const closeCompiler = await assertOpen('收起编译器');
  assert.equal(await padding(), 624, '分屏留白与钳制后的面板高度一致');
  await page.setViewportSize({ width: 844, height: 390 });
  await assertOpen('收起编译器');
  assert.equal(await padding(), (await track.boundingBox()).height, '横屏后分屏随视口缩小');
  await closeCompiler.click();
  await page.locator('body:not(.compiler-open) #compiler-panel[inert]').waitFor({ state: 'attached' });
  assert.equal(await padding(), 0, '收起分屏后移除底部留白');
  assert.ok(await edge.evaluate((button) => button.matches(':focus')));
  await edge.click();
  await assertOpen('收起编译器');

  const animations = await page.evaluate(() => ['skeleton-shimmer', 'toast-progress', 'chat-panel-anim'].map((name) => {
    const sample = document.createElement('span');
    sample.className = name;
    if (name === 'toast-progress') sample.style.animationDuration = '3500ms';
    document.body.append(sample);
    const animation = getComputedStyle(sample).animationName;
    sample.remove();
    return animation;
  }));
  assert.deepEqual(animations, ['none', 'none', 'none']);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  assert.notEqual(await track.evaluate((element) => getComputedStyle(element).transitionDuration), '0s');
  assert.deepEqual(errors, []);
  console.log('题面 IDE 和模拟赛编译器的分栏恢复、手机旋转、开合焦点和减弱动效通过');
} finally {
  await browser.close();
}
