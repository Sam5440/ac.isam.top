import assert from 'node:assert/strict';
import test from 'node:test';

import { buildHtmlPreviewDoc, extractChatArtifacts } from '../lib/chat-artifacts.mjs';

test('extractChatArtifacts 空消息或无代码块对话返回空结构', () => {
  assert.deepEqual(extractChatArtifacts([]), {
    items: [],
    hasHtml: false,
    defaultIndex: -1,
    messageIndex: -1,
    htmlTriggerKey: null,
  });

  const plainOnly = extractChatArtifacts([
    { role: 'user', content: '这道题怎么写？' },
    { role: 'assistant', content: '使用二分答案即可解决，复杂度 O(n log n)。' },
  ]);
  assert.equal(plainOnly.items.length, 0);
  assert.equal(plainOnly.hasHtml, false);
  assert.equal(plainOnly.htmlTriggerKey, null);
});

test('extractChatArtifacts 仅提取最后一次对话，绝不回溯更早轮次的旧代码或 HTML', () => {
  const msgs = [
    { role: 'user', content: '上一轮给我一个 HTML 网页' },
    { role: 'assistant', content: '```html\n<div>旧页面</div>\n```' },
    { role: 'user', content: '新一轮只用一句话总结思路，不要代码' },
    { role: 'assistant', content: '核心思路是贪心按右端点排序。' },
  ];
  const res = extractChatArtifacts(msgs);
  assert.equal(res.items.length, 0);
  assert.equal(res.hasHtml, false);
  assert.equal(res.messageIndex, -1);
  assert.equal(res.htmlTriggerKey, null);
});

test('extractChatArtifacts 跳过隐藏的 Agent 沙盒报告并回溯本轮有效回答或用户代码', () => {
  const withAssistantCode = [
    { role: 'user', content: '请帮我验证这段代码' },
    { role: 'assistant', content: '先运行：\n```cpp\nint main() { return 0; }\n```\n<run language="cpp">int main(){}</run>' },
    { role: 'user', content: '沙盒报告', hidden: true, agentReport: true },
    { role: 'assistant', content: '已通过全部样例！' },
  ];
  const res1 = extractChatArtifacts(withAssistantCode);
  assert.equal(res1.messageIndex, 1);
  assert.equal(res1.items.length, 1);
  assert.equal(res1.items[0].language, 'cpp');
  assert.equal(res1.items[0].runnableLang, 'cpp');
  assert.equal(res1.items[0].isHtml, false);
  assert.equal(res1.hasHtml, false);

  const userOnlyCode = [
    { role: 'user', content: '看下我的代码：\n```python\nprint(42)\n```' },
    { role: 'assistant', content: '这段输出 42 没问题。' },
  ];
  const res2 = extractChatArtifacts(userOnlyCode);
  assert.equal(res2.messageIndex, 0);
  assert.equal(res2.items[0].language, 'python');
  assert.equal(res2.items[0].runnableLang, 'python');
});

test('extractChatArtifacts 识别多语言围栏块、HTML 围栏与默认选中最后 HTML', () => {
  const msgs = [
    { role: 'user', content: '给代码和可视化' },
    {
      role: 'assistant',
      content: [
        'C++ 解法：',
        '```cpp',
        '#include <iostream>',
        'int main() { std::cout << "hi"; }',
        '```',
        '可视化动画：',
        '~~~html',
        '<div id="box">Hello</div>',
        '~~~',
        '补充说明脚本：',
        '```javascript',
        'console.log(1);',
        '```',
      ].join('\n'),
    },
  ];

  const res = extractChatArtifacts(msgs);
  assert.equal(res.messageIndex, 1);
  assert.equal(res.items.length, 3);
  assert.equal(res.hasHtml, true);
  assert.equal(res.defaultIndex, 1);
  assert.equal(res.htmlTriggerKey, '1:1');
  assert.equal(res.items[0].label, 'C++');
  assert.equal(res.items[0].runnableLang, 'cpp');
  assert.equal(res.items[1].isHtml, true);
  assert.equal(res.items[1].closed, true);
  assert.equal(res.items[2].label, 'JavaScript');
  assert.equal(res.items[2].runnableLang, null);
});

