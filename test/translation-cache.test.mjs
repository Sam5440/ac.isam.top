import assert from 'node:assert/strict';
import test from 'node:test';

import {
  resetTranslationRecordForSource,
  sourceFingerprint,
  translationTaskId,
  translationsForSource,
} from '../lib/translation-cache.mjs';

const channels = ['deepl', 'youdao'];

test('仅恢复与当前原文完全匹配的译文缓存', () => {
  const oldSource = sourceFingerprint('old statement');
  const cached = { source: oldSource, translations: { deepl: '旧译文', unknown: '忽略' } };
  assert.deepEqual(translationsForSource(cached, sourceFingerprint('new statement'), channels), {});
  assert.deepEqual(translationsForSource(cached, oldSource, channels), { deepl: '旧译文' });
  assert.deepEqual(translationsForSource({ deepl: '旧格式' }, oldSource, channels), {});
});

test('源文指纹区分段落长度和内容变化', () => {
  assert.notEqual(sourceFingerprint('ab'), sourceFingerprint('ba'));
  assert.notEqual(sourceFingerprint('a'), sourceFingerprint('a '));
});

test('源文变化时内存译文失效且新旧任务具有不同身份', () => {
  const oldSource = sourceFingerprint('old source');
  const newSource = sourceFingerprint('new source');
  const record = { source: oldSource, zh: { deepl: '旧译文' }, status: { deepl: 'done' } };
  assert.equal(resetTranslationRecordForSource(record, oldSource), false);
  assert.equal(resetTranslationRecordForSource(record, newSource), true);
  assert.deepEqual(record, { source: newSource, zh: {}, status: {} });
  assert.notEqual(translationTaskId('problem|p|0', oldSource), translationTaskId('problem|p|0', newSource));
  assert.notEqual(translationTaskId('problem|p|0', newSource, 1), translationTaskId('problem|p|0', newSource, 2));
});
