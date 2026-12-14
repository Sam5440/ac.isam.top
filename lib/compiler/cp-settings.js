/**
 * 编译器偏好与草稿存储（localStorage）。纯模块：window 缺失时安全降级，
 * 供 node --test 直接单测（传入注入的 storage）。
 *
 * 键位规划（与现有 stmt-* 翻译设置互不干扰）：
 *   ysc-cp-settings-v1            偏好 + 模板
 *   ysc-cp-draft-<problemCode>-<lang>   每题每语言草稿
 */

export const CP_SETTINGS_KEY = "ysc-cp-settings-v1";

export const DEFAULT_CPP_TEMPLATE = `#include <bits/stdc++.h>
using namespace std;

using ll = long long;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);

    return 0;
}
`;

export const DEFAULT_PY_TEMPLATE = `import sys

def main():
    pass

if __name__ == "__main__":
    main()
`;

export const CP_DEFAULTS = Object.freeze({
  defaultLang: "cpp", // 'cpp' | 'python'
  cppStd: "c++20", // 'c++11' | 'c++14' | 'c++17' | 'c++20' | 'c++23' | 'c++26'
  cppOptimization: "O0",
  cppPrewarm: true,
  predictiveCompile: false,
  pythonVersion: "314.0.7",
  timeoutSec: 10,
  panelOpen: true,
  defaultMode: "samples", // 'samples' | 'interactive'
  // 编辑器主题 id（lib/compiler/themes.js：ys-dark / one-dark / dracula / monokai /
  // github-dark / github-light / solarized-light / vs-dark-plus）
  editorTheme: "ys-dark",
  // 面板宽度 / 结果区高度（px），null = 跟随 CSS 默认（clamp / 三等分），
  // 由面板上的拖拽手柄写入，双击手柄复位为 null
  panelWidth: null,
  consoleH: null,
  // 移动端（≤767px / 横屏矮屏）布局：'cover' 全屏覆盖来回切换 | 'split' 上下分屏
  mobileLayout: "cover",
  // 移动端站内编程键盘（替代系统软键盘）
  mobileKeyboard: false,
  // 分屏模式编译器高度（px），null = 跟随 CSS 默认 50dvh
  mobileSplitH: null,
  // 题目页内嵌 IDE（ProblemIde）：是否展开 / 题目-IDE 分栏宽度（px）。
  // open 为 null 表示「本机还没有记录」，按视口宽度决定默认（桌面展开）；
  // width 为 null 表示跟随 CSS 默认 50vw。两者都由用户操作写入，刷新后保持。
  problemIdeOpen: null,
  problemIdeWidth: null,
  // 代码编辑器自动换行（默认开；Markdown 原文面板另有自己的换行）。
  wordWrap: true,
  autoCheck: true,
  languageMode: "enhanced",
  // 编辑器标签栏竖排在左侧（默认顶部横排）。
  verticalTabs: false,
  // IDE 底部状态栏显示项（默认全部隐藏，可在设置中逐项开启）。
  statusShowCharStats: false,
  statusShowEncoding: false,
  statusShowLangVersion: false,
  // Ctrl/⌘S 行为：'save' 接管=立即保存草稿+提示浮窗（默认）| 'download'
  // 下载当前代码文件 | 'off' 不接管（浏览器默认保存网页）
  ctrlS: "save",
  // 接管页面级 IDE 快捷键（⌘B / ⌘J / ⌘P / F5 / ⌘⇧E …，见 lib/ide-keymap.mjs）。
  // 默认开启；关闭后浏览器默认行为回归，Monaco 编辑键与上面的 ctrlS 不受影响。
  keymap: true,
  // 编辑器字号（px），由 ⌥⌘= / ⌥⌘- / ⌥⌘0 调整，10–24。
  editorFontSize: 13,
  templates: { cpp: DEFAULT_CPP_TEMPLATE, python: DEFAULT_PY_TEMPLATE },
});

