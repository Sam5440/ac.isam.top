/**
 * IDE 快捷键的注册表与匹配（纯逻辑，node --test 可直接覆盖）。
 *
 * 为什么单开一个模块：IDE 现在有三个入口（/ide 独立工作台、题目页内嵌 IDE、
 * 模拟赛编译器分栏），快捷键必须**同一份定义**、**同一套作用域规则**，否则
 * 三处行为会慢慢漂移。这里只做纯计算，DOM 事实由 components/ide/useIdeShortcuts.js
 * 采集后传进来（{ scope }），因此可以在单测里穷举各种焦点状态。
 *
 * 三条硬规则（改这里之前先读）：
 *  1. `allowIn` 决定某焦点状态下能不能触发。默认 ['ide','editor']：
 *     - ide       焦点在 IDE 容器内的普通元素（按钮、文件树、空白处）
 *     - editor    焦点在 Monaco（编辑区）
 *     - input     普通输入框 / textarea / contenteditable（聊天、重命名、样例）
 *     - terminal  集成终端（Ctrl+C 必须是 SIGINT，不能被抢）
 *     只有显式声明 'input' / 'terminal' 的快捷键（保存、帮助）才会在这两种状态下触发。
 *  2. 注册表**不包含**编辑类键（撤销、查找、注释、移动行…）——那些由 Monaco 自己
 *     绑定，页面级再写一份必然打架。
 *  3. 浏览器进程保留的键（⌘W / ⌘N / ⌘T / ⌃Tab / ⌘1–9 …）写进 BLOCKED_SHORTCUTS，
 *     只用于帮助面板展示，不参与匹配：它们在浏览器进程就被消费，网页拿不到。
 *     对应功能一律另给安全键位（见各条目的第二个绑定）。
 */

/** 帮助面板分组顺序与标题。 */
export const SHORTCUT_GROUPS = [
  { id: 'file', label: '文件与标签' },
  { id: 'view', label: '视图' },
  { id: 'run', label: '运行' },
  { id: 'help', label: '帮助' },
];

const IDE_EDITOR = ['ide', 'editor'];
const ALWAYS = ['ide', 'editor', 'input', 'terminal'];

/**
 * 注册表。`mac` / `win` 是**同一动作的多组绑定**（第一个用于帮助面板展示）。
 * 尽量保留 VS Code 原键，但凡是浏览器会抢先消费的，都在后面追加一个安全键——
 * 两个都注册，按得响哪个由浏览器决定，帮助面板会标注「部分浏览器无效」。
 */
