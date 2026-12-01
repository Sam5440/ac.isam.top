'use client';

/**
 * IDE 快捷键的唯一入口（/ide、题目页内嵌 IDE、模拟赛编译器分栏共用）。
 *
 * 设计要点：
 *  - 只有一个 document 级 capture 监听：capture 阶段先于 Monaco 与页面上其它
 *    keydown（ProblemIde 的 ⌘J、CompilerDock 的 Esc 之类都挂在冒泡阶段），
 *    命中后 stopPropagation，避免同一个键触发两个动作。
 *  - 作用域由调用方声明：
 *      routeLevel=true  → 整个文档都算 IDE（/ide 页面本身就是工作台）
 *      scopeRef+false   → 只有焦点在容器内才算（题目页 / 模拟赛分栏）
 *  - 焦点归类交给 lib/ide-keymap.mjs 的 focusScope：输入框只放行保存/帮助，
 *    终端只放行保存/帮助（Ctrl+C 必须留给 SIGINT），Monaco 视为编辑区。
 *  - 命中条件全部来自注册表，组件只负责「这个动作做什么」。
 */

import { useEffect, useRef } from 'react';

import { focusScope, matchShortcut } from '@/lib/ide-keymap.mjs';

/** 当前平台（SSR 阶段按 mac 处理，帮助面板首帧不影响功能）。 */
export function detectPlatform() {
  if (typeof navigator === 'undefined') return 'mac';
  const p = navigator.platform || navigator.userAgent || '';
  return /Mac|iPhone|iPad|iPod/i.test(p) ? 'mac' : 'win';
}

/**
 * @param {object} opts
 * @param {boolean} [opts.enabled]     总开关（设置 → 快捷键）
 * @param {Record<string, Function>} opts.handlers  id → 动作
 * @param {import('react').RefObject<HTMLElement>} [opts.scopeRef] 限定作用域的容器
 * @param {boolean} [opts.routeLevel]  true 时整个文档都算 IDE（/ide）
 */
export function useIdeShortcuts({ enabled = true, handlers, scopeRef = null, routeLevel = false } = {}) {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    if (!enabled) return undefined;
    if (typeof document === 'undefined') return undefined;
    const platform = detectPlatform();

    const onKey = (e) => {
      // 输入法组字中 / 已被前面的处理器消费 / 长按重复，都不处理
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.repeat) return;

      const target = e.target instanceof Element ? e.target : document.activeElement;
      const root = scopeRef?.current || null;
      const inIde = routeLevel ? true : Boolean(root && target && root.contains(target));
      if (!inIde) return;

      const scope = focusScope({
        tagName: target?.tagName,
        isContentEditable: Boolean(target?.isContentEditable),
        inMonaco: Boolean(target?.closest?.('.monaco-editor')),
        inTerminal: Boolean(target?.closest?.('[aria-label="终端面板"]')),
        inIde,
      });

      const hit = matchShortcut(e, { platform, scope });
      if (!hit) return;

      const fn = handlersRef.current?.[hit.id];
      if (typeof fn !== 'function') return;
      e.preventDefault();
      e.stopPropagation();
      try {
        fn(hit);
      } catch (exn) {
        // 快捷键动作抛错不应该连累后续按键
        console.error(`[ide-shortcuts] ${hit.id} 执行失败`, exn);
      }
    };

    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [enabled, routeLevel, scopeRef]);
}

export default useIdeShortcuts;
