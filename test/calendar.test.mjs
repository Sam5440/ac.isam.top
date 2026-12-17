import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { calendarWindow, dayKey } from '../lib/calendar-dates.mjs';
import { calendarContestLinks } from '../lib/calendar-links.mjs';
import { contestTypeLabel, contestType } from '../lib/contest-type.js';

describe('日历日期范围与窗口移动', () => {
  test('平移以本地起始日期为准，保持设置的天数，结束边界不含当天', () => {
    const today = new Date(2026, 11, 31, 23, 45);
    const range = calendarWindow(today, 3, 15, 7);
    assert.equal(dayKey(range.start), '2027-01-04');
    assert.equal(dayKey(range.end), '2027-01-23');
    assert.equal(range.start.getHours(), 0);
    assert.equal(dayKey(calendarWindow(today, 0, 0, -7).end), '2026-12-25');
  });

  test('按自然月移动，月末截到目标月最后一天，支持闰年和跨年', () => {
    for (const [today, prev, next] of [
      [new Date(2024, 0, 31), '2023-12-31', '2024-02-29'],
      [new Date(2026, 2, 31), '2026-02-28', '2026-04-30'],
      [new Date(2026, 11, 15), '2026-11-15', '2027-01-15'],
    ]) {
      const { prevMonth, nextMonth } = calendarWindow(today, 0, 15, 0);
      assert.equal(dayKey(calendarWindow(today, 0, 15, prevMonth).start), prev);
      assert.equal(dayKey(calendarWindow(today, 0, 15, nextMonth).start), next);
    }
  });

  test('最大窗口仍可前后平移一个月，超出滑条时停在边界', () => {
    const today = new Date(2026, 11, 14);
    const range = calendarWindow(today, 30, 60, 0);
    assert.ok(range.min <= range.prevMonth && range.max >= range.nextMonth);
    assert.equal(calendarWindow(today, 30, 60, -100).value, range.min);
    assert.equal(calendarWindow(today, 30, 60, 100).value, range.max);
  });
});

describe('日历比赛链接与类型', () => {
  test('日历按官网路径和站内索引匹配五个平台，区分 CF 普通赛与 Gym', () => {
    const entries = [
      ['https://atcoder.jp/contests/ABC488/?lang=ja', 'atcoder', 'abc488'],
      ['https://codeforces.com/contests/2285', 'codeforces', 2285],
      ['https://codeforces.com/contest/2285/standings', 'codeforces', 2285],
      ['https://codeforces.com/gym/2285', 'cf-gyms', 2285],
      ['https://ac.nowcoder.com/acm/contest/143406#rank', 'nowcoder', '143406'],
      ['https://www.luogu.com.cn/contest/311136', 'luogu', '311136'],
    ];
    const expected = {};
    const records = new Map();
    for (const [href, platform, id] of entries) {
      expected[href] = `/contests/${platform}/${id}`;
      records.set(`${platform}:${id}`, { id });
    }
    const lookup = (platform) => (id) => records.get(`${platform}:${id.toLowerCase()}`);
    const urls = [...Object.keys(expected), 'https://codeforces.com/contests/9999',
      'https://codeforces.com/contest/2285x', 'https://other.example/contest/2285',
      'https://atcoder.jp.example/contests/abc488', 'https://www.luogu.com.cn/contest/2285', 'invalid'];
    assert.deepEqual(calendarContestLinks(urls.map((href) => ({ href, id: 2285 })), lookup), expected);
  });

  test('日历忽略坏链接、只查询匹配的平台，并编码命中的比赛编号', () => {
    const calls = [];
    const links = calendarContestLinks([
      { href: 'javascript:alert(1)' },
      { href: 'https://codeforces.com/contest/17/' },
      { href: 'https://codeforces.com/contest/17/standings' },
      { href: 'https://codeforces.com/gym/17' },
      { href: 'ftp://atcoder.jp/contests/abc1' },
    ], (platform) => {
      calls.push(platform);
      return (id) => id === '17' ? { id: 'contest / 17' } : null;
    });
    assert.deepEqual(calls, ['codeforces', 'cf-gyms']);
    assert.deepEqual(links, {
      'https://codeforces.com/contest/17/': '/contests/codeforces/contest%20%2F%2017',
      'https://codeforces.com/contest/17/standings': '/contests/codeforces/contest%20%2F%2017',
      'https://codeforces.com/gym/17': '/contests/cf-gyms/contest%20%2F%2017',
    });
  });

  test('赛事类型名称覆盖标准别名与未知类型', () => {
    for (const [contest, expected] of [
      [{ platform: 'atcoder', id: 'abc100' }, 'ABC'],
      [{ platform: 'atcoder', id: 'ahc050' }, 'AtCoder 其他'],
      [{ platform: 'codeforces', title: 'Codeforces Round 1 (Div. 2)' }, 'Div. 2'],
      [{ platform: 'nowcoder', title: '牛客小白月赛' }, '小白月赛'],
      [{ platform: 'cf-gyms', contestType: 'Official ACM-ICPC Contest' }, 'Gym ICPC'],
      [{ platform: 'luogu', title: 'LGR-3 团队公开赛' }, '洛谷团队赛'],
      [{ platform: 'private', title: '加密训练赛' }, '私有化'],
      [{ platform: 'codeforces', title: 'Random Round' }, 'CF 其他'],
    ]) assert.equal(contestTypeLabel(contestType(contest)), expected);
    assert.equal(contestTypeLabel('retired'), 'retired');
  });
});
