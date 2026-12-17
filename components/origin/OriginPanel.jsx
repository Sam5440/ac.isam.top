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
  EXTENSION_LOCAL_DIR,
  installedVersionLabel,
  isBridgeMessage,
  LATEST_EXTENSION_VERSION,
  normalizeCaptchaState,
  normalizeOriginEmbed,
  preferredSubmissionLanguage,
} from '@/lib/origin-bridge.mjs';
import { classifyCaptchaState } from '@/lib/origin-adapters/captcha.mjs';
import { createBridgeFetch, getWebAdapter } from '@/lib/origin-adapters/index.mjs';
import { getOriginPlatform, resolveOriginUrls } from '@/lib/origin-platforms.mjs';
import { platformOf } from '@/lib/platforms';
import { toast } from '@/lib/toast';
import ExtensionActions from './ExtensionActions';
import PlatformSyncBar from './PlatformSyncBar';
import SubmissionTable from './SubmissionTable';
import { sendRequest, useSubmissions } from './submission-client';

const PROBE_GRACE_MS = 700;

function readEditorSnapshot(platform, problemId, storageKey) {
  const problemKey = `${platform}:${problemId}`;
  const liveCode = getCurrentCode(problemKey, { requireMatch: true });
  const liveLang = getCurrentEditorLang(problemKey);
  const cp = loadCpSettings();
  const siteLang = liveLang === 'python' || liveLang === 'cpp' ? liveLang : cp.defaultLang || 'cpp';
  if (liveLang) {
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

export default function OriginPanel(props) {
  return <ProblemOriginPanel key={`${props.platform}:${props.problemId}`} {...props} />;
}

function ProblemOriginPanel({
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
  const [editorLang, setEditorLang] = useState('cpp');
  const [choice, setChoice] = useState(null);
  const [useManualCode, setUseManualCode] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [filling, setFilling] = useState(false);
  const [syncingCookies, setSyncingCookies] = useState(false);
  const [notice, setNotice] = useState(null);
  const [captcha, setCaptcha] = useState(null);
  const [framePlatform, setFramePlatform] = useState(null);
  const [platformStatuses, setPlatformStatuses] = useState(null);
  const [authStatusLoading, setAuthStatusLoading] = useState(false);
  const [currentPlatformLive, setCurrentPlatformLive] = useState(null);

  const languageRequest = useRef(0);
  const authStatusRequest = useRef(0);
  const lastFocusRefresh = useRef(0);
  const iframeRef = useRef(null);

  // 切题或默认标签设置变更时重置状态
  useEffect(() => {
    setTab(cfg.defaultTab || 'statement');
  }, [cfg.defaultTab, platform, problemId]);

  useEffect(() => {
    setLoaded(Boolean(cfg.autoLoad));
  }, [cfg.autoLoad, platform, problemId]);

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

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;

    const onMessage = (event) => {
      if (event.source !== window || event.origin !== window.location.origin || !isBridgeMessage(event.data)) return;
      const { type, payload } = event.data;

      if (type === BRIDGE_TYPES.PROMPT_UNAVAILABLE) {
        toast.info('浏览器无法自动打开提示。请点击工具栏中的「AC 题库 · 原站联动」查看登录兼容设置。');
        return;
      }

      if (type === BRIDGE_TYPES.READY) {
        setBridge(payload || { impl: 'extension' });
        setProbeDone(true);
        return;
      }

      if (type === BRIDGE_TYPES.FRAME_STATE && payload) {
        if (payload.platform && payload.platform !== platform) return;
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
    };
  }, [platform, problemId, probeExtension]);

  const isThinBridge = useMemo(
    () => Boolean(Array.isArray(bridge?.caps) && bridge.caps.includes('fetch')),
    [bridge],
  );
  const supportsAuthStatus = useMemo(
    () => Boolean(Array.isArray(bridge?.caps) && bridge.caps.includes('AUTH_STATUS')),
    [bridge],
  );
  const submissions = useSubmissions(platform, problemId, urls, Boolean(bridge && cfg.enabled), isThinBridge);

  const refreshPlatformAuthStatus = useCallback(
    async ({ sync = true, resetLive = false } = {}) => {
      if (!bridge || !cfg.enabled || !supportsAuthStatus) return;
      if (resetLive) setCurrentPlatformLive(null);
      const request = ++authStatusRequest.current;
      setAuthStatusLoading(true);
      try {
        const res = await sendRequest(BRIDGE_TYPES.GET_AUTH_STATUS, { scope: 'platforms', sync });
        if (request !== authStatusRequest.current) return;
        if (res?.ok && Array.isArray(res.data?.platforms)) {
          setPlatformStatuses(res.data.platforms);
        }
      } catch {
        // 静默容错：网络或扩展暂不可用时保留上次状态
      } finally {
        if (request === authStatusRequest.current) setAuthStatusLoading(false);
      }
    },
    [bridge, cfg.enabled, supportsAuthStatus],
  );

  useEffect(() => {
    if (!bridge || !cfg.enabled || !supportsAuthStatus) return;
    refreshPlatformAuthStatus({ sync: true });
  }, [bridge, cfg.enabled, supportsAuthStatus, refreshPlatformAuthStatus]);

  const languageFor = (siteLang) => {
    if (choice && (useManualCode || choice.siteLang === siteLang)) {
      return langs.find((option) => String(option.id) === choice.id) || null;
    }
    return preferredSubmissionLanguage(langs, platform, siteLang, cfg.langMap, originSpec?.langHints);
  };

  // 扩展就绪后同步精简开关到 iframe，并拉取当前题目的语言列表
  const fetchLanguages = useCallback(async () => {
    if (!bridge || !cfg.enabled || !urls.submitUrl) return;
    const request = ++languageRequest.current;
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
      if (request !== languageRequest.current) return;
      if (res?.ok && Array.isArray(res.data?.languages) && res.data.languages.length > 0) {
        const list = res.data.languages;
        setLangs(list);
        const snap = readEditorSnapshot(platform, problemId, storageKey);
        setEditorLang(snap.siteLang);
        if (res.data?.loggedIn === false) {
          setCurrentPlatformLive('need_login');
          setNotice({
            tone: 'warn',
            text: `当前在 ${urls.label} 尚未登录，请先打开 ${urls.label} 官网或直接在下方内嵌网页中登录，然后点击「刷新语言」。`,
          });
        } else {
          if (res.data?.loggedIn === true) setCurrentPlatformLive('synced');
          setNotice((prev) => (prev?.tone === 'warn' ? null : prev));
        }
      } else if (res?.needUser === 'login') {
        setCurrentPlatformLive('need_login');
        setNotice({
          tone: 'warn',
          text: `尚未登录 ${urls.label}，请先前往 ${urls.label} 登录或在下方内嵌网页中登录后再试。`,
        });
      } else if (res?.needUser === 'captcha') {
        setCurrentPlatformLive('captcha');
        setNotice({
          tone: 'warn',
          text: `${urls.label} 需要人机验证，请先在下方内嵌网页中完成验证，再点刷新。`,
        });
      }
    } catch {
      // 静默容错：用户仍可直接在 iframe 中操作
    } finally {
      if (request === languageRequest.current) setLangsLoading(false);
    }
  }, [bridge, cfg.enabled, isThinBridge, platform, problemId, storageKey, urls]);

  useEffect(() => {
    if (!bridge) return;
    fetchLanguages();
  }, [bridge, fetchLanguages]);

  useEffect(() => {
    if (!bridge || !cfg.enabled || !supportsAuthStatus || typeof window === 'undefined') return undefined;
    const onReturn = () => {
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastFocusRefresh.current < 400) return;
      lastFocusRefresh.current = now;
      refreshPlatformAuthStatus({ sync: true, resetLive: true });
      fetchLanguages();
    };
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [bridge, cfg.enabled, supportsAuthStatus, refreshPlatformAuthStatus, fetchLanguages]);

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
    const snap = readEditorSnapshot(platform, problemId, storageKey);
    const siteLang = snap.siteLang === 'python' ? 'python' : 'cpp';
    setEditorLang(siteLang);
    setChoice({ id: langId, siteLang });
    const option = langs.find((item) => String(item.id) === langId);
    if (!option || !preferredSubmissionLanguage([option], platform, siteLang)) return;
    setSettings((prev) => {
      const prevCfg = normalizeOriginEmbed(prev.originEmbed);
      const nextMap = {
        ...prevCfg.langMap,
        [platform]: {
          ...(prevCfg.langMap?.[platform] || {}),
          [siteLang]: platform === 'luogu' && siteLang === 'cpp' ? `v2:${langId}` : langId,
        },
      };
      return { ...prev, originEmbed: normalizeOriginEmbed({ ...prevCfg, langMap: nextMap }) };
    });
  };

  const resolveCodeToSend = () => {
    const snap = readEditorSnapshot(platform, problemId, storageKey);
    setEditorLang(snap.siteLang);
    return { code: useManualCode ? manualCode : snap.code, siteLang: snap.siteLang, language: languageFor(snap.siteLang) };
  };

  const handleOneClickSubmit = async () => {
    if (!bridge || submitting || filling) return;
    // 需求：默认隐藏原站完整网页，只有点击提交按钮时才真正开始加载原站页面。
    setLoaded(true);
    setTab('submit');
    const { code, siteLang, language } = resolveCodeToSend();
    if (!code || !code.trim()) {
      setNotice({
        tone: 'warn',
        text: '当前编辑器没有代码，请先在右侧 IDE 写好代码，或展开下方的快捷代码框粘贴后再提交。',
      });
      return;
    }

    if (!language && (choice || langs.length)) {
      setNotice({ tone: 'warn', text: '原站没有匹配的语言，请重新选择后提交。' });
      return;
    }
    const langLabel = language?.label || (siteLang === 'python' ? 'Python（自动）' : 'C++（自动）');
    if (cfg.confirmSubmit && typeof window !== 'undefined') {
      const ok = window.confirm(`确认向 ${urls.label}（${problemId}）提交代码？\n语言：${langLabel}\n长度：${code.length} 字符`);
      if (!ok) return;
    }

    setSubmitting(true);
    setNotice(null);
    const initial = submissions.start({ language: langLabel, size: new TextEncoder().encode(code).length });

    try {
      const submitPayload = {
        platform,
        problemId,
        contestId: urls.contestId,
        problemIndex: urls.problemIndex,
        statementUrl: urls.statementUrl,
        submitUrl: urls.submitUrl,
        statusUrl: urls.statusUrl,
        langId: language?.id || null,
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
                submitUrl: urls.submitUrl,
                ...framePayload,
                triggerSubmit: true,
              }),
          })
        : await sendRequest(BRIDGE_TYPES.SUBMIT, submitPayload);

      const row = submissions.finish(initial, res);
      if (row.state === 'unknown') {
        setNotice({ tone: 'warn', text: '未能确认本次提交编号，请先在「我的提交」核实，避免重复提交。' });
      } else if (row.submissionId) {
        setCurrentPlatformLive('synced');
        toast.success(`已提交至 ${urls.label} · ${problemId} #${row.submissionId}`);
      } else if (res?.needUser === 'captcha' || res?.needUser === 'login') {
        setCurrentPlatformLive(res.needUser === 'captcha' ? 'captcha' : 'need_login');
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
        setNotice({
          tone: 'error',
          text: res?.error || '提交失败，请检查登录状态或直接在下方内嵌原站页面提交。',
        });
      }
    } catch (err) {
      submissions.finish(initial, { unconfirmed: true });
      setNotice({ tone: 'warn', text: `${err?.message || '与扩展通信失败'} 请先核对原站记录，避免重复提交。` });
    } finally {
      setSubmitting(false);
    }
  };

  const handleFillFrame = async () => {
    if (!bridge || submitting || filling) return;
    const { code, siteLang, language } = resolveCodeToSend();
    if (!code || !code.trim()) {
      toast.info('右侧 IDE 暂无可填充的代码');
      return;
    }
    if (!language && (choice || langs.length)) {
      setNotice({ tone: 'warn', text: '原站没有匹配的语言，请重新选择后填码。' });
      return;
    }
    setLoaded(true);
    setTab('submit');
    setNotice(null);
    setFilling(true);
    try {
      const res = await sendRequest(BRIDGE_TYPES.FILL_FRAME, {
        platform,
        problemId,
        problemIndex: urls.problemIndex,
        submitUrl: urls.submitUrl,
        langId: language?.id || null,
        siteLang,
        langHints: originSpec?.langHints || {},
        code,
      });
      if (res?.ok) {
        if (res.warning) setNotice({ tone: 'warn', text: res.warning });
        else toast.success('已把代码填入下方原站编辑器');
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
    if (bridge.cookieCompat === false) {
      if (!bridge.caps?.includes('loginPrompt')) {
        toast.info('请点击浏览器工具栏中的「AC 题库 · 原站联动」查看登录兼容设置。');
      }
      return;
    }
    setSyncingCookies(true);
    try {
      const res = await sendRequest(BRIDGE_TYPES.SYNC_COOKIES, { platform });
      if (res?.ok && res.data?.skipped) {
        probeExtension();
        toast.info('本次未同步，请检查扩展的登录兼容开关与所选平台。');
      } else if (res?.ok) {
        toast.success(`已同步 ${urls.label} 登录 Cookie（处理 ${res.data?.updated ?? 0} 项），正在刷新内嵌页`);
        setFrameKey((k) => k + 1);
        fetchLanguages();
        refreshPlatformAuthStatus({ sync: false, resetLive: true });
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
  const mergedPlatformStatuses = useMemo(() => {
    if (!Array.isArray(platformStatuses)) return null;
    if (!currentPlatformLive) return platformStatuses;
    return platformStatuses.map((item) => {
      if (item.id !== platform || item.state === 'compat_off') return item;
      // 仅允许 CF / CF Gym 在无 X-User Cookie 时凭实时页内会话态覆盖为已同步（支持未勾选记住登录的会话 Cookie）；
      // AtCoder / 牛客 / 洛谷必须持有真实登录 Cookie 才认作已同步，但实时检测出的未登录/验证码状态一律生效。
      if (
        currentPlatformLive === 'synced' &&
        !item.hasAuthCookie &&
        platform !== 'codeforces' &&
        platform !== 'cf-gyms'
      ) {
        return item;
      }
      return {
        ...item,
        state: currentPlatformLive,
        synced: currentPlatformLive === 'synced',
      };
    });
  }, [platformStatuses, currentPlatformLive, platform]);

  if (!cfg.enabled || !urls.statementUrl) return null;

  const iframeHeight = expanded ? Math.max(1080, customHeight || cfg.height) : customHeight || cfg.height;
  const loginOff = bridge?.cookieCompat === false;
  const loginPrompt = loginOff && bridge.caps?.includes('loginPrompt') ? 'first-use' : undefined;
  const loginLabel = loginOff ? '登录兼容设置' : syncingCookies ? '同步中…' : '同步登录态';
  const selectedLangId = languageFor(editorLang)?.id ?? '';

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
      <CardHeader className="gap-3 space-y-0 border-b p-3 sm:p-5">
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
                    扩展 {versionDiff.label}（需更新）
                  </Badge>
                ) : (
                  <Badge
                    data-ext-version-diff={versionDiff?.status || 'current'}
                    title={versionDiff?.detail}
                    className="gap-1 border-emerald-500/30 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                  >
                    <CheckCircle2 className="size-3" />
                    扩展已连接 {versionDiff?.label || installedVersionLabel(bridge.version)}
                  </Badge>
                )
              ) : probeDone ? (
                <Badge variant="outline" className="text-muted-foreground gap-1">
                  <Puzzle className="size-3" />
                  扩展未连接
                </Badge>
              ) : (
                <Badge variant="outline" className="text-muted-foreground gap-1">
                  <Clock className="size-3" />
                  检测扩展中…
                </Badge>
              )}
              <CaptchaBadge captcha={captcha} onLocate={locateCaptcha} />
              <ExtensionActions className="ml-auto" />
            </div>
        <SubmissionTable rows={submissions.rows} refresh={submissions.refresh} platform={platform} urls={urls} connected={Boolean(bridge)} />
        {versionDiff?.hasUpdate ? (
          <div
            role="status"
            data-ext-update-banner="true"
            className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-900 dark:text-amber-200"
          >
            <div className="flex min-w-0 items-center gap-2 font-medium">
              <AlertTriangle className="size-3.5 shrink-0" />
              <span>{versionDiff.detail}</span>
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
            <p className="text-[11px] leading-relaxed opacity-90">
              点上方「Edge 商店安装 / 更新」等待浏览器自动更新，或下载扩展包后解压，在 chrome://extensions / edge://extensions 点该扩展的「重新加载」。
            </p>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardDescription className="min-w-0 flex-1 basis-56 truncate font-mono text-xs">{activeUrl}</CardDescription>

          <div className="flex flex-wrap items-center gap-1.5">
            {bridge ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleSyncCookies}
                  data-login-prompt={loginPrompt && 'manual'}
                  disabled={syncingCookies}
                  title={loginOff ? '查看可选的登录兼容设置' : '同步原站登录 Cookie 并刷新内嵌网页'}
                  aria-label={loginLabel}
                >
                  <KeyRound className="size-3.5" />
                  <span className="hidden sm:inline">{loginLabel}</span>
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
                  data-login-prompt={loginPrompt}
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
            <div className="bg-muted/50 inline-flex flex-wrap rounded-lg border p-0.5">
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
                    data-login-prompt={loginPrompt}
                    type="button"
                    onClick={() => {
                      setTab(item.id);
                      setLoaded(true);
                    }}
                    className={`inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs transition-colors sm:px-2.5 ${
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
              <div className="flex min-w-0 items-center gap-1">
                <select
                  aria-label="原站提交语言"
                  value={selectedLangId}
                  onFocus={() => setEditorLang(readEditorSnapshot(platform, problemId, storageKey).siteLang)}
                  onChange={(e) => rememberLangChoice(e.target.value)}
                  disabled={langsLoading || submitting || filling}
                  className="bg-background h-8 min-w-0 max-w-[14rem] rounded-md border px-2 text-xs outline-none focus:border-primary/60"
                >
                  {!selectedLangId && <option value="" disabled>{langsLoading ? '加载原站语言…' : langs.length ? '请选择语言' : '自动匹配语言'}</option>}
                  {langs.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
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
                data-login-prompt={loginPrompt}
                disabled={filling || submitting}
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
                  disabled={submitting || filling}
                  data-origin-oneclick-submit="true"
                  data-login-prompt={loginPrompt}
                >
                  {submitting ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
                  {submitting ? '提交中…' : '一键提交'}
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}

        {bridge ? (
          <PlatformSyncBar
            currentPlatform={platform}
            currentLabel={urls.label}
            currentLoginUrl={urls.loginUrl}
            statuses={mergedPlatformStatuses}
            loading={authStatusLoading}
            supported={supportsAuthStatus}
            onRefresh={() => {
              refreshPlatformAuthStatus({ sync: true, resetLive: true });
              fetchLanguages();
            }}
          />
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
              <Button type="button" size="sm" variant="outline" onClick={() => setLoaded(true)} data-login-prompt={loginPrompt}>
                <Globe className="size-3.5" />
                打开原题网页
              </Button>
            </div>
          )
        ) : (
          <div className="space-y-4 p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 flex-1 space-y-1.5">
                <p className="text-sm font-medium">连接扩展后，可以在这里查看 {urls.label} 原题并提交代码</p>
                <p className="text-muted-foreground text-xs leading-relaxed">
                  用上方「Edge 商店安装 / 更新」安装「AC 题库 · 原站内嵌与一键提交」，或点上方「手动下载扩展包」按下面步骤手动安装。安装后刷新本页。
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
              </div>
            </div>

            <ol className="bg-muted/40 text-muted-foreground list-inside list-decimal space-y-1 rounded-lg border px-4 py-3 text-xs leading-relaxed">
              <li>
                点上方「手动下载扩展包」得到 ZIP 并解压到固定文件夹（开发时也可用仓库目录{' '}
                <code className="text-foreground font-mono">{EXTENSION_LOCAL_DIR}</code>）。
              </li>
              <li>
                在 Chrome / Edge 地址栏打开 <code className="text-foreground font-mono">chrome://extensions</code>（Edge 为{' '}
                <code className="text-foreground font-mono">edge://extensions</code>），打开「开发者模式」。
              </li>
              <li>点「加载已解压的扩展程序」并选择解压后的文件夹，回到本页点「重新检测」。</li>
            </ol>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