function storage() {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function compilePreferences(settings) {
  return {
    cppOptimization: ["O0", "O1", "O2"].includes(settings.cppOptimization)
      ? settings.cppOptimization : CP_DEFAULTS.cppOptimization,
    cppPrewarm: typeof settings.cppPrewarm === "boolean" ? settings.cppPrewarm : CP_DEFAULTS.cppPrewarm,
    predictiveCompile: typeof settings.predictiveCompile === "boolean" ? settings.predictiveCompile : CP_DEFAULTS.predictiveCompile,
  };
}

export function loadCpSettings(store = storage()) {
  try {
    const raw = store?.getItem(CP_SETTINGS_KEY);
    if (!raw)
      return { ...CP_DEFAULTS, templates: { ...CP_DEFAULTS.templates } };
    const v = JSON.parse(raw);
    return {
      ...CP_DEFAULTS,
      ...v,
      ...compilePreferences(v),
      // timeoutSec 双侧钳制(编译-21):UI 只有 max 提示,手改 localStorage 可
      // 存 9999 —— 看门狗等价于关闭。钳到 [1,120] 与 HTML 约束一致
      timeoutSec: Math.min(120, Math.max(1, Number(v.timeoutSec) || CP_DEFAULTS.timeoutSec)),
      // 题目页 IDE 的开合/宽度：本机界面状态，非法值一律回默认（null）
      problemIdeOpen: typeof v.problemIdeOpen === "boolean" ? v.problemIdeOpen : CP_DEFAULTS.problemIdeOpen,
      problemIdeWidth:
        Number.isFinite(Number(v.problemIdeWidth)) && Number(v.problemIdeWidth) > 0
          ? Math.min(4000, Math.max(320, Math.round(Number(v.problemIdeWidth))))
          : null,
      wordWrap: typeof v.wordWrap === "boolean" ? v.wordWrap : CP_DEFAULTS.wordWrap,
      autoCheck: typeof v.autoCheck === "boolean" ? v.autoCheck : CP_DEFAULTS.autoCheck,
      languageMode: v.languageMode === "light" ? "light" : CP_DEFAULTS.languageMode,
      verticalTabs: typeof v.verticalTabs === "boolean" ? v.verticalTabs : CP_DEFAULTS.verticalTabs,
      statusShowCharStats:
        typeof v.statusShowCharStats === "boolean" ? v.statusShowCharStats : CP_DEFAULTS.statusShowCharStats,
      statusShowEncoding:
        typeof v.statusShowEncoding === "boolean" ? v.statusShowEncoding : CP_DEFAULTS.statusShowEncoding,
      statusShowLangVersion:
        typeof v.statusShowLangVersion === "boolean" ? v.statusShowLangVersion : CP_DEFAULTS.statusShowLangVersion,
      // 快捷键接管总开关：只认布尔值，缺失/损坏一律回默认（开启）
      keymap: typeof v.keymap === "boolean" ? v.keymap : CP_DEFAULTS.keymap,
      editorFontSize: Math.min(
        24,
        Math.max(10, Math.round(Number(v.editorFontSize) || CP_DEFAULTS.editorFontSize)),
      ),
      templates: { ...CP_DEFAULTS.templates, ...(v.templates || {}) },
    };
  } catch {
    return { ...CP_DEFAULTS, templates: { ...CP_DEFAULTS.templates } };
  }
}

export function saveCpSettings(patch, store = storage()) {
  const prev = loadCpSettings(store);
  const next = {
    ...prev,
    ...patch,
    ...(patch.timeoutSec != null
      ? { timeoutSec: Math.min(120, Math.max(1, Number(patch.timeoutSec) || prev.timeoutSec)) }
      : {}),
    ...(patch.editorFontSize != null
      ? { editorFontSize: Math.min(24, Math.max(10, Math.round(Number(patch.editorFontSize) || prev.editorFontSize))) }
      : {}),
    templates: { ...prev.templates, ...(patch.templates || {}) },
  };
  Object.assign(next, compilePreferences(next));
  try {
    store?.setItem(CP_SETTINGS_KEY, JSON.stringify(next));
  } catch {}
  return next;
}

export function draftKey(problemCode, lang) {
  return `ysc-cp-draft-${problemCode}-${lang}`;
}

export function loadDraft(problemCode, lang, store = storage()) {
  try {
    return store?.getItem(draftKey(problemCode, lang));
  } catch {
    return null;
  }
}

/** 写草稿。返回 false = 存储失败(配额满/隐私模式),调用方据此给真实反馈
 *  (Ctrl+S 不再无条件弹「已保存」—— 编译-10)。 */
export function saveDraft(problemCode, lang, code, store = storage()) {
  try {
    store?.setItem(draftKey(problemCode, lang), code);
    return true;
  } catch {
    return false;
  }
}

export function clearDraft(problemCode, lang, store = storage()) {
  try {
    store?.removeItem(draftKey(problemCode, lang));
  } catch {}
}
