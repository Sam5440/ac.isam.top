'use client';

import * as React from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

import { cn } from '@/lib/utils';

const SelectContext = React.createContext(null);

function collectLabels(children, map) {
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;
    if (child.props?.value !== undefined && child.type === SelectItem) {
      const text = typeof child.props.children === 'string' ? child.props.children : String(child.props.value);
      map.set(child.props.value, text);
    }
    if (child.props?.children) collectLabels(child.props.children, map);
  });
}

function Select({ value, onValueChange, children }) {
  const [open, setOpen] = React.useState(false);
  const triggerRef = React.useRef(null);
  const contentRef = React.useRef(null);

  const labels = React.useMemo(() => {
    const map = new Map();
    collectLabels(children, map);
    return map;
  }, [children]);

  React.useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (e) => {
      if (triggerRef.current?.contains(e.target) || contentRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  const ctx = React.useMemo(
    () => ({
      value,
      open,
      setOpen,
      onSelect: (next) => {
        onValueChange?.(next);
        setOpen(false);
        triggerRef.current?.focus();
      },
      triggerRef,
      contentRef,
      labels,
    }),
    [value, open, onValueChange, labels],
  );

  return <SelectContext.Provider value={ctx}>{children}</SelectContext.Provider>;
}

function SelectTrigger({ className, children, ...props }) {
  const ctx = React.useContext(SelectContext);
  return (
    <button
      ref={ctx.triggerRef}
      type="button"
      role="combobox"
      aria-expanded={ctx.open}
      aria-haspopup="listbox"
      onClick={() => ctx.setOpen((v) => !v)}
      className={cn(
        'border-input bg-background text-foreground ring-offset-background placeholder:text-muted-foreground focus-visible:ring-ring inline-flex h-8 items-center justify-between gap-1.5 rounded-md border px-2.5 py-1 text-xs shadow-xs transition-colors hover:bg-accent/50 focus-visible:ring-1 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    >
      {children}
      <ChevronDown className="size-3.5 shrink-0 opacity-60" />
    </button>
  );
}

function SelectValue({ placeholder = '' }) {
  const ctx = React.useContext(SelectContext);
  const label = ctx.labels.get(ctx.value);
  return <span className="truncate">{label ?? ctx.value ?? placeholder}</span>;
}

function SelectContent({ className, children }) {
  const ctx = React.useContext(SelectContext);
  const [pos, setPos] = React.useState(null);

  React.useLayoutEffect(() => {
    if (!ctx.open || !ctx.triggerRef.current || typeof window === 'undefined') {
      setPos(null);
      return;
    }
    const update = () => {
      const rect = ctx.triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const fs = document.fullscreenElement?.getBoundingClientRect();
      const ox = fs ? fs.left : 0;
      const oy = fs ? fs.top : 0;
      const vw = fs ? fs.width : window.innerWidth;
      const vh = fs ? fs.height : window.innerHeight;
      const minWidth = Math.max(rect.width, 108);
      const estHeight = 140;
      const left = Math.min(Math.max(4, rect.left - ox), Math.max(4, vw - minWidth - 4));
      const openUp = rect.bottom - oy + estHeight > vh && rect.top - oy > estHeight;
      const top = openUp ? Math.max(4, rect.top - oy - estHeight - 4) : rect.bottom - oy + 4;
      setPos({ left: Math.round(left), top: Math.round(top), minWidth: Math.round(minWidth) });
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [ctx.open, ctx.triggerRef]);

  if (!ctx.open) return null;

  const host = typeof document !== 'undefined' ? document.fullscreenElement || document.body : null;
  if (!host) return null;

  return createPortal(
    <div
      ref={ctx.contentRef}
      role="listbox"
      className={cn(
        'bg-popover text-popover-foreground z-[95] overflow-hidden rounded-md border p-1 shadow-md',
        className,
      )}
      style={{
        position: 'fixed',
        left: pos?.left ?? -9999,
        top: pos?.top ?? -9999,
        minWidth: pos?.minWidth ?? 108,
      }}
    >
      {children}
    </div>,
    host,
  );
}

function SelectItem({ value, children, className }) {
  const ctx = React.useContext(SelectContext);
  const selected = ctx.value === value;
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      onClick={() => ctx.onSelect(value)}
      className={cn(
        'hover:bg-accent hover:text-accent-foreground relative flex w-full cursor-pointer items-center gap-2 rounded-sm py-1 pr-6 pl-2 text-left text-xs whitespace-nowrap transition-colors outline-none select-none',
        selected && 'bg-accent/70 font-medium',
        className,
      )}
    >
      <span className="truncate">{children}</span>
      {selected && <Check className="text-primary absolute right-1.5 size-3.5 shrink-0" />}
    </button>
  );
}

export { Select, SelectContent, SelectItem, SelectTrigger, SelectValue };
