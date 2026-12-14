import test from 'node:test';
import assert from 'node:assert/strict';

import { collectHighlightTargets, collectRuntimeTargets } from '../lib/runtime-dom.mjs';

function element({ matches = false, descendants = [] } = {}) {
  return {
    nodeType: 1,
    matches: () => matches,
    querySelectorAll: () => descendants,
  };
}

test('运行时扫描包含根节点本身及新增子树', () => {
  const rootTarget = element({ matches: true });
  const childTarget = element();
  const wrapper = element({ descendants: [childTarget] });
  const text = { nodeType: 3 };

  assert.deepEqual(collectRuntimeTargets([rootTarget, wrapper, text], 'code.zs-math'), [rootTarget, childTarget]);
});

test('运行时扫描会去重多个新增根覆盖到的目标', () => {
  const sharedTarget = element();
  const parent = element({ descendants: [sharedTarget] });

  assert.deepEqual(collectRuntimeTargets([parent, sharedTarget], 'code.zs-math'), [sharedTarget]);
});

test('高亮运行时覆盖直接插入代码节点和新增代码围栏', () => {
  const nestedCode = element();
  const fence = element({ descendants: [nestedCode] });
  const lateCode = element();
  lateCode.tagName = 'CODE';
  lateCode.closest = () => fence;

  assert.deepEqual(collectHighlightTargets([fence, lateCode]), [nestedCode, lateCode]);
});
