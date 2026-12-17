/**
 * AI 对话「预设问题」的纯逻辑（Node 与浏览器通用，可单测）。
 *
 * 除了「给点提示 / 排查错误 / 构造反例」三个通用问题，还提供一个
 * 「动画讲解本题」的预设：要求模型生成一个清晰易懂的网页动画，
 * 使用 shadcn/ui 作为 UI 库，并把站点主题与可用组件约定写清楚，
 * 让模型不必猜测工程栈就能直接产出可运行的页面。
 */

/** 题目动画讲解预设：覆盖 UI 库、亮暗主题与结构要求。 */
export const ANIMATION_PRESET = Object.freeze({
  id: 'animate',
  label: '动画讲解',
  /** 气泡里的简短说明（按钮 title）。 */
  hint: '生成一个用 shadcn/ui 制作的网页动画，分步演示这道题',
  prompt: [
    '请用**一个清晰易懂的网页动画**讲解这道题，帮我把思路真正看懂。',
    '',
    '要求：',
    '1. **UI 库用 shadcn/ui**：使用 shadcn/ui 的组件风格（Card、Button、Badge、Tabs、Progress、Separator 等命名与结构），Tailwind CSS 工具类排版；不要引入真实 npm 依赖，用等价的类名与内联样式还原 shadcn/ui 的视觉，保证单文件 HTML 直接可运行。',
    '2. **亮暗双主题**：同时给出亮色与暗色配色，用 CSS 变量（`--background` / `--foreground` / `--card` / `--primary` / `--muted` / `--border` 等 shadcn 语义变量）定义，跟随系统 `prefers-color-scheme`，并在页面右上角提供一个可手动切换的开关。',
    '3. **动画分步讲解**：把题目的关键过程拆成若干步（初始状态 → 每步操作 → 最终答案），用 SVG 或 DOM 逐帧动画演示元素移动、比较、标记与状态变化，配套「上一步 / 下一步 / 播放 / 重置」控制条与当前步骤说明。',
    '4. **与本题数据一致**：示例使用题目给出的样例数据，并标注每一步为什么这样做；不要只写结论。',
    '5. **单文件可运行**：输出一个完整的 `<!doctype html>` 文档（含 `<title>`、样式与脚本），不依赖任何外部 CDN 或网络请求，我用右侧「HTML 预览」直接查看，并可下载或在新窗口打开。',
    '',
    '先简短说明动画分几步、每步演示什么，再给出完整代码。',
  ].join('\n'),
});

/**
 * 合并通用预设与动画预设，保持 UI 顺序稳定。
 * 返回与通用预设相同的四元组 `[Icon, label, prompt, hint?]`，
 * 这样按钮渲染只需一处 `map`，不必区分两种结构。
 */
export function presetPrompts(basePrompts, { withAnimation = true, icon = null } = {}) {
  const list = Array.isArray(basePrompts) ? basePrompts : [];
  if (!withAnimation) return list;
  return [...list, [icon, ANIMATION_PRESET.label, ANIMATION_PRESET.prompt, ANIMATION_PRESET.hint]];
}

/** 取预设要填入输入框的文本；未知预设返回空串。 */
export function presetPromptText(id) {
  return id === ANIMATION_PRESET.id ? ANIMATION_PRESET.prompt : '';
}
