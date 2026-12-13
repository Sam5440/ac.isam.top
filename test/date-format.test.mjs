import assert from 'node:assert/strict';
import test from 'node:test';

import { formatDate, formatDateTime } from '../lib/utils.js';

test('日期与时间复用各自的北京时间格式，覆盖跨年、零点与无效日期', () => {
  for (const input of [null, '', 'not-a-date']) {
    assert.equal(formatDate(input), '—');
    assert.equal(formatDateTime(input), '—');
  }
  assert.equal(formatDateTime('2026-12-31T15:59:59Z'), '2026/12/31 23:59');
  assert.equal(formatDate('2026-12-31T16:00:00Z'), '2027/01/01');
  assert.equal(formatDateTime('2026-12-31T16:00:00Z'), '2027/01/01 00:00');
  assert.equal(formatDate('2026-12-31T15:59:59Z'), '2026/12/31');
});
