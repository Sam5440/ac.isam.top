import test from 'node:test';
import assert from 'node:assert/strict';

import { canvasToPdfBlob } from '../lib/markdown-export.mjs';

test('canvasToPdfBlob 生成完整 xref：对象数只包含实际的 Catalog/Pages 与每页 3 个对象', async () => {
  const previousDocument = globalThis.document;
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      return {
        width: 0,
        height: 0,
        getContext() {
          return { fillStyle: '', fillRect() {}, drawImage() {} };
        },
        toDataURL() {
          return `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64')}`;
        },
      };
    },
  };
  try {
    const blob = await canvasToPdfBlob({ width: 100, height: 100 });
    const text = Buffer.from(await blob.arrayBuffer()).toString('latin1');
    assert.match(text, /^%PDF-1\.4/);
    // 高度 100、A4 宽度 595.28 → 单页；共 2 + 3×1 = 5 个对象，xref 是 0 6。
    assert.match(text, /\/Count 1/);
    assert.match(text, /xref\n0 6\n/);
    assert.match(text, /trailer\n<< \/Size 6 \/Root 1 0 R >>/);
    assert.match(text, /1 0 obj\n<< \/Type \/Catalog/);
    assert.match(text, /5 0 obj\n<< \/Type \/XObject/);
    assert.doesNotMatch(text, /6 0 obj/);
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});
