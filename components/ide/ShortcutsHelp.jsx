'use client';

/**
 * 快捷键一览（⇧⌘/ / Ctrl+Shift+/ 打开）。
 *
 * 数据全部来自 lib/ide-keymap.mjs 的注册表，所以「文档里写的」与「实际接管的」
 * 永远不会漂移。浏览器保留键单独列在底部并标注原因——网页拿不到那些按键，
 * 与其假装支持，不如明确告诉用户该用哪个替代键。
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Keyboard, Search, X } from 'lucide-react';

import {
  BLOCKED_SHORTCUTS,
  IDE_SHORTCUTS,
  SHORTCUT_GROUPS,
  formatCombo,
  formatComboList,
} from '@/lib/ide-keymap.mjs';

const combosOf = (shortcut, platform) => {
  const list = platform === 'mac' ? shortcut.mac : shortcut.win;
  return Array.isArray(list) ? list : [];
};

export default function ShortcutsHelp({ open, onClose, platform = 'mac', enabled = true }) {
  const [query, setQuery] = useState('');
  const inputRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    setQuery('');
    const t = setTimeout(() => inputRef.current?.focus(), 30);
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose?.();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      clearTimeout(t);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open, onClose]);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const match = (s) => {
      if (!q) return true;
      const combos = combosOf(s, platform).map((c) => formatCombo(c, platform).toLowerCase());
      return s.label.toLowerCase().includes(q) || combos.some((c) => c.includes(q)) || s.id.includes(q);
    };
    return SHORTCUT_GROUPS.map((g) => ({
      ...g,
      items: IDE_SHORTCUTS.filter((s) => s.group === g.id && match(s)),
    })).filter((g) => g.items.length);
  }, [query, platform]);

  if (!open || typeof document === 'undefined') return null;

  const total = IDE_SHORTCUTS.length;
  const shown = groups.reduce((n, g) => n + g.items.length, 0);

  // 必须挂到 body / 全屏元素：题目页内嵌 IDE 与模拟赛编译器分栏都渲染在
  // .compiler-box（transform + backdrop-filter 建立新的 containing block）里，
  // 直接 fixed 只会相对面板定位，浮层只能盖住半屏。
  const portalRoot = document.fullscreenElement || document.body;

  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex items-start justify-center bg-black/55 p-4 pt-[8vh] backdrop-blur-[2px]"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ide-shortcuts-title"
        className="bg-card text-card-foreground flex max-h-[78dvh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border shadow-2xl"
        style={{ borderColor: 'var(--vsc-border, currentColor)' }}
      >
        <div className="flex items-start justify-between gap-3 border-b px-5 py-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="bg-primary/15 text-primary inline-flex size-6 items-center justify-center rounded-md">
                <Keyboard className="size-3.5" />
              </span>
              <h2 id="ide-shortcuts-title" className="text-[15px] font-semibold tracking-tight">
                键盘快捷键
              </h2>
              <span className="text-muted-foreground text-[11px]">
                {shown === total ? `共 ${total} 项` : `${shown} / ${total} 项`}
              </span>
            </div>
            <p className="text-muted-foreground text-xs">
              仅当焦点在 IDE 内生效；输入框与终端里只保留「保存」和「快捷键一览」。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭快捷键一览"
            className="text-muted-foreground hover:bg-accent hover:text-foreground grid size-7 shrink-0 place-items-center rounded-md transition-colors"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="border-b px-5 py-3">
          <label className="bg-background focus-within:ring-ring flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm focus-within:ring-1">
            <Search className="text-muted-foreground size-3.5 shrink-0" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索功能或按键，如「终端」或「⌘B」"
              aria-label="搜索快捷键"
              spellCheck={false}
              className="min-w-0 flex-1 bg-transparent outline-none"
            />
          </label>
          {!enabled && (
            <p className="text-destructive mt-2 flex items-start gap-1.5 text-xs">
              <AlertTriangle className="mt-px size-3.5 shrink-0" />
              快捷键接管已在设置中关闭（设置 → 编程 → 快捷键），下表仅作参考。
            </p>
          )}
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {groups.map((g) => (
            <section key={g.id} aria-label={g.label}>
              <h3 className="text-muted-foreground mb-1.5 text-[11px] font-medium tracking-wide uppercase">{g.label}</h3>
              <ul className="divide-y rounded-md border">
                {g.items.map((s) => {
                  const combos = combosOf(s, platform);
                  return (
                    <li key={s.id} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px]">{s.label}</div>
                        {s.note && <div className="text-muted-foreground mt-0.5 text-[11px] leading-relaxed">{s.note}</div>}
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                        {combos.map((c, i) => (
                          <kbd
                            key={c}
                            className={`rounded border px-1.5 py-0.5 font-mono text-[11px] ${i === 0 ? '' : 'opacity-55'}`}
                            title={i === 0 ? '主键位' : '备用键位（主键可能被浏览器占用）'}
                          >
                            {formatCombo(c, platform)}
                          </kbd>
                        ))}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}

          {!groups.length && <p className="text-muted-foreground py-6 text-center text-sm">没有匹配的快捷键</p>}

          <section aria-label="浏览器保留的快捷键">
            <h3 className="text-muted-foreground mb-1.5 flex items-center gap-1.5 text-[11px] font-medium tracking-wide uppercase">
              <AlertTriangle className="size-3" /> 浏览器保留，网页无法接管
            </h3>
            <ul className="divide-y rounded-md border border-dashed">
              {BLOCKED_SHORTCUTS.map((b) => (
                <li key={b.keys} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 opacity-70">
                  <div className="min-w-0">
                    <div className="text-[13px]">{b.label}</div>
                    <div className="text-muted-foreground text-[11px]">{b.note}</div>
                  </div>
                  <kbd className="rounded border border-dashed px-1.5 py-0.5 font-mono text-[11px]">
                    {formatComboList(b.keys, platform)}
                  </kbd>
                </li>
              ))}
            </ul>
          </section>

          <p className="text-muted-foreground text-[11px] leading-relaxed">
            编辑区内的撤销、查找、注释、移动行、多光标、格式化等由编辑器自身提供，不在上表重复。
          </p>
        </div>
      </div>
    </div>,
    portalRoot,
  );
}
