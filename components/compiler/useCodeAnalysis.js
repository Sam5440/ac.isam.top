"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CP_DEFAULTS } from "@/lib/compiler/cp-settings";

const EMPTY = [];

export function useCodeAnalysis({ path, lang, code, cp, visible, busy, getClient, runtimeReady }) {
  const version = lang === "cpp" ? cp?.cppStd : cp?.pythonVersion;
  const snapshot = useMemo(() => ({ path, lang, code, version }), [path, lang, code, version]);
  const current = useRef(snapshot);
  const pending = useRef(null);
  const [result, setResult] = useState(null);
  const [progress, setProgress] = useState(null);
  const [hidden, setHidden] = useState(false);
  const enabled = !!cp?.autoCheck && (lang === "cpp" || lang === "python");
  const shown = result?.snapshot === snapshot && (!result.automatic || enabled) ? result : null;

  useLayoutEffect(() => {
    current.current = snapshot;
    return () => { current.current = null; };
  }, [snapshot]);

  useEffect(() => {
    const refresh = () => setHidden(document.hidden);
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, []);

  const report = useCallback((diagnostics, status = "") => {
    if (snapshot === current.current) setResult({ snapshot, diagnostics, status });
  }, [snapshot]);

  const complete = useCallback(async (params, stillValid) => {
    if (pending.current) await pending.current.catch(() => {});
    if (busy || !visible || hidden || lang !== "cpp" || !stillValid()) return [];
    const request = getClient(lang).complete({ ...params, std: version });
    pending.current = request;
    try {
      return await request;
    } finally {
      if (pending.current === request) pending.current = null;
    }
  }, [busy, visible, hidden, lang, getClient, version]);

  const [runtimeRevision, setRuntimeRevision] = useState(0);
  useEffect(() => {
    const refresh = () => setRuntimeRevision((previous) => previous + 1);
    window.addEventListener("ysc-runtime-changed", refresh);
    window.addEventListener("online", refresh);
    return () => {
      window.removeEventListener("ysc-runtime-changed", refresh);
      window.removeEventListener("online", refresh);
    };
  }, []);

  const paused = !enabled || !visible || hidden || busy || !path || !!shown;
  useEffect(() => {
    setProgress(null);
    if (paused || !code.trim() || code === CP_DEFAULTS.templates[lang]) return;
    let stale = false;
    const timer = setTimeout(async () => {
      const valid = () => !stale && snapshot === current.current && !document.hidden;
      try {
        if (!await runtimeReady(lang, version)) {
          if (valid()) setProgress({ snapshot, status: "请先在设置中下载所选运行时" });
          return;
        }
        while (pending.current && valid()) await pending.current.catch(() => {});
        if (!valid()) return;
        const client = getClient(lang);
        setProgress({ snapshot, status: "检查中…" });
        const options = { lane: "background", schedulerTimeoutMs: 30000 };
        const request = lang === "cpp"
          ? client.check({ ...options, source: code, std: version })
          : client.lint({ ...options, code, versionId: version });
        pending.current = request;
        try {
          const { diagnostics } = await request;
          if (!valid()) return;
          const errors = diagnostics.filter((item) => item.severity === "error").length;
          const warnings = diagnostics.filter((item) => item.severity === "warning").length;
          const status = [errors && `${errors} 个错误`, warnings && `${warnings} 个警告`].filter(Boolean).join("，") || "语法检查通过";
          setResult({ snapshot, diagnostics, status, automatic: true });
        } finally {
          if (pending.current === request) pending.current = null;
        }
      } catch (error) {
        if (valid()) setProgress({ snapshot, status: `检查失败：${error.message}` });
      }
    }, code.length > 50000 ? 3000 : 1500);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [paused, snapshot, code, lang, version, getClient, runtimeReady, runtimeRevision]);

  return {
    diags: shown?.diagnostics ?? EMPTY,
    checkState: shown?.status ?? (!paused && progress?.snapshot === snapshot ? progress.status : ""),
    report,
    complete,
  };
}
