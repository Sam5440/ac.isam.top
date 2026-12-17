import assert from 'node:assert/strict';
import test from 'node:test';

import { translationChannels } from '../lib/translation-plan.mjs';

test('中文模式只选择匹配的机器翻译渠道，英文与官方原文不排队', () => {
  assert.deepEqual(translationChannels({ mode: 'zh', channel: 'caiyun' }), ['caiyun']);
  assert.deepEqual(translationChannels({ mode: 'zh', channel: 'ai' }), []);
  assert.deepEqual(translationChannels({ mode: 'en', channel: 'deepl' }), []);
  assert.deepEqual(translationChannels({ mode: 'both', channel: 'deepl', official: true }), []);
  assert.deepEqual(translationChannels({ mode: 'both', channel: 'ai_custom' }), []);
});

test('已归档的双语任务截断到 AI 之前的优先渠道', () => {
  assert.deepEqual(translationChannels({
    mode: 'both',
    priority: ['youdao', 'ai', 'deepl', 'caiyun'],
    archived: true,
  }), ['youdao']);
  assert.deepEqual(translationChannels({ mode: 'both', priority: ['deepl', 'youdao'], archived: true }), ['deepl', 'youdao']);
});

test('缺少模式时使用全渠道默认队列，空优先级使用默认顺序', () => {
  assert.deepEqual(translationChannels({}), ['deepl', 'youdao', 'caiyun', 'iflyrec']);
  assert.deepEqual(translationChannels({ mode: 'both', priority: [] }), ['deepl', 'youdao', 'caiyun', 'iflyrec']);
});

test('外部配置的非数组优先级抛出类型错误', () => {
  assert.throws(() => translationChannels({ mode: 'both', priority: 'deepl' }), { name: 'TypeError' });
});
