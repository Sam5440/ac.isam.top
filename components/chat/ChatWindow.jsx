'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Grip, Maximize2, Minimize2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';

const geometryKey = 'stmt-chat-float-v1';

function initialFrame() {
  try {
    const frame = JSON.parse(localStorage.getItem(geometryKey));
    if ([frame.x, frame.y, frame.w, frame.h].every(Number.isFinite)) return frame;
  } catch {}
  return { w: 620, h: 696 };
}

function viewport() {
  const view = window.visualViewport;
  return { width: view?.width || innerWidth, height: view?.height || innerHeight, x: view?.offsetLeft || 0, y: view?.offsetTop || 0 };
}

function fit(frame, screen, expanded) {
  const compact = screen.width < 768 || screen.height < 420;
  const margin = compact ? 7 : 16;
  const maxWidth = screen.width - 2 * margin;
  const maxHeight = screen.height - 2 * margin;
  const fill = expanded || compact;
  const w = fill ? maxWidth : Math.min(maxWidth, Math.max(400, frame.w));
  const h = fill ? maxHeight : Math.min(maxHeight, Math.max(400, frame.h));
  const x = fill ? margin : Math.max(margin, Math.min(frame.x ?? (screen.width - w) / 2, screen.width - w - margin));
  const y = fill ? margin : Math.max(margin, Math.min(frame.y ?? (screen.height - h) / 2, screen.height - h - margin));
  return { w, h, x, y, compact };
}

export function IconButton({ label, icon: Icon, className = '', ...props }) {
  return <Button type="button" title={label} aria-label={label} variant="ghost" size="icon" className={`text-muted-foreground size-8 shrink-0 rounded-lg ${className}`} {...props}><Icon /></Button>;
}

function Popup({ children, onClose, label }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const previous = document.activeElement;
    (ref.current.querySelector('[data-initial-focus]') || ref.current).focus({ preventScroll: true });
    return () => previous?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="absolute inset-0 z-20 grid place-items-center overflow-hidden bg-black/20 p-2 sm:p-4" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section role="dialog" aria-label={label} tabIndex={-1} ref={ref} className={`bg-popover text-popover-foreground flex max-h-full min-h-0 w-full flex-col overflow-hidden rounded-2xl border shadow-xl outline-none ${label === '运行代码' ? 'max-w-3xl' : 'max-w-[420px]'}`}>
        {label !== '运行代码' && <div className="flex shrink-0 items-center justify-between border-b py-2 pr-2 pl-4"><h3 className="text-sm font-semibold">{label}</h3><IconButton label="返回对话" icon={X} onClick={onClose} /></div>}
        {children}
      </section>
    </div>
  );
}

export default function ChatWindow({ children, header, popup, label, dismiss, onClose }) {
  const dialog = useRef(null);
  const drag = useRef(null);
  const [frame, setFrame] = useState(initialFrame);
  const [screen, setScreen] = useState(viewport);
  const [expanded, setExpanded] = useState(false);
  const { w, h, x, y, compact } = fit(frame, screen, expanded);
  const movable = !compact && !expanded;

  useLayoutEffect(() => {
    const element = dialog.current;
    element.showModal();
    const sync = () => setScreen(viewport());
    const visual = window.visualViewport;
    window.addEventListener('resize', sync);
    visual?.addEventListener('resize', sync);
    visual?.addEventListener('scroll', sync);
    return () => {
      element.close();
      window.removeEventListener('resize', sync);
      visual?.removeEventListener('resize', sync);
      visual?.removeEventListener('scroll', sync);
    };
  }, []);

  function pointerHandlers(resize) {
    if (!movable) return {};
    return {
      onPointerDown(event) {
        if (!event.isPrimary || event.button !== 0 || event.target.closest('button,a')) return;
        drag.current = { x, y, w, h, startX: event.clientX, startY: event.clientY };
        event.currentTarget.setPointerCapture(event.pointerId);
      },
      onPointerMove(event) {
        const start = drag.current;
        if (!start || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const dx = event.clientX - start.startX;
        const dy = event.clientY - start.startY;
        const next = resize
          ? { x, y, w: Math.min(screen.width - x - 16, start.w + dx), h: Math.min(screen.height - y - 16, start.h + dy) }
          : { w, h, x: start.x + dx, y: start.y + dy };
        setFrame(fit(next, screen, false));
      },
      onLostPointerCapture() {
        drag.current = null;
        try { localStorage.setItem(geometryKey, JSON.stringify({ w, h, x, y })); } catch {}
      },
    };
  }

  return createPortal(
    <dialog ref={dialog} role="dialog" aria-label="AI 对话" onCancel={(event) => { event.preventDefault(); popup ? dismiss() : onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) popup ? dismiss() : onClose(); }}
      className="chat-panel-anim bg-card text-card-foreground fixed m-0 max-h-none max-w-none overflow-hidden rounded-2xl border p-0 shadow-2xl backdrop:bg-black/30"
      style={{ left: x + screen.x, top: y + screen.y, width: w, height: h }}>
      <div className="@container flex h-full min-h-0 flex-col" inert={!!popup}>
        <div {...pointerHandlers(false)} className={`flex shrink-0 items-center gap-0.5 border-b p-2 select-none @sm:gap-1 @sm:px-3 ${movable ? 'cursor-move touch-none' : ''}`}>
          {header}
          {!compact && <IconButton label={expanded ? '还原窗口' : '放大窗口'} icon={expanded ? Minimize2 : Maximize2} onClick={() => setExpanded(!expanded)} />}
          <IconButton label="关闭" icon={X} onClick={onClose} />
        </div>
        {children}
        {movable && <div {...pointerHandlers(true)} title="拖拽调整大小" className="text-muted-foreground/50 absolute right-0 bottom-0 cursor-nwse-resize touch-none p-0.5"><Grip className="size-3" /></div>}
      </div>
      {popup && <Popup label={label} onClose={dismiss} key={label}>{popup}</Popup>}
    </dialog>, document.fullscreenElement || document.body,
  );
}