export const IDE_SHORTCUTS = [
  /* ---------- 文件与标签 ---------- */
  {
    id: 'save',
    group: 'file',
    label: '保存当前文件',
    mac: ['mod+s'],
    win: ['mod+s'],
    allowIn: ALWAYS,
  },
  {
    id: 'quickOpen',
    group: 'file',
    label: '快速打开文件',
    mac: ['mod+p'],
    win: ['mod+p'],
  },
  {
    id: 'saveAs',
    group: 'file',
    label: '下载当前文件（另存为）',
    mac: ['mod+shift+s', 'alt+shift+s'],
    win: ['mod+shift+s', 'alt+shift+s'],
    note: '⇧⌘S 在部分浏览器是「网页另存为」，无效时按 ⌥⇧S / Alt+Shift+S。',
  },
  {
    id: 'newFile',
    group: 'file',
    label: '新建文件',
    mac: ['alt+n', 'mod+n'],
    win: ['alt+n', 'mod+n'],
    note: '⌘/Ctrl+N 会在多数浏览器新建窗口，网页拦不住；请用 Alt+N。',
  },
  {
    id: 'newFolder',
    group: 'file',
    label: '新建文件夹',
    mac: ['alt+shift+n', 'mod+shift+n'],
    win: ['alt+shift+n', 'mod+shift+n'],
    note: '⇧⌘N 在 Chrome 是隐身窗口，请用 Alt+Shift+N。',
  },
  {
    id: 'openFile',
    group: 'file',
    label: '上传 / 打开本地文件',
    mac: ['alt+o', 'mod+o'],
    win: ['alt+o', 'mod+o'],
    note: '⌘/Ctrl+O 会被浏览器用来打开本地文件，Alt+O 更可靠。',
  },
  {
    id: 'closeTab',
    group: 'file',
    label: '关闭当前标签',
    mac: ['ctrl+w', 'mod+w'],
    win: ['alt+w', 'mod+w'],
    note: '⌘/Ctrl+W 会被浏览器用来关标签页，macOS 用 ⌃W、Windows 用 Alt+W。',
  },
  {
    id: 'closeOthers',
    group: 'file',
    label: '关闭其他标签',
    mac: ['ctrl+alt+w'],
    win: ['alt+shift+w'],
  },
  {
    id: 'nextTab',
    group: 'file',
    label: '下一个标签',
    mac: ['ctrl+alt+right'],
    win: ['mod+alt+right'],
  },
  {
    id: 'prevTab',
    group: 'file',
    label: '上一个标签',
    mac: ['ctrl+alt+left'],
    win: ['mod+alt+left'],
  },
  {
    id: 'pinTab',
    group: 'file',
    label: '置顶 / 取消置顶当前标签',
    mac: ['alt+p'],
    win: ['alt+p'],
  },

  /* ---------- 视图 ---------- */
  {
    id: 'leftBar',
    group: 'view',
    label: '开合左侧栏',
    mac: ['mod+b'],
    win: ['mod+b'],
  },
  {
    id: 'rightBar',
    group: 'view',
    label: '开合右侧栏',
    mac: ['mod+alt+b'],
    win: ['mod+alt+b'],
  },
  {
    id: 'terminal',
    group: 'view',
    label: '切换终端',
    mac: ['mod+`', 'mod+j'],
    win: ['mod+`', 'mod+j'],
    note: 'Windows 的 Ctrl+J 可能被浏览器「下载」占用，⌘/Ctrl+` 始终可用。',
  },
  {
    id: 'focusFiles',
    group: 'view',
    label: '显示文件树',
    mac: ['mod+shift+e'],
    win: ['mod+shift+e'],
  },
  {
    id: 'samples',
    group: 'view',
    label: '显示样例 / 测试面板',
    mac: ['mod+shift+m'],
    win: ['mod+shift+m'],
  },
  {
    id: 'outline',
    group: 'view',
    label: '显示代码结构（大纲）',
    mac: ['mod+alt+o'],
    win: ['mod+alt+o'],
  },
  {
    id: 'ideSettings',
    group: 'view',
    label: '打开 IDE 设置',
    mac: ['mod+alt+,'],
    win: ['mod+alt+,'],
  },
  {
    id: 'toggleWrap',
    group: 'view',
    label: '切换自动换行',
    mac: ['alt+z'],
    win: ['alt+z'],
  },
  {
    id: 'zoomIn',
    group: 'view',
    label: '放大编辑器字号',
    mac: ['mod+alt+='],
    win: ['mod+alt+='],
    note: '⌘/Ctrl+= 是浏览器页面缩放，改用 ⌥⌘= / Ctrl+Alt+=。',
  },
  {
    id: 'zoomOut',
    group: 'view',
    label: '缩小编辑器字号',
    mac: ['mod+alt+-'],
    win: ['mod+alt+-'],
  },
  {
    id: 'zoomReset',
    group: 'view',
    label: '重置编辑器字号',
    mac: ['mod+alt+0'],
    win: ['mod+alt+0'],
  },
  {
    id: 'fullscreen',
    group: 'view',
    label: '全屏（隐藏浏览器界面）',
    mac: ['f11', 'ctrl+alt+f'],
    win: ['f11', 'ctrl+alt+f'],
    note: '部分系统会先用 F11（macOS 显示桌面 / Windows 浏览器全屏），备用 ⌃⌥F。',
  },

  /* ---------- 运行 ---------- */
  {
    id: 'run',
    group: 'run',
    label: '运行当前文件',
    mac: ['f5', 'ctrl+alt+enter'],
    win: ['mod+alt+enter', 'f5'],
    note: 'Windows 的 F5 是刷新页面，请用 Ctrl+Alt+Enter。',
    allowIn: IDE_EDITOR,
  },
  {
    id: 'stop',
    group: 'run',
    label: '停止运行',
    mac: ['ctrl+alt+backspace', 'shift+f5'],
    win: ['mod+alt+backspace'],
    note: 'Windows 的 Shift+F5 是强制刷新。',
    allowIn: IDE_EDITOR,
  },
  {
    id: 'runAllSamples',
    group: 'run',
    label: '运行全部样例',
    mac: ['mod+enter'],
    win: ['mod+enter'],
  },

  /* ---------- 帮助 ---------- */
  {
    id: 'help',
    group: 'help',
    label: '快捷键一览',
    mac: ['mod+shift+/'],
    win: ['mod+shift+/'],
    allowIn: ALWAYS,
  },
];

