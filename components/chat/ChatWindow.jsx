'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Maximize2, Minimize2, PanelLeft, PanelLeftClose, PanelRight, PanelRightClose, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  CHAT_RESIZE_CORNERS,
  CHAT_RESIZE_EDGES,
  CHAT_WINDOW_DEFAULT,
  CHAT_WINDOW_STORAGE_KEY,
  adjustFrameForSidebar,
  chatWindowZIndex,
  fitChatFrame,
  moveChatFrame,
  parseChatFrame,
  resizeChatFrame,
} from '@/lib/chat-window.mjs';

const CORNER_BOX_CLASS = {
  nw: 'top-0 left-0',
  ne: 'top-0 right-0',
  sw: 'bottom-0 left-0',
  se: 'bottom-0 right-0',
};

const CORNER_ARC_CLASS = {
  nw: 'top-1 left-1 rounded-tl-[11px] border-t-2 border-l-2',
  ne: 'top-1 right-1 rounded-tr-[11px] border-t-2 border-r-2',
  sw: 'bottom-1 left-1 rounded-bl-[11px] border-b-2 border-l-2',
  se: 'bottom-1 right-1 rounded-br-[11px] border-b-2 border-r-2',
};

const EDGE_BOX_CLASS = {
  n: 'top-0 right-4 left-4 h-1.5',
  e: 'top-4 right-0 bottom-4 w-1.5',
  s: 'right-4 bottom-0 left-4 h-1.5',
  w: 'top-4 bottom-4 left-0 w-1.5',
};

const EDGE_LINE_CLASS = {
  n: 'top-0 left-1/2 h-0.5 w-10 -translate-x-1/2 rounded-full',
  e: 'top-1/2 right-0 h-10 w-0.5 -translate-y-1/2 rounded-full',
  s: 'bottom-0 left-1/2 h-0.5 w-10 -translate-x-1/2 rounded-full',
  w: 'top-1/2 left-0 h-10 w-0.5 -translate-y-1/2 rounded-full',
};

function initialFrame() {
  try {
    return parseChatFrame(localStorage.getItem(CHAT_WINDOW_STORAGE_KEY));
  } catch {}
  return { ...CHAT_WINDOW_DEFAULT };
}

