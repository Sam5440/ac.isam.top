import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ANIMATION_PRESET,
  presetPromptText,
  presetPrompts,
} from '../lib/chat-presets.mjs';

test('ANIMATION_PRESET 要求 shadcn/ui、亮暗双主题与分步动画', () => {
  const prompt = ANIMATION_PRESET.prompt;
  assert.equal(ANIMATION_PRESET.id, 'animate');
  assert.equal(ANIMATION_PRESET.label, '动画讲解');
  assert.match(prompt, /shadcn\/ui/);
  assert.match(prompt, /亮色|暗色/);
  assert.match(prompt, /prefers-color-scheme/);
  assert.match(prompt, /动画/);
  assert.match(prompt, /<!doctype html>/);
  // 明确禁止外部依赖，保证单文件可直接预览
  assert.match(prompt, /不要引入真实 npm 依赖/);
  assert.match(prompt, /不依赖任何外部 CDN/);
  // 必须要求分步控制条，避免只给一张静态图
  assert.match(prompt, /上一步|下一步|播放/);
});

test('presetPrompts 在通用预设后追加动画预设，且不修改入参', () => {
  const base = [
    [null, '给点提示', '提示文本'],
    [null, '排查错误', '排查文本'],
  ];
  const snapshot = [...base];
  const icon = () => null;
  const list = presetPrompts(base, { icon });
  assert.equal(list.length, 3);
  assert.deepEqual(list.slice(0, 2), snapshot);
  assert.deepEqual(list[2], [icon, '动画讲解', ANIMATION_PRESET.prompt, ANIMATION_PRESET.hint]);
  assert.deepEqual(base, snapshot, '不应修改传入的数组');
});

test('presetPrompts 支持关闭动画预设并容忍非法入参', () => {
  assert.equal(presetPrompts(null).length, 1);
  assert.equal(presetPrompts(null)[0][1], '动画讲解');
  assert.equal(presetPrompts(null)[0][2], ANIMATION_PRESET.prompt);
  assert.deepEqual(presetPrompts([[null, 'a', 'b']], { withAnimation: false }), [[null, 'a', 'b']]);
});

test('presetPromptText 只返回已知预设的文本', () => {
  assert.equal(presetPromptText('animate'), ANIMATION_PRESET.prompt);
  assert.equal(presetPromptText('hint'), '');
  assert.equal(presetPromptText(undefined), '');
});