/**
 * 浏览器保留、网页无法接管（浏览器进程直接消费）的键。
 * 只用于帮助面板展示与文档说明；匹配时不参与。
 */
export const BLOCKED_SHORTCUTS = [
  { keys: 'mod+w', label: '关闭标签页', note: '会关掉整个网页标签' },
  { keys: 'mod+shift+w', label: '关闭窗口', note: '会关掉浏览器窗口' },
  { keys: 'mod+t', label: '新建标签页', note: '打开空白标签' },
  { keys: 'mod+n', label: '新建窗口', note: '打开新窗口' },
  { keys: 'mod+shift+n', label: '隐身窗口 / 新建项目', note: 'Chrome 打开隐身窗口' },
  { keys: 'mod+shift+t', label: '恢复关闭的标签页', note: '浏览器行为' },
  { keys: 'ctrl+tab', label: '切换标签页', note: '切换浏览器标签' },
  { keys: 'mod+1 … mod+9', label: '跳到第 N 个标签页', note: '浏览器标签切换' },
  { keys: 'mod+comma', label: '打开设置', note: 'Chrome 打开浏览器设置' },
  { keys: 'mod+= / mod+- / mod+0', label: '页面缩放', note: '浏览器缩放整个网页' },
  { keys: 'f5 / shift+f5', label: '刷新 / 强制刷新（Windows）', note: '浏览器刷新页面' },
  { keys: 'mod+shift+i / alt+mod+i', label: '开发者工具', note: '浏览器行为' },
];

const MAC_KEYS = {
  mod: '⌘',
  shift: '⇧',
  alt: '⌥',
  ctrl: '⌃',
  enter: '↵',
  backspace: '⌫',
  left: '←',
  right: '→',
  ' ': '␣',
  space: '␣',
  '/': '/',
  ',': ',',
  '=': '=',
  '-': '-',
  '`': '`',
};

const WIN_KEYS = {
  mod: 'Ctrl',
  shift: 'Shift',
  alt: 'Alt',
  ctrl: 'Ctrl',
  enter: 'Enter',
  backspace: 'Backspace',
  left: '←',
  right: '→',
  space: 'Space',
};

/** 从 DOM KeyboardEvent 的 e.code 取「物理键」，避免 Shift 改变标点字符（? → /）。 */
const CODE_TOKENS = {
  Slash: '/',
  Comma: ',',
  Equal: '=',
  Minus: '-',
  Backquote: '`',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Period: '.',
  Space: 'space',
  Backspace: 'backspace',
  Enter: 'enter',
  Escape: 'escape',
  Tab: 'tab',
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

/**
 * 事件 → 归一化键名（小写字母 / 数字 / 标点 / 特殊键名）。
 * @param {{key?:string, code?:string}} e
 */
export function eventKey(e) {
  const code = String(e?.code || '');
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^F\d{1,2}$/.test(code)) return code.toLowerCase();
  if (CODE_TOKENS[code]) return CODE_TOKENS[code];
  const key = String(e?.key || '').toLowerCase();
  if (key === ' ' || key === 'spacebar') return 'space';
  return key;
}

