import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BLOCKED_SHORTCUTS,
  IDE_SHORTCUTS,
  allowedIn,
  comboOf,
  eventKey,
  focusScope,
  formatCombo,
  formatComboList,
  matchShortcut,
  primaryCombo,
} from '../lib/ide-keymap.mjs';

/** 造一个最小 KeyboardEvent 形状（只包含 comboOf 读的字段）。 */
const ev = (key, { code, meta = false, ctrl = false, alt = false, shift = false } = {}) => ({
  key,
  code,
  metaKey: meta,
  ctrlKey: ctrl,
  altKey: alt,
  shiftKey: shift,
});

test('eventKey: 字母 / 数字 / 功能键 / 标点都按物理键归一', () => {
  assert.equal(eventKey(ev('e', { code: 'KeyE' })), 'e');
  assert.equal(eventKey(ev('E', { code: 'KeyE' })), 'e');
  assert.equal(eventKey(ev('7', { code: 'Digit7' })), '7');
  assert.equal(eventKey(ev('F5', { code: 'F5' })), 'f5');
  assert.equal(eventKey(ev('`', { code: 'Backquote' })), '`');
  assert.equal(eventKey(ev(' ', { code: 'Space' })), 'space');
  assert.equal(eventKey(ev('ArrowRight', { code: 'ArrowRight' })), 'right');
  // Shift+/ 在 US 布局里 key 是 '?'，必须靠 code 还原成 '/'
  assert.equal(eventKey(ev('?', { code: 'Slash', shift: true })), '/');
});

test('comboOf: macOS 的 meta 记作 mod、ctrl 记作 ctrl', () => {
  assert.equal(comboOf(ev('e', { code: 'KeyE', meta: true, shift: true }), 'mac'), 'mod+shift+e');
  assert.equal(comboOf(ev('w', { code: 'KeyW', ctrl: true }), 'mac'), 'ctrl+w');
  assert.equal(comboOf(ev('`', { code: 'Backquote', meta: true }), 'mac'), 'mod+`');
});

test('comboOf: Windows 的 ctrl 记作 mod、meta 记作 meta', () => {
  assert.equal(comboOf(ev('e', { code: 'KeyE', ctrl: true, shift: true }), 'win'), 'mod+shift+e');
  assert.equal(comboOf(ev('w', { code: 'KeyW', alt: true }), 'win'), 'alt+w');
});

test('matchShortcut: ⌘⇧E / Ctrl+Shift+E 都命中 focusFiles', () => {
  const mac = matchShortcut(ev('E', { code: 'KeyE', meta: true, shift: true }), { platform: 'mac', scope: 'ide' });
  assert.equal(mac?.id, 'focusFiles');
  const win = matchShortcut(ev('E', { code: 'KeyE', ctrl: true, shift: true }), { platform: 'win', scope: 'ide' });
  assert.equal(win?.id, 'focusFiles');
  assert.equal(mac.combo, 'mod+shift+e');
});

test('matchShortcut: 关闭标签在两个平台各有安全键', () => {
  assert.equal(
    matchShortcut(ev('w', { code: 'KeyW', ctrl: true }), { platform: 'mac', scope: 'ide' })?.id,
    'closeTab',
  );
  assert.equal(matchShortcut(ev('w', { code: 'KeyW', alt: true }), { platform: 'win', scope: 'ide' })?.id, 'closeTab');
});

test('matchShortcut: 运行在 Windows 上主键是 Ctrl+Alt+Enter', () => {
  const win = matchShortcut(ev('Enter', { code: 'Enter', ctrl: true, alt: true }), { platform: 'win', scope: 'editor' });
  assert.equal(win?.id, 'run');
  const macF5 = matchShortcut(ev('F5', { code: 'F5' }), { platform: 'mac', scope: 'editor' });
  assert.equal(macF5?.id, 'run');
});

test('matchShortcut: 帮助用 ⌘⇧/（Shift 打出来是 ? 也要命中）', () => {
  const hit = matchShortcut(ev('?', { code: 'Slash', meta: true, shift: true }), { platform: 'mac', scope: 'ide' });
  assert.equal(hit?.id, 'help');
});

test('作用域：普通输入框只放行 save / help', () => {
  const save = matchShortcut(ev('s', { code: 'KeyS', meta: true }), { platform: 'mac', scope: 'input' });
  assert.equal(save?.id, 'save');
  const help = matchShortcut(ev('?', { code: 'Slash', meta: true, shift: true }), { platform: 'mac', scope: 'input' });
  assert.equal(help?.id, 'help');
  // ⌘B / ⌘P / ⌘J 在输入框里必须放行给输入法
  assert.equal(matchShortcut(ev('b', { code: 'KeyB', meta: true }), { platform: 'mac', scope: 'input' }), null);
  assert.equal(matchShortcut(ev('p', { code: 'KeyP', meta: true }), { platform: 'mac', scope: 'input' }), null);
  assert.equal(matchShortcut(ev('j', { code: 'KeyJ', meta: true }), { platform: 'mac', scope: 'input' }), null);
});

