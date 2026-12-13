'use client';

import { useLayoutEffect, useRef } from 'react';

export function usePanelFocus(open, panelRef) {
  const triggerRef = useRef(null);
  const closeRef = useRef(null);

  useLayoutEffect(() => {
    const focused = document.activeElement;
    if (open && focused === triggerRef.current) {
      closeRef.current?.focus({ preventScroll: true });
    } else if (!open && panelRef.current?.contains(focused)) {
      triggerRef.current?.focus({ preventScroll: true });
    }
  }, [open, panelRef]);

  return { triggerRef, closeRef };
}
