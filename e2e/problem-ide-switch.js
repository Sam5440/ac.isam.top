import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseURL = process.env.BASE_URL || 'http://127.0.0.1:3096';
const first = '/problems/atcoder/arc233_a';
const second = '/problems/atcoder/arc233_b';
const parent = '/contests/atcoder/arc233';
const tabs = '#compiler-panel [aria-label="代码编辑器"] [role="tab"]';

async function checkSwitch(browser, reducedMotion) {
  const page = await browser.newPage({
    baseURL, viewport: { width: 1440, height: 900 }, reducedMotion, serviceWorkers: 'block',
  });
  const issues = [];
  const requests = [];
  page.on('pageerror', (error) => issues.push(error.message));
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(baseURL).origin) return route.abort();
    if (url.pathname.startsWith('/api/problems/')) requests.push(url.pathname);
    return route.continue();
  });
  await page.addInitScript(() => {
    localStorage.setItem('ac-seen-version-v1', '99.99.99');
    localStorage.setItem('ysc-vec-mdppy-i6', JSON.stringify({
      compact: { layoutSchema: 2, leftOpen: false, rightW: 220, rightTab: 'statement', assign: { statement: 'right' } },
    }));
  });

  const select = (file) => page.locator(`${tabs}[title$="/${file}"]`).click();
  const checkFile = async (file, problemUrl, expectSamples = false) => {
    const tab = page.locator(`${tabs}[title$="/${file}"][aria-selected="true"]`);
    await tab.waitFor();
    if (expectSamples) {
      // 切换到的题目有样例时默认展示样例窗口；再手动切到「题面」验证题面跟随文件。
      await page.waitForFunction(() => {
        const aside = document.querySelector('#compiler-panel aside[aria-label="右侧栏"]');
        return !!aside && aside.querySelector(':scope > [role="tablist"] [role="tab"][aria-selected="true"]')?.textContent?.trim().startsWith('样例');
      }, null, { timeout: 10_000 });
    }
    const activeTab = page.locator('#compiler-panel aside[aria-label="右侧栏"] > [role="tablist"] [role="tab"][aria-selected="true"]');
    if (!(await activeTab.textContent())?.trim().startsWith('题面')) {
      await page.locator('#compiler-panel aside[aria-label="右侧栏"] > [role="tablist"] [role="tab"]', { hasText: '题面' }).click();
    }
    await page.locator(`#compiler-panel section[aria-label="题面"] a[href="${problemUrl}"]`).waitFor();
    return tab.getAttribute('title');
  };
  const edit = (value) => page.evaluate((text) => window.__ysMonaco.editor.setValue(text), value);

  try {
    await page.goto(first);
    const firstPath = await checkFile('A.cpp', first);
    await page.waitForFunction(() => {
      const track = document.getElementById('compiler-dock-root');
      return window.__ysMonaco?.editor.getValue().includes('bits/stdc++') &&
        track.clientWidth === 720 && !track.getAnimations().some((animation) => animation.playState === 'running');
    }, null, { timeout: 90_000 });

    await page.evaluate((contestPath) => {
      const panel = document.getElementById('compiler-panel');
      const monaco = panel.querySelector('.monaco-editor');
      const editor = window.__ysMonaco.editor;
      window.switchFrames = [];
      function capture() {
        const track = document.getElementById('compiler-dock-root');
        window.switchFrames.push({
          path: location.pathname,
          shell: document.querySelector('.site-shell').clientWidth,
          track: track.clientWidth,
          panel: !!document.getElementById('compiler-panel'),
          sameEditor: panel.isConnected && monaco.isConnected && window.__ysMonaco?.editor === editor,
        });
        if (location.pathname !== contestPath) requestAnimationFrame(capture);
      }
      capture();
    }, parent);

    await edit('// draft A');
    await page.locator(`nav[aria-label="本比赛题目"] a[href="${second}"]`).click();
    await page.waitForURL(second);
    const secondPath = await checkFile('B.cpp', second, true);
    await page.waitForFunction(() => window.__ysMonaco.editor.getValue().includes('bits/stdc++'));
    await select('A.cpp');
    await checkFile('A.cpp', first);
    await page.waitForFunction(() => window.__ysMonaco.editor.getValue() === '// draft A');
    await select('B.cpp');
    await checkFile('B.cpp', second);
    await page.waitForFunction(() => window.__ysMonaco.editor.getValue().includes('bits/stdc++'));
    await edit('// draft B');
    await page.locator(`main a[href="${parent}"]`).first().click();
    await page.waitForURL(parent);
    await page.waitForFunction((url) => window.switchFrames.at(-1).path === url, parent);

    const frames = await page.evaluate(() => window.switchFrames);
    const returned = frames.pop();
    assert.ok(frames.some((frame) => frame.path === second), '必须采样到 B 题');
    const broken = frames.find((frame) => !frame.sameEditor || frame.shell !== 720 || frame.track !== 720);
    assert.equal(broken, undefined, `切题时 Monaco 或分栏变化 ${JSON.stringify(broken)}`);
    assert.deepEqual(returned, { path: parent, shell: 1440, track: 0, panel: false, sameEditor: false },
      '比赛页首帧必须已恢复全宽');
    assert.deepEqual(requests, [], '公开题切换与手动选择已打开文件不应重复请求单题 API');
    await page.waitForFunction(async (paths) => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('ac-ide');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const store = db.transaction('files').objectStore('files');
        const contents = await Promise.all(paths.map((path) => new Promise((resolve, reject) => {
          const request = store.get(path);
          request.onsuccess = () => resolve(request.result?.content);
          request.onerror = () => reject(request.error);
        })));
        return contents[0] === '// draft A' && contents[1] === '// draft B';
      } finally {
        db.close();
      }
    }, [firstPath, secondPath], { timeout: 5_000 });
    assert.deepEqual(issues, []);
    console.log(`${reducedMotion} 切题 ${frames.length} 帧分栏稳定、单题 API 0 次、返回首帧 ${returned.shell}px、两份草稿已保存`);
  } finally {
    await page.close();
  }
}

const browser = await chromium.launch({ headless: true });
try {
  for (const motion of ['no-preference', 'reduce']) await checkSwitch(browser, motion);
} finally {
  await browser.close();
}
