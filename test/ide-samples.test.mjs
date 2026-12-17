import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  IDE_SAMPLES_KEY,
  loadAllSamples,
  removeKeys,
  renameKey,
  renamePrefix,
  sampleSetOf,
  saveAllSamples,
  setFromProblem,
  withSampleSet,
} from '../lib/ide-samples.js';

function memoryStorage(raw) {
  let value = raw ?? null;
  return {
    getItem(key) { return key === IDE_SAMPLES_KEY ? value : null; },
    setItem(key, next) { if (key === IDE_SAMPLES_KEY) value = String(next); },
  };
}

describe('IDE 样例存储', () => {
  test('存储缺失、JSON 损坏或顶层结构无效时返回空集合', () => {
    assert.deepEqual(loadAllSamples(memoryStorage('{broken')), {});
    assert.deepEqual(loadAllSamples(memoryStorage('[]')), {});
    assert.deepEqual(loadAllSamples(memoryStorage('null')), {});
    assert.deepEqual(loadAllSamples(null), {});
  });

  test('加载时补齐题目和样例字段，跳过非法集合', () => {
    const storage = memoryStorage(JSON.stringify({
      valid: { problem: { platform: 'atcoder', id: 'abc1_a', title: 2 }, cases: [{ input: null }, 1] },
      invalid: null,
      primitive: 7,
    }));
    assert.deepEqual(loadAllSamples(storage), {
      valid: {
        problem: { platform: 'atcoder', id: 'abc1_a', title: '2', titleZh: '' },
        cases: [{ input: '', output: '' }, { input: '', output: '' }],
      },
    });
  });

  test('普通题样例保存后重新读取，保留输入输出换行并排除样例说明', () => {
    const storage = memoryStorage();
    const imported = setFromProblem({
      platform: 'atcoder', id: 'abc1_a', title: 'A',
      samples: [{ input: '3\n', output: '2\n', note: '只显示给用户的说明' }],
    });
    saveAllSamples(withSampleSet({}, 'main.cpp', imported), storage);
    assert.deepEqual(sampleSetOf(loadAllSamples(storage), 'main.cpp'), {
      problem: { platform: 'atcoder', id: 'abc1_a', title: 'A', titleZh: '' },
      cases: [{ input: '3\n', output: '2\n' }],
    });
  });

  test('读取失败时返回空集合，写入超额时保留原样例', () => {
    const unavailable = {
      getItem() { throw new Error('读取失败'); },
      setItem() { throw new Error('存储超额'); },
    };
    const current = { 'main.cpp': { problem: null, cases: [{ input: '1', output: '2' }] } };
    const before = structuredClone(current);
    assert.deepEqual(loadAllSamples(unavailable), {});
    saveAllSamples(current, unavailable);
    assert.deepEqual(current, before);
  });
});

describe('IDE 样例绑定', () => {
  test('文件改名时绑定随路径迁移，路径相同或原文件缺失时复用原集合', () => {
    const samples = { problem: null, cases: [{ input: '1\n', output: '2\n' }] };
    const source = Object.freeze({ 'src/A.cpp': samples });
    assert.deepEqual(renameKey(source, 'src/A.cpp', 'src/B.cpp'), { 'src/B.cpp': samples });
    assert.equal(renameKey(source, 'missing.cpp', 'next.cpp'), source);
    assert.equal(renameKey(source, 'src/A.cpp', 'src/A.cpp'), source);
  });

  test('移动 src 时迁移子目录并保留 srcx，删除时只移除指定文件的绑定', () => {
    const direct = { problem: null, cases: [{ input: '1', output: '2' }] };
    const nested = { problem: null, cases: [{ input: '3', output: '4' }] };
    const sibling = { problem: null, cases: [{ input: '5', output: '6' }] };
    const source = Object.freeze({ 'src/b.cpp': direct, 'src/sub/c.cpp': nested, 'srcx/d.cpp': sibling });
    const moved = renamePrefix(source, 'src', 'lib');
    assert.deepEqual(moved, { 'lib/b.cpp': direct, 'lib/sub/c.cpp': nested, 'srcx/d.cpp': sibling });
    assert.deepEqual(removeKeys(Object.freeze(moved), ['lib/b.cpp']), {
      'lib/sub/c.cpp': nested, 'srcx/d.cpp': sibling,
    });
  });

  test('清空用例时保留已绑定的题目，解除绑定后移除空集合', () => {
    const bound = setFromProblem({ platform: 'atcoder', id: 'abc1_a', samples: [] });
    const initial = withSampleSet({}, 'main.cpp', bound);
    const empty = setFromProblem(null);
    assert.deepEqual(empty, { problem: null, cases: [] });
    const cleared = withSampleSet(initial, 'main.cpp', empty);
    assert.deepEqual(cleared, {});
    assert.deepEqual(sampleSetOf(cleared, 'main.cpp'), empty);
    assert.deepEqual(initial, { 'main.cpp': bound });
  });

  test('纯输出题缺少样例时生成一个空用例', () => {
    assert.deepEqual(setFromProblem({ platform: 'luogu', id: 'B2175', judge: { outputOnly: true }, samples: [] }), {
      problem: { platform: 'luogu', id: 'B2175', title: '', titleZh: '' },
      cases: [{ input: '', output: '' }],
    });
  });
});
