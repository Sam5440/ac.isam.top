"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CP_DEFAULTS } from "@/lib/compiler/cp-settings";
import { createLanguageService } from "@/lib/compiler/language-service.mjs";
import { createClangd } from "@/lib/compiler/clangd-engine.mjs";
import { createPyright } from "@/lib/compiler/pyright-engine.mjs";
import { scheduleCompilerPreparation } from "@/lib/compiler/prepare.mjs";

const EMPTY = [];

function describe(diagnostics) {
  const errors = diagnostics.filter((item) => item.severity === "error").length;
  const warnings = diagnostics.filter((item) => item.severity === "warning").length;
  return [errors && `${errors} 个错误`, warnings && `${warnings} 个警告`].filter(Boolean).join("，") || "语法检查通过";
}

export function useCodeAnalysis({ path, lang, code, cp, visible, busy, getClient, runtimeReady }) {
  const version = lang === "cpp" ? cp?.cppStd : cp?.pythonVersion;
  const optimization = lang === "cpp" ? cp?.cppOptimization : undefined;
  const enabled = !!cp?.autoCheck && !!path && (lang === "cpp" || lang === "python");
  const enhanced = enabled && cp.languageMode === "enhanced";
  const snapshot = useMemo(() => ({ path, lang, code, version, optimization }), [path, lang, code, version, optimization, enhanced]);
  const current = useRef(snapshot);
  const pending = useRef(null);
  const [result, setResult] = useState(null);
  const [progress, setProgress] = useState(null);
  const [hidden, setHidden] = useState(false);
  const [runtimeRevision, setRuntimeRevision] = useState(0);
  const [status, setStatus] = useState(null);
  const service = useMemo(() => enhanced ? createLanguageService({
    create: lang === "cpp" ? (options) => createClangd({ ...options, optimization }) : createPyright,
    version,
    source: lang === "cpp" ? "clangd" : "BasedPyright",
    onState: (state) => setStatus({ service, state }),
    onDiagnostics: (document, diagnostics) => {
      if (current.current !== document) return;
      setResult((previous) => previous?.snapshot === document && !previous.automatic ? previous : {
        snapshot: document, diagnostics, status: describe(diagnostics), automatic: true, service,
      });
    },
  }) : null, [enhanced, lang, version, optimization, runtimeRevision]);
  const state = service && service === status?.service ? status.state : null;
  const languageService = state === "unavailable" ? null : service;
  const inactive = hidden || !visible || busy;
  const shown = result?.snapshot === snapshot && (!result.automatic || (enabled && result.service === languageService)) ? result : null;

  useLayoutEffect(() => {
    current.current = snapshot;
    return () => { current.current = null; };
  }, [snapshot]);

  useLayoutEffect(() => () => service?.dispose(), [service]);

  useLayoutEffect(() => {
    languageService?.edit(snapshot, inactive, code.length > 50000 ? 900 : 400);
  }, [languageService, snapshot, inactive, code.length]);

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
    const request = getClient(lang).complete({ ...params, std: version, optimization });
    pending.current = request;
    try {
      return await request;
    } finally {
      if (pending.current === request) pending.current = null;
    }
  }, [busy, visible, hidden, lang, getClient, version, optimization]);

  useEffect(() => {
    const refresh = () => setRuntimeRevision((previous) => previous + 1);
    window.addEventListener("ysc-runtime-changed", refresh);
    window.addEventListener("online", refresh);
    return () => {
      window.removeEventListener("ysc-runtime-changed", refresh);
      window.removeEventListener("online", refresh);
    };
  }, []);

  const paused = !enabled || inactive || !!languageService || !!shown;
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
          ? client.check({ ...options, source: code, std: version, optimization })
          : client.lint({ ...options, code, versionId: version });
        pending.current = request;
        try {
          const { diagnostics } = await request;
          if (!valid()) return;
          setResult({ snapshot, diagnostics, status: describe(diagnostics), automatic: true, service: null });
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
  }, [paused, snapshot, code, lang, version, optimization, getClient, runtimeReady, runtimeRevision]);

  const canPredict = !!(enabled && cp.predictiveCompile && shown?.automatic &&
    !shown.diagnostics.some((item) => item.severity === "error"));
  const preparing = !inactive && lang === "cpp" && !!path && !!code.trim() &&
    code !== CP_DEFAULTS.templates.cpp && code !== cp?.templates?.cpp &&
    (!languageService || !!shown) && (!!cp?.cppPrewarm || canPredict);
  useEffect(() => {
    if (!preparing) return;
    return scheduleCompilerPreparation({
      snapshot, predict: canPredict, getClient, runtimeReady,
      valid: () => current.current === snapshot && !document.hidden,
    });
  }, [snapshot, preparing, canPredict, getClient, runtimeReady, runtimeRevision]);

  return {
    diags: shown?.diagnostics ?? EMPTY,
    checkState: shown?.status ?? (languageService && !inactive ? (state === "loading" ? "语言服务加载中…" : "检查中…") :
      !paused && progress?.snapshot === snapshot ? progress.status : ""),
    languageService,
    monitorLag: state === "ready" && !inactive,
    analysisMode: !enabled ? "off" : state === "unavailable" ? "fallback" : enhanced ? "enhanced" : "light",
    report,
    complete,
  };
}
