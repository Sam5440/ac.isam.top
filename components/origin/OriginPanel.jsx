'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  Globe,
  History,
  KeyRound,
  Loader2,
  Maximize2,
  Minimize2,
  Puzzle,
  RefreshCw,
  Send,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';

import { useSettings } from '@/components/settings';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { loadCpSettings, loadDraft } from '@/lib/compiler/cp-settings';
import { getCurrentCode, getCurrentEditorLang } from '@/lib/editor-bridge';
import {
  BRIDGE_TYPES,
  createBridgeMessage,
  describeCaptchaState,
  describeExtensionVersionDiff,
  EXTENSION_DOWNLOAD_PATH,
  EXTENSION_LOCAL_DIR,
  isBridgeMessage,
  LATEST_EXTENSION_VERSION,
  normalizeCaptchaState,
  normalizeOriginEmbed,
  normalizeOriginVerdict,
  pickPreferredLangOption,
} from '@/lib/origin-bridge.mjs';
import { classifyCaptchaState } from '@/lib/origin-adapters/captcha.mjs';
import { createBridgeFetch, getWebAdapter } from '@/lib/origin-adapters/index.mjs';
import { getOriginPlatform, resolveOriginUrls } from '@/lib/origin-platforms.mjs';
import { platformOf } from '@/lib/platforms';
import { toast } from '@/lib/toast';
import { recordJudge } from '@/lib/view-history';

const PROBE_GRACE_MS = 700;
const REQUEST_TIMEOUT_MS = 25000;

function readEditorSnapshot(platform, problemId, storageKey) {
  const liveCode = getCurrentCode(`${platform}:${problemId}`);
  const liveLang = getCurrentEditorLang();
  const cp = loadCpSettings();
  const siteLang = liveLang === 'python' || liveLang === 'cpp' ? liveLang : cp.defaultLang || 'cpp';
  if (liveCode && liveCode.trim()) {
    return { code: liveCode, siteLang, source: 'ide' };
  }
  const candidates = [storageKey, `${platform}:${problemId}`, problemId].filter(Boolean);
  for (const key of candidates) {
    const draft = loadDraft(key, siteLang);
    if (draft && draft.trim()) {
      return { code: draft, siteLang, source: 'draft' };
    }
  }
  const otherLang = siteLang === 'python' ? 'cpp' : 'python';
  for (const key of candidates) {
    const draft = loadDraft(key, otherLang);
    if (draft && draft.trim()) {
      return { code: draft, siteLang: otherLang, source: 'draft' };
    }
  }
  return { code: '', siteLang, source: 'empty' };
}

function VerdictBadge({ verdict }) {
  if (!verdict) return null;
  const norm = verdict.normalized || normalizeOriginVerdict(verdict.status);
  if (norm === 'ac') {
    return (
      <Badge className="gap-1 border-emerald-500/30 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
        <CheckCircle2 className="size-3" />
        {verdict.status || 'AC'}
        {verdict.timeMs != null ? ` · ${verdict.timeMs}ms` : ''}
        {verdict.memoryKb != null ? ` · ${Math.round(verdict.memoryKb)}KB` : ''}
      </Badge>
    );
  }
  if (norm === 'pending') {
    return (
      <Badge variant="secondary" className="gap-1">
        <Loader2 className="size-3 animate-spin" />
        {verdict.status || '评测中…'}
      </Badge>
    );
  }
  return (
    <Badge className="gap-1 border-rose-500/30 bg-rose-500/15 text-rose-600 dark:text-rose-400">
      <XCircle className="size-3" />
      {verdict.status || '未通过'}
      {verdict.timeMs != null ? ` · ${verdict.timeMs}ms` : ''}
    </Badge>
  );
}

/**
 * 人机验证状态徽章（外显「待完成 / 已通过」）。
 * 需求：CF 等平台的验证码必须能在本站题目页上直接看到是否已通过，
 * 而不是必须打开原站页面自己猜。
 */
function CaptchaBadge({ captcha, onLocate }) {
  const state = normalizeCaptchaState(captcha);
  if (!state.present) return null;
  const desc = describeCaptchaState(state);
  const passed = state.passed;
  return (
    <Badge
      data-captcha-state={passed ? 'passed' : 'pending'}
      title={desc.hint}
      className={`gap-1 ${
        passed
          ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
          : 'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300'
      }`}
    >
      {passed ? <ShieldCheck className="size-3" /> : <ShieldAlert className="size-3" />}
      {desc.label}
      {passed || !onLocate ? null : (
        <button
          type="button"
          onClick={onLocate}
          className="ml-0.5 font-medium underline underline-offset-2"
        >
          去验证
        </button>
      )}
    </Badge>
  );
}

