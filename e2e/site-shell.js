import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { CP_SETTINGS_KEY } from '../lib/compiler/cp-settings.js';
import { VERSION_SEEN_KEY } from '../lib/version-update.mjs';

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:3000');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname) && /^https?:$/.test(base.protocol));
const browser = await chromium.launch();

try {
  for (const binding of ['manual', 'auto']) {
    const page = await browser.newPage({
      baseURL: base.origin, serviceWorkers: 'block', viewport: { width: 1440, height: 900 },
      reducedMotion: binding === 'manual' ? 'reduce' : 'no-preference',
    });
    const errors = [];
    const flights = [];
    page.on('pageerror', (error) => errors.push(`${page.url()} ${error.message}`));
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== base.origin) return route.abort();
      if (url.searchParams.has('_rsc')) flights.push(url.pathname);
      return route.continue();
    });
    await page.addInitScript(({ binding, settingsKey, versionKey }) => {
      localStorage.setItem(versionKey, '99.99.99');
      localStorage.setItem('stmt-settings-v1', JSON.stringify({
        theme: 'light', themeCandidates: ['light', 'onedark-dark'], ideThemeBinding: binding,
        customCss: 'html{--check-theme:1}',
      }));
      localStorage.setItem(settingsKey, JSON.stringify({ editorTheme: binding === 'manual' ? 'vs' : 'github-light' }));
      window.themeEvents = [];
      window.editorChanges = 0;
      window.addEventListener('ysc-cp-settings-changed', () => window.editorChanges++);
      const observer = new MutationObserver((records) => {
        for (const mutation of records) {
          if (mutation.target === document.documentElement && mutation.attributeName === 'data-theme') window.themeEvents.push('template');
          if ([...mutation.removedNodes].some((element) => element.id === 'ac-user-css')) window.themeEvents.push('lost-css');
        }
      });
      observer.observe(document, { attributes: true, attributeFilter: ['data-theme'], childList: true, subtree: true });
      window.stopThemeCheck = () => observer.disconnect();
    }, { binding, settingsKey: CP_SETTINGS_KEY, versionKey: VERSION_SEEN_KEY });

    await page.goto('/contests#one', { waitUntil: 'networkidle' });
    const progress = page.locator('.nav-progress');
    await progress.waitFor({ state: 'attached' });
    const editorTheme = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key)).editorTheme, CP_SETTINGS_KEY);
    assert.deepEqual(await page.evaluate(() => {
      window.stopThemeCheck();
      return [window.themeEvents, window.editorChanges, document.documentElement.classList.contains('dark'),
        getComputedStyle(document.documentElement).getPropertyValue('--check-theme')];
    }), [[], 0, false, '1'], '首次加载应保留引导主题与自定义 CSS，避免重复同步编辑器');
    assert.deepEqual(flights, [], '比赛列表不应在无操作时预取首页、设置与比赛详情');
    await page.getByRole('button', { name: /^界面外观/ }).click();
    await page.locator('html.dark[data-theme="onedark-dark"]').waitFor();
    if (binding === 'auto') await page.waitForFunction(() => window.editorChanges > 0);
    assert.equal(await editorTheme(), binding === 'manual' ? 'vs' : 'onedark-dark');
    assert.equal(await page.evaluate(() => Boolean(document.querySelector('#ac-theme-css ~ #ac-user-css'))), true);
    await page.evaluate(() => { location.hash = 'two'; });
    await page.goBack();
    await page.waitForURL(`${base.origin}/contests#one`);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    assert.equal(await progress.getAttribute('data-visible'), '0', '纯锚点后退不应启动进度条');

    const problems = page.getByRole('navigation', { name: '站点导航' }).getByRole('link', { name: '题库', exact: true });
    await problems.focus();
    await problems.click();
    await page.waitForURL(`${base.origin}/problems`);
    await page.locator('.nav-progress[data-visible="0"]').waitFor({ state: 'attached', timeout: 3000 });
    await page.goBack();
    await page.waitForURL(`${base.origin}/contests#one`);
    await page.locator('.nav-progress[data-visible="0"]').waitFor({ state: 'attached', timeout: 3000 });
    assert.equal(await page.evaluate(() => window.editorChanges), binding === 'manual' ? 0 : 1);
    const path = binding === 'manual' ? '/contests' : '/problems';
    const filtered = `${base.origin}${path}?platform=atcoder&q=abc`;
    const unfiltered = `${base.origin}${path}`;
    const assertFilter = async (url, platform, keyword) => {
      await page.waitForURL(url);
      const selected = page.locator('main button[aria-pressed="true"]').first();
      await selected.filter({ hasText: platform }).waitFor({ timeout: 3000 });
      await page.locator('main [aria-busy="false"]').waitFor();
      assert.equal(await page.locator('main input').inputValue(), keyword);
      assert.equal(await selected.textContent(), platform);
    };
    await page.goto(filtered);
    await assertFilter(filtered, 'AtCoder', 'abc');
    await page.locator(`header a[href="${path}"]`).click();
    await assertFilter(unfiltered, '全部', '');
    await page.goBack();
    await assertFilter(filtered, 'AtCoder', 'abc');
    await page.goForward();
    await assertFilter(unfiltered, '全部', '');
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`${binding} 首帧主题、编辑器联动、按需预取、锚点和跨页返回通过`);
  }
} finally {
  await browser.close();
}
