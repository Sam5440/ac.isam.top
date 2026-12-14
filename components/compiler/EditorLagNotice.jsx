"use client";

import { useEffect, useRef, useState } from "react";
import { Gauge, X } from "lucide-react";
import { createLagDetector } from "@/lib/compiler/language-service.mjs";
import { pauseCompilerPreparation } from "@/lib/compiler/prepare.mjs";
import { saveCpSettings } from "@/lib/compiler/cp-settings";
import { Button } from "@/components/ui/button";

let prompted = false;

export default function EditorLagNotice({ active }) {
  const anchor = useRef(null);
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (!active || prompted) return;
    const host = anchor.current.parentElement;
    const stalled = createLagDetector();
    let frame = null;
    const measure = (event) => {
      if (prompted || document.hidden || frame != null || !event.target.closest?.(".monaco-editor")) return;
      if (event.type === "keydown" && (event.ctrlKey || event.metaKey || event.altKey || event.key.length > 1)) return;
      const start = event.timeStamp;
      frame = requestAnimationFrame(() => {
        frame = null;
        const now = performance.now();
        if (!prompted && !document.hidden && host.contains(document.activeElement) && stalled(now, now - start)) {
          prompted = true;
          pauseCompilerPreparation();
          setShow(true);
        }
      });
    };
    host.addEventListener("keydown", measure, true);
    host.addEventListener("beforeinput", measure, true);
    return () => {
      if (frame != null) cancelAnimationFrame(frame);
      host.removeEventListener("keydown", measure, true);
      host.removeEventListener("beforeinput", measure, true);
      setShow(false);
    };
  }, [active]);

  function changeMode() {
    saveCpSettings({ languageMode: "light" });
    window.dispatchEvent(new Event("ysc-cp-settings-changed"));
    setShow(false);
  }

  return (
    <div ref={anchor} className="absolute inset-x-2 bottom-2 z-30 pointer-events-none">
      {active && show && (
        <div role="status" className="pointer-events-auto ml-auto max-w-sm rounded-lg border bg-popover p-3 text-sm text-popover-foreground shadow-lg">
          <div className="flex items-start gap-2">
            <Gauge aria-hidden className="mt-0.5 size-4 shrink-0" />
            <span className="flex-1">检测到连续输入卡顿。切换到轻量模式可减少后台分析。</span>
            <Button variant="ghost" size="icon" className="size-6" aria-label="关闭卡顿提示" onClick={() => setShow(false)}><X /></Button>
          </div>
          <div className="mt-2 flex flex-wrap justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setShow(false)}>继续使用增强模式</Button>
            <Button size="sm" onClick={changeMode}>切换到轻量模式</Button>
          </div>
        </div>
      )}
    </div>
  );
}
