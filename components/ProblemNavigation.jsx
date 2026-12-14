'use client';

import { usePathname } from 'next/navigation';
import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { problemMotion, problemRoute } from '@/lib/problem-motion.mjs';

const Navigation = createContext(null);
const offsets = { next: 'translateX(12px)', previous: 'translateX(-12px)', enter: 'translateY(6px)' };

function transition(previous, current, target) {
  const motion = problemMotion(previous.current, current);
  previous.current = current;
  if (!motion || !target?.animate || document.documentElement.classList.contains('eink') ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const frames = motion === 'return'
    ? [{ opacity: 0.78 }, { opacity: 1 }]
    : [{ opacity: 0.72, transform: offsets[motion] }, { opacity: 1, transform: 'none' }];
  const animation = target.animate(frames, {
    id: `problem-${motion}`,
    duration: motion === 'return' ? 135 : 165,
    easing: 'cubic-bezier(0.2, 0.75, 0.3, 1)',
  });
  return () => animation.cancel();
}

export default function ProblemNavigation({ children }) {
  const pathname = usePathname();
  const main = useRef(null);
  const previous = useRef(null);
  const railScroll = useRef(null);
  const [railHidden, setRailHidden] = useState(false);
  const navigation = useMemo(() => ({ previous, railScroll, railHidden, setRailHidden }), [railHidden]);

  useLayoutEffect(() => {
    if (!problemRoute(pathname)) return transition(previous, { pathname }, main.current);
  }, [pathname]);

  return (
    <Navigation.Provider value={navigation}>
      <main ref={main} className="mx-auto w-full max-w-6xl flex-1 px-4">{children}</main>
    </Navigation.Provider>
  );
}

export function useHideProblemRail() {
  const { setRailHidden } = useContext(Navigation);
  return () => setRailHidden(true);
}

export function useProblemNavigation(shell, group, position, showRail) {
  const pathname = usePathname();
  const { previous, railScroll, railHidden } = useContext(Navigation);

  useLayoutEffect(() => {
    if (!problemRoute(pathname)) return;
    return transition(previous, { pathname, group, position }, shell.current.querySelector('[data-problem-card]'));
  }, [pathname, group, position, previous, shell]);

  useLayoutEffect(() => {
    if (railHidden || !showRail) return;
    const rail = shell.current.querySelector('[data-problem-rail]');
    const active = rail?.querySelector('[aria-current="page"]');
    if (!active || !rail.clientHeight || rail.scrollHeight <= rail.clientHeight) return;
    const top = railScroll.current?.group === group ? railScroll.current.top : 0;
    const outside = active.offsetTop < top || active.offsetTop + active.offsetHeight > top + rail.clientHeight;
    rail.scrollTop = outside ? active.offsetTop - (rail.clientHeight - active.offsetHeight) / 2 : top;
    return () => { railScroll.current = { group, top: rail.scrollTop }; };
  }, [group, position, railHidden, showRail, railScroll, shell]);

  return showRail && !railHidden;
}