/**
 * 事件 → 归一化组合键字符串（'mod+shift+e'）。
 * macOS 上 meta → mod、ctrl → ctrl；其余平台 ctrl → mod、meta → meta。
 */
export function comboOf(e, platform = 'mac') {
  const mac = platform === 'mac';
  const parts = [];
  if (mac ? e?.metaKey : e?.ctrlKey) parts.push('mod');
  if (mac ? e?.ctrlKey : e?.metaKey) parts.push(mac ? 'ctrl' : 'meta');
  if (e?.altKey) parts.push('alt');
  if (e?.shiftKey) parts.push('shift');
  parts.push(eventKey(e));
  return parts.join('+');
}

/** 该焦点状态是否允许这条快捷键。 */
export function allowedIn(shortcut, scope) {
  if (!scope || scope === 'none') return false;
  const list = shortcut?.allowIn || IDE_EDITOR;
  return list.includes(scope);
}

/**
 * 匹配一条快捷键。
 * @returns {{id:string, label:string, group:string, combo:string, note?:string}|null}
 */
export function matchShortcut(event, { platform = 'mac', scope = 'ide' } = {}) {
  if (!event || !scope || scope === 'none') return null;
  const combo = comboOf(event, platform);
  for (const s of IDE_SHORTCUTS) {
    if (!allowedIn(s, scope)) continue;
    const list = platform === 'mac' ? s.mac : s.win;
    if (Array.isArray(list) && list.includes(combo)) {
      return { id: s.id, label: s.label, group: s.group, combo, note: s.note };
    }
  }
  return null;
}

/** 组合键 → 可读标签（帮助面板与按钮提示共用）。 */
export function formatCombo(combo, platform = 'mac') {
  const mac = platform === 'mac';
  const table = mac ? MAC_KEYS : WIN_KEYS;
  const parts = String(combo || '')
    .split('+')
    .filter(Boolean)
    .map((part) => {
      if (table[part]) return table[part];
      if (part.length === 1) return mac ? part.toUpperCase() : part.toUpperCase();
      if (/^f\d+$/.test(part)) return part.toUpperCase();
      return part.charAt(0).toUpperCase() + part.slice(1);
    });
  if (!mac) return parts.join('+');
  return parts.join('');
}

/** 一段可能含多个绑定的说明文本（'mod+= / mod+-'、'mod+1 … mod+9'）→ 逐段格式化。 */
export function formatComboList(text, platform = 'mac') {
  return String(text)
    .split(/(\s*\/\s*|\s*…\s*)/)
    .map((part) => {
      if (/^\s*\/\s*$/.test(part)) return ' / ';
      if (/^\s*…\s*$/.test(part)) return ' … ';
      return formatCombo(part.trim(), platform);
    })
    .join('');
}

/** 某条快捷键在该平台的主绑定（帮助面板用第一组）。 */
export function primaryCombo(shortcut, platform = 'mac') {
  const list = platform === 'mac' ? shortcut?.mac : shortcut?.win;
  return Array.isArray(list) && list.length ? list[0] : '';
}

/** 是否为浏览器保留键（帮助面板分组用）。 */
export function isBlocked(combo) {
  return BLOCKED_SHORTCUTS.some((b) => b.keys === combo);
}

/**
 * 焦点状态归类（纯函数：DOM 事实由调用方采集）。
 * @param {{tagName?:string, isContentEditable?:boolean, inMonaco?:boolean, inTerminal?:boolean, inIde?:boolean}} f
 */
export function focusScope({ tagName = '', isContentEditable = false, inMonaco = false, inTerminal = false, inIde = false } = {}) {
  if (!inIde) return 'none';
  if (inMonaco) return 'editor';
  if (inTerminal) return 'terminal';
  const tag = String(tagName).toUpperCase();
  if (isContentEditable || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return 'input';
  return 'ide';
}
