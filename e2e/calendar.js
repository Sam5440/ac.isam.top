import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import atcoder from '../data/atcoder/contests.json' with { type: 'json' };
import snapshot from '../data/clist.json' with { type: 'json' };
import { clistTimestamp } from '../lib/clist-snapshot.mjs';
import { VERSION_SEEN_KEY } from '../lib/version-update.mjs';

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:3000');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname) && /^https?:$/.test(base.protocol), '仅允许本地服务');
process.env.TZ = 'Asia/Shanghai';
const now = new Date(snapshot.fetchedAt);
const addDays = (date, count) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + count);
const initial = addDays(now, -3);
const monthDay = (date) => `${date.getMonth() + 1}月${date.getDate()}日`;
function shiftMonth(delta) {
  const month = initial.getMonth() + delta;
  const last = new Date(initial.getFullYear(), month + 1, 0);
  return new Date(initial.getFullYear(), month, Math.min(initial.getDate(), last.getDate()));
}

const known = new Map(atcoder.map((contest) => [contest.url, contest.id]));
const contests = snapshot.contests.filter((contest) => {
  const start = new Date(clistTimestamp(contest.start));
  return contest.resource === 'atcoder.jp' && start >= initial && start < addDays(initial, 19);
});
const samples = [
  contests.find(({ href }) => known.has(href)),
  contests.find(({ href, start }) => !known.has(href) && new Date(clistTimestamp(start)) > now),
].filter(Boolean);
const browser = await chromium.launch();
try {
  for (const width of [320, 1440]) {
    const page = await browser.newPage({
      viewport: { width, height: 900 }, timezoneId: process.env.TZ, serviceWorkers: 'block',
      isMobile: width < 640, hasTouch: width < 640,
    });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.clock.setFixedTime(now);
    await page.route('**/*', (route) => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
    await page.addInitScript((key) => localStorage.setItem(key, '99.99.99'), VERSION_SEEN_KEY);
    await page.goto(`${base.origin}/calendar`);
    const main = page.getByRole('main');
    const slider = main.getByRole('slider', { name: '日历起始日期' });
    const button = (name) => main.getByRole('button', { name, exact: true });
    const checkRange = async (start) => {
      assert.equal(await slider.getAttribute('aria-valuetext'), start.toLocaleDateString('sv-SE'));
      const title = await main.locator('h2').innerText();
      assert.deepEqual(title.match(/\d+月\d+日/g), [monthDay(start), monthDay(addDays(start, 18))], '窗口应保持 19 天');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(overflow <= 1, `${width}px ${title} 横向溢出 ${overflow}px`);
    };
    await slider.waitFor();
    await page.evaluate(() => document.fonts.ready);
    await checkRange(initial);
    await slider.press('ArrowRight');
    await checkRange(addDays(initial, 1));
    await slider.press('ArrowLeft');
    await checkRange(initial);
    for (const [name, start] of [
      ['上一周', addDays(initial, -7)], ['下一周', addDays(initial, 7)],
      ['上个月', shiftMonth(-1)], ['下个月', shiftMonth(1)],
    ]) {
      await button(name).click();
      await checkRange(start);
      await button('今天').click();
      await checkRange(initial);
    }

    for (const contest of samples) {
      const id = known.get(contest.href);
      const href = id ? `/contests/atcoder/${id}` : contest.href;
      const link = main.locator(`a[href="${href}"]:visible`).filter({ hasText: contest.event });
      assert.equal(await link.count(), 1, `${width}px ${contest.event} 应指向 ${href}`);
      assert.equal((await link.getAttribute('target')) || '_self', id ? '_self' : '_blank');
    }
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`${width}px 日历切换、布局及 ${samples.length} 场比赛链接通过`);
  }
} finally {
  await browser.close();
}