test('extractChatArtifacts 识别无语言标记但以 DOCTYPE/html 开头的围栏及围栏外原始 HTML 文档', () => {
  const unlabeled = extractChatArtifacts([
    { role: 'user', content: '渲染网页' },
    { role: 'assistant', content: '```\n<!DOCTYPE html><html><body><p>A</p></body></html>\n```' },
  ]);
  assert.equal(unlabeled.hasHtml, true);
  assert.equal(unlabeled.items[0].isHtml, true);

  const rawOutside = extractChatArtifacts([
    { role: 'user', content: '直接输出 HTML' },
    { role: 'assistant', content: '如下：\n<!doctype html>\n<html><body><h1>Chart</h1></body></html>\n完。' },
  ]);
  assert.equal(rawOutside.hasHtml, true);
  assert.equal(rawOutside.items.length, 1);
  assert.match(rawOutside.items[0].code, /^<!doctype html>/i);
  assert.equal(rawOutside.items[0].closed, true);
});

test('extractChatArtifacts 严防 C++ 头文件、数学符号与 Agent 标签误判为 HTML', () => {
  const tricky = extractChatArtifacts([
    { role: 'user', content: '分析一下' },
    {
      role: 'assistant',
      content: [
        '如果 a < b 且 vector<int> 满足条件，可以用 <run language="cpp">int main(){}</run><stdin>1 2</stdin><stdout>3</stdout>：',
        '```cpp',
        '#include <iostream>',
        'int main() { return 0; }',
        '```',
      ].join('\n'),
    },
  ]);
  assert.equal(tricky.hasHtml, false);
  assert.equal(tricky.htmlTriggerKey, null);
  assert.equal(tricky.items.length, 1);
  assert.equal(tricky.items[0].language, 'cpp');
});

test('extractChatArtifacts 流式未闭合与闭合状态与 htmlTriggerKey 稳定性', () => {
  const partial = [
    { role: 'user', content: '写网页' },
    { role: 'assistant', content: '```html\n<div>loading' },
  ];
  const r1 = extractChatArtifacts(partial, { streaming: true });
  assert.equal(r1.hasHtml, true);
  assert.equal(r1.items[0].closed, false);
  assert.equal(r1.htmlTriggerKey, '1:0');

  const morePartial = [
    { role: 'user', content: '写网页' },
    { role: 'assistant', content: '```html\n<div>loading more...</div>' },
  ];
  const r2 = extractChatArtifacts(morePartial, { streaming: true });
  assert.equal(r2.items[0].closed, false);
  assert.equal(r2.htmlTriggerKey, r1.htmlTriggerKey);

  const finished = [
    { role: 'user', content: '写网页' },
    { role: 'assistant', content: '```html\n<div>done</div>\n```' },
  ];
  const r3 = extractChatArtifacts(finished, { streaming: false });
  assert.equal(r3.items[0].closed, true);
  assert.equal(r3.htmlTriggerKey, '1:0');
});

test('buildHtmlPreviewDoc 完整文档原样返回，片段按亮暗主题包裹完整 HTML5 骨架', () => {
  const full = '<!DOCTYPE html><html><body><p>Full</p></body></html>';
  assert.equal(buildHtmlPreviewDoc(full, { dark: true }), full);

  const partialHtmlTag = '<html lang="zh"><head></head><body>Hi</body></html>';
  assert.equal(buildHtmlPreviewDoc(partialHtmlTag, { dark: false }), partialHtmlTag);

  const lightDoc = buildHtmlPreviewDoc('<div>Card</div>', { dark: false });
  assert.match(lightDoc, /^<!doctype html>/i);
  assert.match(lightDoc, /color-scheme:\s*light/);
  assert.match(lightDoc, /background:\s*#ffffff/);
  assert.match(lightDoc, /<div>Card<\/div>/);

  const darkDoc = buildHtmlPreviewDoc('<div>Card</div>', { dark: true });
  assert.match(darkDoc, /color-scheme:\s*dark/);
  assert.match(darkDoc, /background:\s*#0f1117/);
  assert.match(darkDoc, /<div>Card<\/div>/);
});
