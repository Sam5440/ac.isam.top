import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = new URL(process.env.BASE_URL || 'http://localhost:3000');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname));
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ baseURL: base.origin, viewport: { width: 1600, height: 900 }, serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    if (response.url().includes('/compiler/') && response.status() >= 400) errors.push(response.url());
  });
  await page.route('**/*', route => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
  await page.goto('/problems/luogu/P18194');
  await page.waitForFunction(() => window.__ysMonaco?.editor.getValue().includes('bits/stdc++'));
  const panel = page.locator('#compiler-panel');
  const start = async (body, restart = true) => {
    await page.evaluate(source => window.__ysMonaco.editor.setValue(source), `#include <iostream>\nint main(){${body}}`);
    await panel.locator(`button[title^="${restart ? '重新运行' : '运行'}当前文件"]`).first().click();
  };
  await start('std::cout << 12345;', false);
  await start('int number; std::cin >> number;');
  await panel.getByText('等待输入…', { exact: true }).first().waitFor({ timeout: 60000 });
  await start('std::cout << 40 + 2;');
  await panel.getByText(/程序结束（退出码 0/).first().waitFor({ timeout: 60000 });
  const output = await panel.innerText();
  assert.match(output, /\n42\n/);
  assert.doesNotMatch(output, /\n12345\n/);
  assert.deepEqual(errors, []);
  console.log('P18194 真实 C++ 编译、初始化中断、等待输入中断和最终输出 42 通过');
} finally {
  await browser.close();
}