test('作用域：终端里只放行 save / help，Ctrl+C 留给 SIGINT', () => {
  assert.equal(matchShortcut(ev('s', { code: 'KeyS', meta: true }), { platform: 'mac', scope: 'terminal' })?.id, 'save');
  assert.equal(matchShortcut(ev('c', { code: 'KeyC', ctrl: true }), { platform: 'mac', scope: 'terminal' }), null);
  assert.equal(matchShortcut(ev('b', { code: 'KeyB', meta: true }), { platform: 'mac', scope: 'terminal' }), null);
});

test('作用域：editor / ide 放行视图类快捷键，none 一律不匹配', () => {
  for (const scope of ['ide', 'editor']) {
    assert.equal(matchShortcut(ev('b', { code: 'KeyB', meta: true }), { platform: 'mac', scope })?.id, 'leftBar');
  }
  assert.equal(matchShortcut(ev('b', { code: 'KeyB', meta: true }), { platform: 'mac', scope: 'none' }), null);
});

test('运行类快捷键不允许在普通输入框触发', () => {
  assert.equal(matchShortcut(ev('F5', { code: 'F5' }), { platform: 'mac', scope: 'input' }), null);
  const run = IDE_SHORTCUTS.find((s) => s.id === 'run');
  assert.deepEqual(run.allowIn, ['ide', 'editor']);
});

test('allowedIn: 未声明时默认 ide + editor', () => {
  assert.equal(allowedIn({}, 'ide'), true);
  assert.equal(allowedIn({}, 'editor'), true);
  assert.equal(allowedIn({}, 'input'), false);
  assert.equal(allowedIn({ allowIn: ['ide', 'editor', 'input'] }, 'input'), true);
});

test('focusScope: 各类焦点的归类', () => {
  assert.equal(focusScope({ inIde: false }), 'none');
  assert.equal(focusScope({ inIde: true }), 'ide');
  assert.equal(focusScope({ inIde: true, inMonaco: true }), 'editor');
  assert.equal(focusScope({ inIde: true, inTerminal: true }), 'terminal');
  assert.equal(focusScope({ inIde: true, tagName: 'textarea' }), 'input');
  assert.equal(focusScope({ inIde: true, tagName: 'div', isContentEditable: true }), 'input');
  // Monaco 的隐藏 textarea 必须算 editor，不能算 input
  assert.equal(focusScope({ inIde: true, tagName: 'TEXTAREA', inMonaco: true }), 'editor');
});

test('formatCombo: macOS 用符号、Windows 用文字', () => {
  assert.equal(formatCombo('mod+shift+e', 'mac'), '⌘⇧E');
  assert.equal(formatCombo('ctrl+alt+right', 'mac'), '⌃⌥→');
  assert.equal(formatCombo('mod+alt+=', 'mac'), '⌘⌥=');
  assert.equal(formatCombo('mod+shift+e', 'win'), 'Ctrl+Shift+E');
  assert.equal(formatCombo('ctrl+alt+enter', 'win'), 'Ctrl+Alt+Enter');
  assert.equal(formatCombo('f5', 'win'), 'F5');
  assert.equal(formatCombo('mod+`', 'mac'), '⌘`');
});

test('formatComboList: 一段文本里的多个绑定分别格式化', () => {
  assert.equal(formatComboList('mod+= / mod+- / mod+0', 'mac'), '⌘= / ⌘- / ⌘0');
  assert.equal(formatComboList('mod+1 … mod+9', 'mac'), '⌘1 … ⌘9');
  assert.equal(formatComboList('f5 / shift+f5', 'win'), 'F5 / Shift+F5');
  assert.equal(formatComboList('ctrl+tab', 'win'), 'Ctrl+Tab');
});

test('primaryCombo: 取第一组绑定，且每条快捷键至少有一个绑定', () => {
  for (const s of IDE_SHORTCUTS) {
    assert.ok(s.id && s.group && s.label, `条目字段不全：${JSON.stringify(s)}`);
    assert.ok(Array.isArray(s.mac) && s.mac.length, `${s.id} 缺 mac 绑定`);
    assert.ok(Array.isArray(s.win) && s.win.length, `${s.id} 缺 win 绑定`);
    assert.ok(primaryCombo(s, 'mac'));
    assert.ok(primaryCombo(s, 'win'));
  }
  assert.equal(primaryCombo({ mac: ['alt+n', 'mod+n'] }, 'mac'), 'alt+n');
});

test('注册表 id 唯一、分组合法', () => {
  const ids = IDE_SHORTCUTS.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length, 'id 必须唯一');
  const groups = new Set(['file', 'view', 'run', 'help']);
  for (const s of IDE_SHORTCUTS) assert.ok(groups.has(s.group), `未知分组：${s.group}`);
});

test('浏览器保留键表非空且带说明', () => {
  assert.ok(BLOCKED_SHORTCUTS.length >= 8);
  for (const b of BLOCKED_SHORTCUTS) {
    assert.ok(b.keys && b.label && b.note);
  }
});
