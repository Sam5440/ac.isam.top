import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { CP_SETTINGS_KEY } from '../lib/compiler/cp-settings.js';
import { VERSION_SEEN_KEY } from '../lib/version-update.mjs';

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:3000');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname));
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ baseURL: base.origin, viewport: { width: 320, height: 812 }, serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', (route) => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
  await page.addInitScript((key) => localStorage.setItem(key, '99.99.99'), VERSION_SEEN_KEY);
  const level = page.getByRole('combobox', { name: 'C++ 优化等级', exact: true });
  const toggle = (name) => page.getByRole('switch', { name, exact: true });
  const prewarm = toggle('空闲预热');
  const predictive = toggle('预测性编译');
  const autoCheck = toggle('自动检查代码');
  async function verify(cppOptimization, cppPrewarm, predictiveCompile, persisted = true) {
    await level.waitFor();
    assert.deepEqual(await level.locator('option').evaluateAll((options) => options.map((option) => option.value)), ['O0', 'O1', 'O2']);
    assert.equal(await level.inputValue(), cppOptimization);
    assert.equal(await prewarm.isChecked(), cppPrewarm);
    assert.equal(await predictive.isChecked(), predictiveCompile);
    if (persisted) {
      const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), CP_SETTINGS_KEY);
      assert.equal(saved.cppOptimization, cppOptimization);
      assert.equal(saved.cppPrewarm, cppPrewarm);
      assert.equal(saved.predictiveCompile, predictiveCompile);
    }
  }
  async function fits() {
    await page.evaluate(() => document.fonts.ready);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));
    for (const control of [level, prewarm, predictive]) {
      const bounds = await control.boundingBox();
      assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= page.viewportSize().width + 1);
    }
  }

  await page.goto('/settings#coding', { waitUntil: 'domcontentloaded' });
  await verify('O0', true, false, false);
  await fits();
  await level.selectOption('O1');
  await prewarm.click();
  await predictive.click();
  await autoCheck.click();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await verify('O1', false, true);
  await page.getByText('自动检查已关闭，预测性编译暂停。', { exact: false }).waitFor();
  await fits();
  await autoCheck.click();
  await verify('O1', false, true);

  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/ide', { waitUntil: 'domcontentloaded' });
  await page.locator('aside[aria-label="右侧栏"]').getByRole('tab', { name: '设置' }).click();
  await verify('O1', false, true);
  assert.ok(await autoCheck.isChecked());
  await level.selectOption('O2');
  await predictive.click();
  await prewarm.click();
  await verify('O2', true, false);

  await page.goto('/settings#coding', { waitUntil: 'domcontentloaded' });
  await verify('O2', true, false);
  await level.selectOption('O0');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await verify('O0', true, false);
  assert.deepEqual(errors, []);
  console.log('全局与 IDE 设置同步、三档 C++ 优化、预热与预测开关、自动检查联动、刷新持久化及 320px 窄屏布局通过');
} finally {
  await browser.close();
}