export default function OriginPanel({
  platform,
  problemId,
  contestId = null,
  index = null,
  url = null,
  storageKey = null,
}) {
  const { settings, setSettings } = useSettings();
  const cfg = useMemo(() => normalizeOriginEmbed(settings?.originEmbed), [settings?.originEmbed]);
  const platformMeta = useMemo(() => platformOf(platform), [platform]);
  const originSpec = useMemo(() => getOriginPlatform(platform), [platform]);
  const urls = useMemo(
    () => resolveOriginUrls(platform, problemId, { url, contestId, index }),
    [platform, problemId, url, contestId, index],
  );

  const [bridge, setBridge] = useState(null);
  const [probeDone, setProbeDone] = useState(false);
  const [tab, setTab] = useState(cfg.defaultTab || 'statement');
  const [loaded, setLoaded] = useState(Boolean(cfg.autoLoad));
  const [frameKey, setFrameKey] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [customHeight, setCustomHeight] = useState(null);

  const [langs, setLangs] = useState([]);
  const [langsLoading, setLangsLoading] = useState(false);
  const [selectedLangId, setSelectedLangId] = useState('');
  const [useManualCode, setUseManualCode] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [filling, setFilling] = useState(false);
  const [syncingCookies, setSyncingCookies] = useState(false);
  const [notice, setNotice] = useState(null);
  const [verdict, setVerdict] = useState(null);
  const [captcha, setCaptcha] = useState(null);
  const [framePlatform, setFramePlatform] = useState(null);

  const pendingRef = useRef(new Map());
  const pollTimerRef = useRef(null);
  const iframeRef = useRef(null);
  const reqSeqRef = useRef(0);

  // 切题或默认标签设置变更时重置状态
  useEffect(() => {
    setTab(cfg.defaultTab || 'statement');
  }, [cfg.defaultTab, platform, problemId]);

  useEffect(() => {
    setLoaded(Boolean(cfg.autoLoad));
  }, [cfg.autoLoad, platform, problemId]);

  useEffect(() => {
    setLangs([]);
    setSelectedLangId('');
    setNotice(null);
    setVerdict(null);
    setCaptcha(null);
    setFramePlatform(null);
    setFrameKey((k) => k + 1);
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, [platform, problemId]);

  const sendRequest = useCallback((type, payload = {}) => {
    return new Promise((resolve, reject) => {
      if (typeof window === 'undefined') return reject(new Error('非浏览器环境'));
      const id = `req_${Date.now()}_${++reqSeqRef.current}`;
      const timer = window.setTimeout(() => {
        pendingRef.current.delete(id);
        const submitting = type === BRIDGE_TYPES.SUBMIT || (type === BRIDGE_TYPES.FETCH && payload.method === 'POST');
        reject(new Error(submitting
          ? '扩展响应超时，提交结果未知。请先查看原站提交记录，避免重复提交。'
          : '扩展响应超时，请确认扩展已启用后重试'));
      }, REQUEST_TIMEOUT_MS);
      pendingRef.current.set(id, { resolve, reject, timer });
      window.postMessage(createBridgeMessage(type, payload, id), window.location.origin);
    });
  }, []);

  const probeExtension = useCallback(() => {
    if (typeof window === 'undefined') return;
    window.postMessage(
      createBridgeMessage(BRIDGE_TYPES.HELLO, {
        platform,
        problemId,
        statementUrl: urls.statementUrl,
      }),
      window.location.origin,
    );
  }, [platform, problemId, urls.statementUrl]);

  // 监听扩展回传消息（READY / RESPONSE / VERDICT / FRAME_STATE）
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;

    const onMessage = (event) => {
      if (event.source !== window || !isBridgeMessage(event.data)) return;
      const { type, id, payload } = event.data;

      if (type === BRIDGE_TYPES.READY) {
        setBridge(payload || { impl: 'extension', version: '1.0.0' });
        setProbeDone(true);
        return;
      }

      if (type === BRIDGE_TYPES.RESPONSE && id && pendingRef.current.has(id)) {
        const entry = pendingRef.current.get(id);
        pendingRef.current.delete(id);
        window.clearTimeout(entry.timer);
        entry.resolve(payload || {});
        return;
      }

      if (type === BRIDGE_TYPES.VERDICT && payload) {
        if (payload.platform && payload.platform !== platform) return;
        if (payload.problemId && String(payload.problemId).toLowerCase() !== String(problemId).toLowerCase()) return;
        const normalized = payload.normalized || normalizeOriginVerdict(payload.status);
        setVerdict({ ...payload, normalized });
        if (payload.final && (normalized === 'ac' || normalized === 'fail')) {
          recordJudge(platform, problemId, normalized);
        }
        return;
      }

      if (type === BRIDGE_TYPES.FRAME_STATE && payload) {
        if (payload.platform) setFramePlatform(String(payload.platform));
        // 薄原语扩展 v2.0.0 上报原始 DOM 快照，由网页端实时判定验证状态；
        // 同时兼容旧版 v1.x 扩展直接上报的 payload.captcha。
        const raw = payload.snapshot
          ? classifyCaptchaState(payload.snapshot)
          : payload.captcha || (payload.hasCaptcha != null ? { present: Boolean(payload.hasCaptcha) } : null);
        if (raw) {
          const next = normalizeCaptchaState(raw);
          setCaptcha((prev) => {
            const prevState = normalizeCaptchaState(prev);
            // 挑战页被放行后原站会整页跳转，新页面可能已经没有任何验证组件；
            // 之前出现过验证的，保留「已通过」状态，直到切题。
            if (prevState.present && !next.present) {
              return { present: true, passed: true, provider: prevState.provider, kind: 'passed' };
            }
            return next;
          });

          if (next.present && !next.passed) {
            // 外显：验证未通过时自动展开原站网页，让用户当场完成验证（绝不自动绕过）。
            setLoaded(true);
            setNotice({
              tone: 'warn',
              text: `${describeCaptchaState(next).hint}`,
            });
          } else if (next.present && next.passed) {
            setNotice((prev) =>
              prev?.tone === 'warn' ? { tone: 'ok', text: describeCaptchaState(next).hint } : prev,
            );
          }
        }
        return;
      }
    };

    window.addEventListener('message', onMessage);
    probeExtension();
    const grace = window.setTimeout(() => setProbeDone(true), PROBE_GRACE_MS);

    return () => {
      window.removeEventListener('message', onMessage);
      window.clearTimeout(grace);
      for (const entry of pendingRef.current.values()) {
        window.clearTimeout(entry.timer);
      }
      pendingRef.current.clear();
      if (pollTimerRef.current) {
        clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [platform, problemId, probeExtension]);

  const isThinBridge = useMemo(
    () => Boolean(Array.isArray(bridge?.caps) && bridge.caps.includes('fetch')),
    [bridge],
  );

  // 扩展就绪后同步精简开关到 iframe，并拉取当前题目的语言列表
  const fetchLanguages = useCallback(async () => {
    if (!bridge || !urls.submitUrl) return;
    setLangsLoading(true);
    try {
      const reqPayload = {
        platform,
        problemId,
        contestId: urls.contestId,
        problemIndex: urls.problemIndex,
        statementUrl: urls.statementUrl,
        submitUrl: urls.submitUrl,
      };
      const adapter = isThinBridge ? getWebAdapter(platform) : null;
      const res = adapter
        ? await adapter.getLanguages(reqPayload, createBridgeFetch(sendRequest, platform))
        : await sendRequest(BRIDGE_TYPES.GET_LANGS, reqPayload);
      if (res?.ok && Array.isArray(res.data?.languages) && res.data.languages.length > 0) {
        const list = res.data.languages;
        setLangs(list);
        const snap = readEditorSnapshot(platform, problemId, storageKey);
        const savedId = cfg.langMap?.[platform]?.[snap.siteLang] || null;
        const picked = pickPreferredLangOption(list, snap.siteLang, savedId, originSpec?.langHints);
        if (picked) setSelectedLangId(String(picked.id));
        if (res.data?.loggedIn === false) {
          setNotice({
            tone: 'warn',
            text: `当前在 ${urls.label} 尚未登录，请直接在下方内嵌的原站网页中登录，然后点击「刷新语言」。`,
          });
        } else {
          setNotice((prev) => (prev?.tone === 'warn' ? null : prev));
        }
      } else if (res?.needUser === 'login') {
        setNotice({
          tone: 'warn',
          text: `尚未登录 ${urls.label}，请在下方内嵌网页中登录后再试。`,
        });
      } else if (res?.needUser === 'captcha') {
        setNotice({
          tone: 'warn',
          text: `${urls.label} 需要人机验证，请先在下方内嵌网页中完成验证，再点刷新。`,
        });
      }
    } catch {
      // 静默容错：用户仍可直接在 iframe 中操作
    } finally {
      setLangsLoading(false);
    }
  }, [bridge, cfg.langMap, isThinBridge, originSpec?.langHints, platform, problemId, sendRequest, storageKey, urls]);

  useEffect(() => {
    if (!bridge) return;
    fetchLanguages();
  }, [bridge, fetchLanguages]);

  useEffect(() => {
    if (!bridge) return;
    window.postMessage(
      createBridgeMessage(BRIDGE_TYPES.CONFIGURE_FRAME, {
        platform,
        compactOrigin: cfg.compactOrigin,
      }),
      window.location.origin,
    );
  }, [bridge, cfg.compactOrigin, platform, frameKey]);

  const activeUrl = useMemo(() => {
    if (tab === 'submit') return urls.submitUrl || urls.statementUrl;
    if (tab === 'records') return urls.statusUrl || urls.statementUrl;
    return urls.statementUrl || urls.submitUrl;
  }, [tab, urls]);

  const rememberLangChoice = (langId) => {
    setSelectedLangId(langId);
    const snap = readEditorSnapshot(platform, problemId, storageKey);
    const siteLang = snap.siteLang === 'python' ? 'python' : 'cpp';
    setSettings((prev) => {
      const prevCfg = normalizeOriginEmbed(prev.originEmbed);
      const nextMap = {
        ...prevCfg.langMap,
        [platform]: {
          ...(prevCfg.langMap?.[platform] || {}),
          [siteLang]: langId,
        },
      };
      return { ...prev, originEmbed: normalizeOriginEmbed({ ...prevCfg, langMap: nextMap }) };
    });
  };

  const resolveCodeToSend = () => {
    if (useManualCode) {
      return { code: manualCode, siteLang: getCurrentEditorLang() || loadCpSettings().defaultLang || 'cpp' };
    }
    const snap = readEditorSnapshot(platform, problemId, storageKey);
    return snap;
  };

  const startVerdictPolling = useCallback(
    (submissionId, statusUrl) => {
      if (!submissionId) return;
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
      let attempt = 0;

      const tick = async () => {
        attempt += 1;
        if (attempt > 60) return;
        try {
          const pollPayload = {
            platform,
            problemId,
            contestId: urls.contestId,
            problemIndex: urls.problemIndex,
            submissionId,
            statusUrl: statusUrl || urls.statusUrl,
          };
          const adapter = isThinBridge ? getWebAdapter(platform) : null;
          const res = adapter
            ? await adapter.pollVerdict(pollPayload, createBridgeFetch(sendRequest, platform))
            : await sendRequest(BRIDGE_TYPES.POLL_VERDICT, pollPayload);
          if (res?.ok && res.data) {
            const normalized = normalizeOriginVerdict(res.data.status);
            const nextVerdict = {
              submissionId,
              status: res.data.status,
              normalized,
              timeMs: res.data.timeMs ?? null,
              memoryKb: res.data.memoryKb ?? null,
              final: Boolean(res.data.final),
              url: res.data.url || statusUrl || urls.statusUrl,
            };
            setVerdict(nextVerdict);
            if (nextVerdict.final) {
              if (normalized === 'ac' || normalized === 'fail') {
                recordJudge(platform, problemId, normalized);
              }
              return;
            }
          }
        } catch {
          // 网络抖动时继续退避重试
        }
        const delay = attempt < 6 ? 2000 : attempt < 15 ? 3500 : 6000;
        pollTimerRef.current = window.setTimeout(tick, delay);
      };

      pollTimerRef.current = window.setTimeout(tick, 1800);
    },
    [isThinBridge, platform, problemId, sendRequest, urls.contestId, urls.problemIndex, urls.statusUrl],
  );

  const handleOneClickSubmit = async () => {
    if (!bridge) return;
    // 需求：默认隐藏原站完整网页，只有点击提交按钮时才真正开始加载原站页面。
    if (!loaded) {
      setLoaded(true);
      if (urls.submitUrl && urls.submitUrl !== urls.statementUrl) setTab('submit');
    }
    const { code, siteLang } = resolveCodeToSend();
    if (!code || !code.trim()) {
      setNotice({
        tone: 'warn',
        text: '当前编辑器没有代码，请先在右侧 IDE 写好代码，或展开下方的快捷代码框粘贴后再提交。',
      });
      return;
    }

    if (cfg.confirmSubmit && typeof window !== 'undefined') {
      const langLabel = langs.find((l) => String(l.id) === String(selectedLangId))?.label || selectedLangId || siteLang;
      const ok = window.confirm(`确认向 ${urls.label}（${problemId}）提交代码？\n语言：${langLabel}\n长度：${code.length} 字符`);
      if (!ok) return;
    }

    setSubmitting(true);
    setNotice(null);
    setVerdict({ status: '正在提交…', normalized: 'pending', final: false });

    try {
      const submitPayload = {
        platform,
        problemId,
        contestId: urls.contestId,
        problemIndex: urls.problemIndex,
        statementUrl: urls.statementUrl,
        submitUrl: urls.submitUrl,
        statusUrl: urls.statusUrl,
        langId: selectedLangId || null,
        siteLang,
        langHints: originSpec?.langHints || {},
        code,
      };
      const adapter = isThinBridge ? getWebAdapter(platform) : null;
      const res = adapter
        ? await adapter.submit(submitPayload, createBridgeFetch(sendRequest, platform), {
            submitInFrame: (framePayload) =>
              sendRequest(BRIDGE_TYPES.FILL_FRAME, {
                platform,
                problemId,
                problemIndex: urls.problemIndex,
                ...framePayload,
                triggerSubmit: true,
              }),
          })
        : await sendRequest(BRIDGE_TYPES.SUBMIT, submitPayload);

      if (res?.ok) {
        const subId = res.data?.submissionId || null;
        const resultUrl = res.data?.url || urls.statusUrl;
        setVerdict({
          submissionId: subId,
          status: res.data?.status || '已提交，等待评测…',
          normalized: normalizeOriginVerdict(res.data?.status || 'pending'),
          final: Boolean(res.data?.final),
          url: resultUrl,
        });
        setNotice({
          tone: 'ok',
          text: subId
            ? `已成功提交至 ${urls.label}（提交号 #${subId}），正在追踪判题结果…`
            : `已成功提交至 ${urls.label}，可切换到「我的提交」查看最新评测进度。`,
        });
        toast.success(`已提交至 ${urls.label}`);
        if (subId) startVerdictPolling(subId, resultUrl);
      } else if (res?.needUser === 'captcha' || res?.needUser === 'login') {
        setVerdict(null);
        setLoaded(true);
        setTab('submit');
        setNotice({
          tone: 'warn',
          text:
            res.error ||
            (res.needUser === 'captcha'
              ? `${urls.label} 当前提交需要人机验证，已自动切换到内嵌提交页，请直接点击「填码进原站」并在下方完成验证提交。`
              : `尚未登录 ${urls.label}，请在下方内嵌网页中登录后再点击「一键提交」。`),
        });
      } else {
        setVerdict(null);
        setNotice({
          tone: 'error',
          text: res?.error || '提交失败，请检查登录状态或直接在下方内嵌原站页面提交。',
        });
      }
    } catch (err) {
      setVerdict(null);
      setNotice({ tone: 'error', text: err?.message || '与扩展通信失败' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleFillFrame = async () => {
    if (!bridge) return;
    const { code, siteLang } = resolveCodeToSend();
    if (!code || !code.trim()) {
      toast.info('右侧 IDE 暂无可填充的代码');
      return;
    }
    setLoaded(true);
    if (urls.submitUrl && urls.submitUrl !== urls.statementUrl && tab !== 'submit') {
      setTab('submit');
    }
    setFilling(true);
    try {
      const res = await sendRequest(BRIDGE_TYPES.FILL_FRAME, {
        platform,
        problemId,
        problemIndex: urls.problemIndex,
        langId: selectedLangId || null,
        siteLang,
        langHints: originSpec?.langHints || {},
        code,
      });
      if (res?.ok) {
        toast.success('已把代码填入下方原站编辑器');
      } else {
        setNotice({
          tone: 'warn',
          text: res?.error || '未在内嵌页面中找到代码编辑器，请等页面加载完成或切换到「提交页」后再试。',
        });
      }
    } catch (err) {
      setNotice({ tone: 'error', text: err?.message || '填充失败' });
    } finally {
      setFilling(false);
    }
  };

  const handleSyncCookies = async () => {
    if (!bridge) return;
    setSyncingCookies(true);
    try {
      const res = await sendRequest(BRIDGE_TYPES.SYNC_COOKIES, { platform });
      if (res?.ok) {
        toast.success(`已同步 ${urls.label} 登录 Cookie（处理 ${res.data?.updated ?? 0} 项），正在刷新内嵌页`);
        setFrameKey((k) => k + 1);
        fetchLanguages();
      } else {
        setNotice({ tone: 'warn', text: res?.error || '同步 Cookie 失败，请确认已在扩展选项中开启 Cookie 兼容' });
      }
    } catch (err) {
      setNotice({ tone: 'error', text: err?.message || '同步 Cookie 超时' });
    } finally {
      setSyncingCookies(false);
    }
  };

  const locateCaptcha = () => {
    setLoaded(true);
    if (urls.submitUrl && urls.submitUrl !== urls.statementUrl) setTab('submit');
    if (typeof window !== 'undefined') {
      window.requestAnimationFrame(() => {
        document.getElementById('origin-embed-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  };

  const handleCopyAndOpenFallback = async () => {
    const { code } = resolveCodeToSend();
    if (code && code.trim()) {
      try {
        await navigator.clipboard.writeText(code);
        toast.success('已复制当前代码，正在打开原站提交页');
      } catch {
        toast.info('正在打开原站提交页');
      }
    }
    window.open(urls.submitUrl || urls.statementUrl, '_blank', 'noopener,noreferrer');
  };

  const versionDiff = useMemo(
    () => (bridge ? describeExtensionVersionDiff(bridge.version, LATEST_EXTENSION_VERSION) : null),
    [bridge],
  );

  if (!cfg.enabled || !urls.statementUrl) return null;

  const iframeHeight = expanded ? Math.max(1080, customHeight || cfg.height) : customHeight || cfg.height;

  return (
    <Card
      id="origin-embed-panel"
      data-origin-panel="true"
      data-platform={platform}
      data-problem-id={problemId}
      data-bridge-ready={bridge ? 'true' : 'false'}
      data-bridge-version-status={versionDiff?.status || 'none'}
      data-frame-platform={framePlatform || ''}
      data-captcha-state={
        normalizeCaptchaState(captcha).present
          ? normalizeCaptchaState(captcha).passed
            ? 'passed'
            : 'pending'
          : 'none'
      }
      className="overflow-hidden"
    >
      <CardHeader className="gap-3 border-b pb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Globe className="text-primary size-4 shrink-0" />
              <CardTitle className="text-base">原站完整网页与站内提交</CardTitle>
              <Badge variant="secondary" className="gap-1.5 font-normal">
                <span className={`size-1.5 rounded-full ${platformMeta?.dot || 'bg-primary'}`} />
                {urls.label}
              </Badge>
              {bridge ? (
                versionDiff?.hasUpdate ? (
                  <Badge
                    data-ext-version-diff="outdated"
                    title={versionDiff.detail}
                    className="gap-1 border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                  >
                    <AlertTriangle className="size-3" />
                    扩展 {versionDiff.label}（有更新）
                  </Badge>
                ) : (
                  <Badge
                    data-ext-version-diff={versionDiff?.status || 'current'}
                    title={versionDiff?.detail}
                    className="gap-1 border-emerald-500/30 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                  >
                    <CheckCircle2 className="size-3" />
                    扩展已连接 {versionDiff?.label || `v${bridge.version || '1.0.0'}`}
                  </Badge>
                )
              ) : probeDone ? (
                <Badge variant="outline" className="text-muted-foreground gap-1">
                  <Puzzle className="size-3" />
                  需安装本地扩展
                </Badge>
              ) : (
                <Badge variant="outline" className="text-muted-foreground gap-1">
                  <Clock className="size-3" />
                  检测扩展中…
                </Badge>
              )}
              <VerdictBadge verdict={verdict} />
              <CaptchaBadge captcha={captcha} onLocate={locateCaptcha} />
            </div>
            <CardDescription className="truncate font-mono text-xs">{activeUrl}</CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {bridge ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleSyncCookies}
                  disabled={syncingCookies}
                  title="同步原站登录 Cookie（SameSite=None）并刷新内嵌网页"
                >
                  <KeyRound className="size-3.5" />
                  <span className="hidden sm:inline">{syncingCookies ? '同步中…' : '同步登录态'}</span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setLoaded(true);
                    setFrameKey((k) => k + 1);
                  }}
                  title="刷新内嵌原站网页"
                >
                  <RefreshCw className="size-3.5" />
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setExpanded((v) => !v)}
                  title={expanded ? '恢复默认高度' : '放大内嵌高度'}
                >
                  {expanded ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
                </Button>
              </>
            ) : null}
            <Button asChild size="sm" variant="ghost" title="原站内嵌设置">
              <Link href="/settings#origin">
                <Settings2 className="size-3.5" />
              </Link>
            </Button>
            <Button asChild size="sm" variant="outline">
              <a href={activeUrl} target="_blank" rel="noreferrer">
                新标签打开
                <ExternalLink className="size-3.5" />
              </a>
            </Button>
          </div>
        </div>

        {/* 视图切换 + 一键提交快捷条 */}
        {bridge ? (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="bg-muted/50 inline-flex rounded-lg border p-0.5">
              {[
                { id: 'statement', label: '原题完整页', icon: Globe },
                { id: 'submit', label: '提交页', icon: Send },
                { id: 'records', label: '我的提交', icon: History },
              ].map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setTab(item.id);
                      setLoaded(true);
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs transition-colors ${
                      active
                        ? 'bg-background text-foreground font-medium shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <Icon className="size-3.5" />
                    {item.label}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1">
                <select
                  aria-label="原站提交语言"
                  value={selectedLangId}
                  onChange={(e) => rememberLangChoice(e.target.value)}
                  disabled={langsLoading}
                  className="bg-background h-8 max-w-[14rem] rounded-md border px-2 text-xs outline-none focus:border-primary/60"
                >
                  {langs.length === 0 ? (
                    <option value="">{langsLoading ? '加载原站语言…' : '自动匹配语言'}</option>
                  ) : (
                    langs.map((l) => (
                      <option key={String(l.id)} value={String(l.id)}>
                        {l.label}
                      </option>
                    ))
                  )}
                </select>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-8 px-2"
                  onClick={fetchLanguages}
                  disabled={langsLoading}
                  title="重新从原站拉取可选语言"
                >
                  <RefreshCw className={`size-3.5 ${langsLoading ? 'animate-spin' : ''}`} />
                </Button>
              </div>

              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setUseManualCode((v) => !v)}
                title="不使用右侧 IDE 时，可展开此框直接粘贴代码提交"
              >
                <FileCode2 className="size-3.5" />
                {useManualCode ? '收起代码框' : '粘贴代码'}
                {useManualCode ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
              </Button>

              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={handleFillFrame}
                disabled={filling}
                title="把代码自动填入下方原站内嵌网页的编辑器"
              >
                {filling ? <Loader2 className="size-3.5 animate-spin" /> : <FileCode2 className="size-3.5" />}
                填码进原站
              </Button>

              {urls.supportsOneClickSubmit ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={handleOneClickSubmit}
                  disabled={submitting}
                  data-origin-oneclick-submit="true"
                >
                  {submitting ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
                  {submitting ? '提交中…' : '一键提交'}
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}

        {useManualCode && bridge ? (
          <div className="space-y-1.5 pt-1">
            <div className="text-muted-foreground flex items-center justify-between text-[11px]">
              <span>快捷提交代码框（启用后「一键提交」与「填码进原站」优先使用此处代码）</span>
              <button
                type="button"
                className="text-primary hover:underline"
                onClick={() => {
                  const snap = readEditorSnapshot(platform, problemId, storageKey);
                  if (snap.code) setManualCode(snap.code);
                }}
              >
                从右侧 IDE 载入
              </button>
            </div>
            <textarea
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder="在此粘贴要提交的源代码…"
              rows={7}
              className="bg-background w-full rounded-md border p-2.5 font-mono text-xs leading-relaxed outline-none focus:border-primary/60"
            />
          </div>
        ) : null}

        {versionDiff?.hasUpdate ? (
          <div
            role="status"
            data-ext-update-banner="true"
            className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-900 dark:text-amber-200"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2 font-medium">
                <AlertTriangle className="size-3.5 shrink-0" />
                <span>{versionDiff.detail}</span>
              </div>
              <a
                href={EXTENSION_DOWNLOAD_PATH}
                download="ac-bridge-extension.zip"
                className="border-amber-600/30 bg-background text-foreground hover:bg-muted inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors"
              >
                <Download className="size-3.5" />
                下载最新版 v{versionDiff.latest}
              </a>
            </div>
            {versionDiff.changes.length > 0 ? (
              <ul className="list-inside list-disc space-y-0.5 text-[11px] opacity-90">
                {versionDiff.changes.map((item) => (
                  <li key={item.version}>
                    <span className="font-mono font-medium">v{item.version}</span>：{item.summary}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}

        {notice ? (
          <div
            role="status"
            className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
              notice.tone === 'ok'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : notice.tone === 'error'
                  ? 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300'
            }`}
          >
            <div className="flex min-w-0 items-center gap-2">
              {notice.tone === 'ok' ? (
                <CheckCircle2 className="size-3.5 shrink-0" />
              ) : (
                <AlertTriangle className="size-3.5 shrink-0" />
              )}
              <span className="leading-relaxed">{notice.text}</span>
            </div>
            {verdict?.url ? (
              <a
                href={verdict.url}
                target="_blank"
                rel="noreferrer"
                className="shrink-0 font-medium underline underline-offset-2"
              >
                查看提交记录
              </a>
            ) : null}
          </div>
        ) : null}
      </CardHeader>

      <CardContent className="p-0">
        {bridge ? (
          loaded ? (
            <div className="bg-background relative w-full">
              <iframe
                ref={iframeRef}
                key={`${activeUrl}::${frameKey}`}
                src={activeUrl}
                title={`${urls.label} 原站网页 - ${problemId}`}
                style={{ height: `${iframeHeight}px` }}
                className="block w-full border-0 bg-white dark:bg-zinc-950"
                sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads"
                allow="clipboard-read; clipboard-write"
                referrerPolicy="no-referrer-when-downgrade"
              />
              <div className="bg-muted/30 text-muted-foreground flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2 text-[11px]">
                <span>提示：如果页面提示未登录或出现人机验证，直接在上方内嵌页面中登录/验证即可（扩展支持 Cookie SameSite 兼容同步）。</span>
                <div className="flex items-center gap-1.5">
                  {[560, 760, 980, 1200].map((h) => (
                    <button
                      key={h}
                      type="button"
                      onClick={() => {
                        setExpanded(false);
                        setCustomHeight(h);
                      }}
                      className={`rounded border px-1.5 py-0.5 transition-colors ${
                        iframeHeight === h
                          ? 'border-primary bg-primary/10 text-foreground font-medium'
                          : 'hover:text-foreground'
                      }`}
                    >
                      {h}px
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3 p-6">
              <div className="space-y-1">
                <p className="text-sm font-medium">原题网页已隐藏（避免每道题都加载整个原站页面）</p>
                <p className="text-muted-foreground text-xs">
                  点击上方「一键提交」时会自动打开 {urls.label} 的提交页；也可以点右侧按钮现在打开完整网页。
                  遇到人机验证时面板会自动展开，并在标题处显示「待完成 / 已通过」。
                </p>
              </div>
              <Button type="button" size="sm" variant="outline" onClick={() => setLoaded(true)}>
                <Globe className="size-3.5" />
                打开原题网页
              </Button>
            </div>
          )
        ) : (
          <div className="space-y-4 p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 flex-1 space-y-1.5">
                <p className="text-sm font-medium">安装「AC 题库 · 原站联动」浏览器扩展后，此处将直接内嵌 {urls.label} 完整原题网页</p>
                <p className="text-muted-foreground text-xs leading-relaxed">
                  由于原站响应头（X-Frame-Options / CSP）以及本站编译器跨域隔离（COEP / COOP），浏览器默认拦截跨站 iframe。
                  安装本地扩展后，仅对本站发起的子框架放行响应头并自动同步登录态，不修改你直接访问原站的行为，且支持全平台一键提交。
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" size="sm" variant="outline" onClick={probeExtension}>
                  <RefreshCw className="size-3.5" />
                  重新检测
                </Button>
                <Button type="button" size="sm" variant="secondary" onClick={handleCopyAndOpenFallback}>
                  <Copy className="size-3.5" />
                  复制代码去原站提交
                </Button>
                <Button asChild size="sm">
                  <a href={EXTENSION_DOWNLOAD_PATH} download="ac-bridge-extension.zip">
                    <Download className="size-3.5" />
                    下载扩展包 (.zip)
                  </a>
                </Button>
              </div>
            </div>

            <ol className="bg-muted/40 text-muted-foreground list-inside list-decimal space-y-1 rounded-lg border px-4 py-3 text-xs leading-relaxed">
              <li>下载上方扩展包并解压（或直接使用仓库本地目录 <code className="text-foreground font-mono">{EXTENSION_LOCAL_DIR}</code>）。</li>
              <li>在 Chrome / Edge 地址栏打开 <code className="text-foreground font-mono">chrome://extensions</code>，打开右上角「开发者模式」。</li>
              <li>点击「加载已解压的扩展程序」，选择该文件夹后刷新本页即可看到完整原站网页与一键提交按钮。</li>
            </ol>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
