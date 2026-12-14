import assert from 'node:assert/strict';
import test from 'node:test';
import { problemMotion, problemRoute } from '../lib/problem-motion.mjs';

const first = { pathname: '/problems/atcoder/arc233_a', group: 'atcoder:arc233', position: 0 };
const third = { pathname: '/problems/atcoder/arc233_c', group: 'atcoder:arc233', position: 2 };

test('题目路径严格区分独立题面、模拟赛、私有题面和上级页面', () => {
  assert.equal(problemRoute(first.pathname), 'public');
  assert.equal(problemRoute('/contests/sim/test/problems/2/'), 'sim');
  assert.equal(problemRoute('/contests/private/school/problems/C'), 'private');
  for (const path of ['/problems', '/problems/atcoder', '/contests/sim/1', '/contests/private/1', '/ide', '/api/problems/atcoder/1']) {
    assert.equal(problemRoute(path), null);
  }
});

test('首屏和原页更新无动画，跨组、无题号时不猜测左右方向', () => {
  assert.equal(problemMotion(null, first), null);
  assert.equal(problemMotion(first, { ...first, position: 5 }), null);
  assert.equal(problemMotion({ pathname: '/history' }, third), 'enter');
  assert.equal(problemMotion(first, { ...third, group: 'atcoder:other' }), 'enter');
  assert.equal(problemMotion(first, { ...third, position: -1 }), 'enter');
  assert.equal(problemMotion(first, third), 'next');
  assert.equal(problemMotion(third, first), 'previous');
});

test('模拟赛按显示位置判断方向，重复题与原始序号无关', () => {
  const earlier = { pathname: '/contests/sim/demo/problems/10', group: 'sim:demo', position: 1 };
  const later = { pathname: '/contests/sim/demo/problems/1', group: 'sim:demo', position: 5 };
  assert.equal(problemMotion(earlier, later), 'next');
  assert.equal(problemMotion(later, earlier), 'previous');
});

test('离开题面只为列表和比赛上级页播放返回动效', () => {
  for (const pathname of ['/contests/atcoder/arc233', '/contests/sim/demo', '/contests/private/school', '/history', '/problems', '/', '/contests']) {
    assert.equal(problemMotion(first, { pathname }), 'return');
    assert.equal(problemMotion({ pathname: '/settings' }, { pathname }), null);
  }
  assert.equal(problemMotion(first, { pathname: '/ide' }), null);
  assert.equal(problemMotion(first, { pathname: '/settings' }), null);
});
