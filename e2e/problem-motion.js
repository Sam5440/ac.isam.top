import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { CP_SETTINGS_KEY } from '../lib/compiler/cp-settings.js';
import { VERSION_SEEN_KEY } from '../lib/version-update.mjs';

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:3000');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname) && /^https?:$/.test(base.protocol));
const parent = '/contests/atcoder/arc233';
const path = (letter) => `/problems/atcoder/arc233_${letter}`;
const browser = await chromium.launch();
const errors = [];

async function createPage(width, theme, reducedMotion = 'no-preference') {
  const page = await browser.newPage({
    baseURL: base.origin, viewport: { width, height: 800 }, reducedMotion, serviceWorkers: 'block',
  });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', (route) => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
  await page.addInitScript(({ versionKey, cpKey, theme }) => {
    localStorage.setItem(versionKey, '99.99.99');
    localStorage.setItem(cpKey, JSON.stringify({ problemIdeOpen: false }));
    localStorage.setItem('stmt-settings-v1', JSON.stringify({ theme }));
    window.motions = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const animation = animate.apply(this, args);
      if (animation.id.startsWith('problem-')) {
        const [start] = animation.effect.getKeyframes();
        window.motions.push({
          id: animation.id, card: this.matches('[data-problem-card]'), main: this.matches('main'),
          transform: start.transform, opacity: start.opacity, duration: animation.effect.getTiming().duration,
          overflow: document.documentElement.scrollWidth - innerWidth,
          running: document.getAnimations().filter((item) => item.id.startsWith('problem-')).length,
        });
      }
      return animation;
    };
  }, { versionKey: VERSION_SEEN_KEY, cpKey: CP_SETTINGS_KEY, theme });
  return page;
}

async function active(page, letter) {
  await page.waitForURL(path(letter));
  await page.locator(`nav[aria-label="本比赛题目"] [aria-current="page"][href="${path(letter)}"]`).waitFor();
}

async function checkNavigation() {
  const page = await createPage(1440, 'dark');
  const actions = page.locator('[data-problem-card]');
  const rail = page.locator('[data-problem-rail]');
  const choose = (letter) => page.locator(`nav[aria-label="本比赛题目"] a[href="${path(letter)}"]`).click();
  const gate = Promise.withResolvers();
  await page.route(`**${path('d')}?*`, async (route) => {
    await gate.promise;
    await route.continue();
  });
  try {
    await page.goto(path('a'));
    await page.locator('#compiler-panel').waitFor({ state: 'attached' });
    await choose('a');
    assert.deepEqual(await page.evaluate(() => window.motions), []);
    await actions.locator('a[title^="下一题"]').click();
    await active(page, 'b');
    await page.getByLabel('切换题目').selectOption('2');
    await active(page, 'c');
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await rail.locator(`a[href="${path('b')}"]`).click();
    await active(page, 'b');
    assert.ok(await actions.evaluate((element) => element.getBoundingClientRect().top >= 0), '切题后可从头读题');
    await rail.getByRole('button', { name: '关闭题号切换条' }).click();
    await choose('d');
    await page.locator('.nav-progress[data-visible="1"]').waitFor({ state: 'attached', timeout: 3000 });
    assert.ok(await actions.isVisible(), '等待时保留旧题');
    await choose('a');
    await active(page, 'a');
    gate.resolve();
    await page.locator('.nav-progress[data-visible="0"]').waitFor({ state: 'attached' });
    assert.equal(await rail.count(), 0);
    await page.goBack();
    await active(page, 'b');
    await page.goForward();
    await active(page, 'a');
    await page.locator(`main a[href="${parent}"]`).first().click();
    await page.waitForURL(parent);
    await page.locator(`main a[href="${path('c')}"]`).first().click();
    await active(page, 'c');
    await page.goBack();
    await page.waitForURL(parent);
    const motions = await page.evaluate(() => window.motions);
    assert.deepEqual(motions.map(({ id }) => id), [
      'problem-next', 'problem-next', 'problem-previous', 'problem-previous', 'problem-next',
      'problem-previous', 'problem-return', 'problem-enter', 'problem-return',
    ]);
    for (const motion of motions) {
      assert.equal(motion.running, 1, '打断后只保留新动画');
      assert.ok(motion.opacity > 0.5 && motion.duration <= 200);
      assert.equal(motion.main, motion.id === 'problem-return');
      assert.equal(motion.card, !motion.main);
      if (motion.main) assert.equal(motion.transform, undefined);
      if (motion.id === 'problem-next') assert.match(motion.transform, /^translateX\(\d/);
      if (motion.id === 'problem-previous') assert.match(motion.transform, /^translateX\(-/);
    }
    console.log('箭头、下拉、竖条、慢请求被替代、浏览器前进后退与上级动效通过');
  } finally {
    gate.resolve();
    await page.close();
  }
}

async function checkRail() {
  const page = await createPage(1440, 'light');
  await page.goto('/problems/codeforces/1970G3');
  const rail = page.locator('[data-problem-rail]');
  await page.locator('#compiler-panel').waitFor({ state: 'attached' });
  const top = await rail.evaluate((element) => element.scrollTop);
  assert.ok(top > 0);
  await rail.getByRole('link', { name: 'G2', exact: true }).click();
  await page.waitForURL('/problems/codeforces/1970G2');
  assert.equal(await rail.evaluate((element) => element.scrollTop), top);
  await page.close();
  console.log('长题单自动显示选中题号，相邻切换保持竖条位置');
}

try {
  await checkNavigation();
  await checkRail();
  for (const [theme, motion] of [['light', 'no-preference'], ['dark', 'reduce'], ['eink', 'no-preference']]) {
    const page = await createPage(390, theme, motion);
    await page.goto(path('a'));
    await page.locator('#compiler-panel').waitFor({ state: 'attached' });
    await page.getByLabel('切换题目').selectOption('1');
    await active(page, 'b');
    await page.locator(`main a[href="${parent}"]`).first().click();
    await page.waitForURL(parent);
    const motions = await page.evaluate(() => window.motions);
    assert.deepEqual(motions.map(({ id }) => id), theme === 'light' ? ['problem-next', 'problem-return'] : []);
    assert.ok(motions.every(({ overflow }) => overflow <= 1), '手机切题不能引起横向滚动');
    await page.close();
  }
  assert.deepEqual(errors, []);
  console.log('手机切题及返回、减少动态效果与墨水屏通过');
} finally {
  await browser.close();
}