function viewport() {
  const view = window.visualViewport;
  return { width: view?.width || innerWidth, height: view?.height || innerHeight, x: view?.offsetLeft || 0, y: view?.offsetTop || 0 };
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

export default function ChatWindow({
  children,
  header,
  popup,
  label,
  dismiss,
  onClose,
  leftSidebar = null,
  rightSidebar = null,
  leftOpen = false,
  rightOpen = false,
  onToggleLeft,
  onToggleRight,
  mobileHistoryButton = null,
  hasArtifact = false,
  hasHtmlArtifact = false,
  floatOnTop = false,
}) {
  const dialog = useRef(null);
  const drag = useRef(null);
  const sidebarAdjust = useRef({ left: null, right: null });
  const prevSidebars = useRef({ left: false, right: false });
  const [frame, setFrame] = useState(initialFrame);
  const [screen, setScreen] = useState(viewport);
  const [expanded, setExpanded] = useState(false);
  const [dragging, setDragging] = useState(null);
  const fitted = fitChatFrame(frame, screen, expanded);
  const { w, h, x, y, compact } = fitted;
  const movable = !compact && !expanded;
  const currentFrameRef = useRef(fitted);
  currentFrameRef.current = fitted;

  useLayoutEffect(() => {
    const element = dialog.current;
    // 非模态打开：不接管浏览器 top layer，也不让页面其余部分 inert，
    // 因此窗口外的滚动、点击与代码编辑都保持可用。
    if (!element.open) element.show();
    element.focus({ preventScroll: true });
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

  useLayoutEffect(() => {
    if (!movable) {
      drag.current = null;
      setDragging(null);
    }
  }, [movable]);

  useLayoutEffect(() => {
    const wasLeft = prevSidebars.current.left;
    const wasRight = prevSidebars.current.right;
    prevSidebars.current = { left: leftOpen, right: rightOpen };
    if (compact || expanded) return;
    if (wasLeft === leftOpen && wasRight === rightOpen) return;

    let next = currentFrameRef.current;
    for (const [side, wasOpen, isOpen] of [
      ['left', wasLeft, leftOpen],
      ['right', wasRight, rightOpen],
    ]) {
      if (wasOpen === isOpen) continue;
      const res = adjustFrameForSidebar(next, screen, side, isOpen, sidebarAdjust.current[side]);
      next = res.frame;
      sidebarAdjust.current[side] = res.adjust;
    }
    setFrame(next);
  }, [leftOpen, rightOpen, compact, expanded, screen]);

  function pointerHandlers(kind) {
    if (!movable) return {};
    const isMove = kind === 'move';
    return {
      onPointerDown(event) {
        if (!event.isPrimary || event.button !== 0) return;
        if (isMove && event.target.closest('button,a')) return;
        if (!isMove) {
          event.preventDefault();
          event.stopPropagation();
        }
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          return;
        }
        drag.current = {
          kind,
          x,
          y,
          w,
          h,
          startX: event.clientX,
          startY: event.clientY,
          latest: { x, y, w, h },
          moved: false,
        };
        setDragging(kind);
      },
      onPointerMove(event) {
        const start = drag.current;
        if (!start || start.kind !== kind || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const dx = event.clientX - start.startX;
        const dy = event.clientY - start.startY;
        const next = isMove
          ? moveChatFrame(start, dx, dy, screen)
          : resizeChatFrame(start, kind, dx, dy, screen);
        start.latest = next;
        start.moved = true;
        sidebarAdjust.current = { left: null, right: null };
        setFrame(next);
      },
      onLostPointerCapture() {
        const current = drag.current;
        if (current?.kind !== kind) return;
        drag.current = null;
        setDragging(null);
        if (current.moved && current.latest) {
          try {
            const { w: nextW, h: nextH, x: nextX, y: nextY } = current.latest;
            localStorage.setItem(CHAT_WINDOW_STORAGE_KEY, JSON.stringify({ w: nextW, h: nextH, x: nextX, y: nextY }));
          } catch {}
        }
      },
    };
  }

  return createPortal(
    <dialog
      ref={dialog}
      role="dialog"
      aria-label="AI 对话"
      tabIndex={-1}
      data-chat-float-on-top={floatOnTop ? 'true' : 'false'}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        popup ? dismiss() : onClose();
      }}
      onCancel={(event) => { event.preventDefault(); popup ? dismiss() : onClose(); }}
      className="chat-panel-anim bg-card text-card-foreground fixed m-0 max-h-none max-w-none overflow-hidden rounded-2xl border p-0 shadow-2xl outline-none"
      style={{ left: x + screen.x, top: y + screen.y, width: w, height: h, zIndex: chatWindowZIndex(floatOnTop) }}>
      <div className={`relative flex h-full min-h-0 flex-col ${dragging ? 'select-none' : ''}`} inert={!!popup}>
        <div {...pointerHandlers('move')} className={`flex shrink-0 items-center gap-0.5 border-b px-3 py-2 select-none sm:gap-1 ${movable ? 'cursor-move touch-none' : ''}`}>
          {!compact && leftSidebar && (
            <IconButton
              data-sidebar-toggle="left"
              aria-pressed={leftOpen}
              label={leftOpen ? '折叠历史侧边栏' : '展开历史侧边栏'}
              icon={leftOpen ? PanelLeftClose : PanelLeft}
              className={leftOpen ? 'bg-accent text-foreground' : ''}
              onClick={() => onToggleLeft?.()}
            />
          )}
          {header}
          {compact && mobileHistoryButton}
          {!compact && rightSidebar && (
            <IconButton
              data-sidebar-toggle="right"
              aria-pressed={rightOpen}
              label={rightOpen ? '折叠代码与预览侧边栏' : '展开代码与预览侧边栏'}
              icon={rightOpen ? PanelRightClose : PanelRight}
              className={`relative ${rightOpen ? 'bg-accent text-foreground' : ''}`}
              onClick={() => onToggleRight?.()}
            >
              {!rightOpen && hasArtifact && (
                <span
                  aria-hidden="true"
                  className={`pointer-events-none absolute top-1.5 right-1.5 size-1.5 rounded-full ${
                    hasHtmlArtifact ? 'bg-primary' : 'bg-muted-foreground/70'
                  }`}
                />
              )}
            </IconButton>
          )}
          {!compact && <IconButton label={expanded ? '还原窗口' : '放大窗口'} icon={expanded ? Minimize2 : Maximize2} onClick={() => setExpanded(!expanded)} />}
          <IconButton label="关闭" icon={X} onClick={onClose} />
        </div>
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {!compact && leftOpen && leftSidebar && (
            <aside
              data-chat-sidebar="left"
              aria-label="历史对话"
              className="bg-muted/20 flex min-h-0 w-64 shrink-0 flex-col overflow-hidden border-r"
              style={{ maxWidth: rightOpen ? '30%' : '42%' }}
            >
              {leftSidebar}
            </aside>
          )}
          <div className="@container flex min-h-0 min-w-0 flex-1 flex-col">
            {children}
          </div>
          {!compact && rightOpen && rightSidebar && (
            <aside
              data-chat-sidebar="right"
              aria-label="代码与 HTML 预览"
              className="bg-muted/10 flex min-h-0 w-[440px] shrink-0 flex-col overflow-hidden border-l"
              style={{ maxWidth: leftOpen ? '46%' : '56%' }}
            >
              {rightSidebar}
            </aside>
          )}
        </div>
        {movable && CHAT_RESIZE_EDGES.map(({ id, label: edgeLabel, cursor }) => {
          const active = dragging === id;
          return (
            <div
              key={id}
              data-resize-edge={id}
              data-dragging={active ? 'true' : undefined}
              aria-label={edgeLabel}
              title={edgeLabel}
              {...pointerHandlers(id)}
              className={`group absolute z-10 touch-none select-none ${EDGE_BOX_CLASS[id]} ${cursor}`}
            >
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute transition-opacity ${EDGE_LINE_CLASS[id]} ${
                  active ? 'bg-primary opacity-100' : 'bg-primary/70 opacity-0 group-hover:opacity-100'
                }`}
              />
            </div>
          );
        })}
        {movable && CHAT_RESIZE_CORNERS.map(({ id, label: cornerLabel, cursor }) => {
          const active = dragging === id;
          return (
            <div
              key={id}
              data-resize-corner={id}
              data-dragging={active ? 'true' : undefined}
              aria-label={cornerLabel}
              title={cornerLabel}
              {...pointerHandlers(id)}
              className={`group absolute z-10 size-4 touch-none select-none ${CORNER_BOX_CLASS[id]} ${cursor}`}
            >
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute size-2.5 transition-colors ${CORNER_ARC_CLASS[id]} ${
                  active ? 'border-primary' : 'border-muted-foreground/40 group-hover:border-primary'
                }`}
              />
            </div>
          );
        })}
      </div>
      {popup && <Popup label={label} onClose={dismiss} key={label}>{popup}</Popup>}
    </dialog>, document.fullscreenElement || document.body,
  );
}
