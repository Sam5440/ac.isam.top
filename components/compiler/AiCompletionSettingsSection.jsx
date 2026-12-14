'use client';

/**
 * 「AI 代码补全」完整配置区块（设置 →「AI 助手」分区）：
 *  - 在线模型（DeepSeek FIM / OpenAI Chat / OpenAI FIM / Ollama）与浏览器内
 *    WebGPU 本地模型（WebLLM）双模式切换，字段彻底隔离互不污染；
 *  - 实时响应全局服务商（aiProviders）与模块分配（aiAssign.completion），
 *    无需点击「添加平台」即可直接使用；同时支持保存多套方案一键切换；
 *  - 内置端点预览、模型挑选、连接测试、WebGPU 预检与模型加载进度、
 *    防抖/流式/温度/Token 上限与停止词控制，以及用量统计与可检索诊断日志。
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Cloud,
  Copy,
  Cpu,
  Download,
  FileText,
  HelpCircle,
  Keyboard,
  Laptop,
  Pencil,
  PlugZap,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';

import { useSettings } from '@/components/settings';
import { ModelCombobox } from '@/components/settings/ModuleAssignPicker';
import {
  Advanced,
  Field,
  Group,
  Pad,
  SegButtons,
  SmallButton,
  SwitchRow,
  inputCls,
} from '@/components/settings/controls';
import { Spinner } from '@/components/ui/LoadingOverlay';
import {
  isLocalHost,
  normalizeAssign,
  normalizeProviders,
  providerReady,
} from '@/lib/ai-providers';
import {
  AI_SETTINGS_CHANGED_EVENT,
  DEFAULT_WEBLLM_MODEL,
  applyCompletionPreset,
  createCompletionProfile,
  deleteCompletionProfile,
  isCompletionReady,
  loadAiSettings,
  saveAiSettings,
  switchCompletionProfile,
} from '@/lib/ai/ai-settings';
import { FIM_TEMPLATES, fimTemplateById } from '@/lib/ai/fimTemplates';
import {
  clearLogs,
  exportLogsText,
  getLogEntries,
  logTags,
  subscribeLogs,
} from '@/lib/ai/logger';
import { AI_PRESETS, fetchModelList } from '@/lib/ai/providers';
import {
  fmtTokens,
  getTokenStats,
  resetTokenStats,
  subscribeTokenStats,
} from '@/lib/ai/tokenStats';
import {
  WEBLLM_MODELS,
  getWebllmEngine,
  getWebllmPreflight,
  getWebllmStatus,
  isWebllmReady,
  stopWebllmEngine,
  subscribeWebllmStatus,
  webllmPreflight,
} from '@/lib/ai/webllm';
import { truncate } from '@/lib/compiler/diff';
import { toast } from '@/lib/toast';

const ONLINE_API_TYPES = [
  {
    id: 'deepseek-fim',
    label: 'DeepSeek FIM（/beta/completions）',
    hint: '服务端原生拼接 prefix/suffix 并默认流式返回，补全质量最佳',
  },
  {
    id: 'openai-chat',
    label: 'OpenAI 兼容对话（/chat/completions）',
    hint: '适用于 GPT、SiliconFlow、Ollama OpenAI 层等通用 Instruct 模型',
  },
  {
    id: 'openai-completion',
    label: 'OpenAI 兼容补全（/completions）',
    hint: '适用于 Tabby、llama.cpp、vLLM 等纯 FIM Base 模型端点',
  },
  {
    id: 'ollama',
    label: 'Ollama 原生（/api/generate）',
    hint: '直连本机 Ollama raw 模式发送 FIM 模板，免 API Key',
  },
];

const API_SHORT_LABEL = {
  'deepseek-fim': 'DeepSeek FIM',
  'openai-chat': 'OpenAI Chat',
  'openai-completion': 'OpenAI FIM',
  ollama: 'Ollama',
  webllm: 'WebGPU',
};

const LV_META = {
  debug: {
    label: '调试',
    cls: 'bg-muted text-muted-foreground',
  },
  info: {
    label: '信息',
    cls: 'bg-sky-500/10 text-sky-700 dark:text-sky-300',
  },
  warn: {
    label: '警告',
    cls: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
  },
  error: {
    label: '错误',
    cls: 'bg-red-500/10 text-red-700 dark:text-red-300',
  },
};

function DraftNumberInput({
  value,
  min,
  max,
  step = 1,
  fallback,
  integer = false,
  precision = 2,
  ariaLabel,
  placeholder,
  suffix,
  className = '',
  onCommit,
}) {
  const formatVal = (v) =>
    v === '' || v === null || v === undefined ? String(fallback) : String(v);
  const [draft, setDraft] = useState(() => formatVal(value));
  const [prevValue, setPrevValue] = useState(value);
  const inputRef = useRef(null);

  if (prevValue !== value) {
    setPrevValue(value);
    if (typeof document === 'undefined' || document.activeElement !== inputRef.current) {
      setDraft(formatVal(value));
    }
  }

  const commit = () => {
    const trimmed = draft.trim();
    if (trimmed === '') {
      setDraft(String(fallback));
      onCommit(fallback);
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setDraft(formatVal(value));
      return;
    }
    const bounded = Math.min(max, Math.max(min, parsed));
    const finalVal = integer
      ? Math.round(bounded)
      : Number((Math.round(bounded / step) * step).toFixed(precision));
    setDraft(String(finalVal));
    onCommit(finalVal);
  };

  return (
    <div className="flex items-center gap-1.5">
      <input
        ref={inputRef}
        type="number"
        min={min}
        max={max}
        step={step}
        aria-label={ariaLabel}
        placeholder={placeholder}
        className={`${inputCls} tabular-nums ${className}`}
        value={draft}
        onChange={(e) => {
          const raw = e.target.value;
          setDraft(raw);
          if (raw.trim() === '') return;
          const n = Number(raw);
          if (Number.isFinite(n) && n >= min && n <= max) {
            const normalized = integer ? Math.round(n) : Number(n.toFixed(precision));
            onCommit(normalized);
          }
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
          }
        }}
      />
      {suffix && <span className="text-muted-foreground shrink-0 text-xs">{suffix}</span>}
    </div>
  );
}

/** AI Token 用量统计面板（4 项汇总卡片 + 明细表 + 清零）。 */
function TokenStatsPanel({ activeId }) {
  const [, setVer] = useState(0);
  useEffect(() => subscribeTokenStats(() => setVer((v) => v + 1)), []);
  const stats = getTokenStats();
  const rows = Object.entries(stats.profiles)
    .map(([id, p]) => ({ id, ...p }))
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

  const total = rows.reduce(
    (acc, p) => ({
      prompt: acc.prompt + (p.prompt || 0),
      completion: acc.completion + (p.completion || 0),
      promptEst: acc.promptEst + (p.promptEst || 0),
      completionEst: acc.completionEst + (p.completionEst || 0),
      promptCacheHit: acc.promptCacheHit + (p.promptCacheHit || 0),
      promptCacheMiss: acc.promptCacheMiss + (p.promptCacheMiss || 0),
      requests: acc.requests + (p.requests || 0),
      errors: acc.errors + (p.errors || 0),
    }),
    {
      prompt: 0,
      completion: 0,
      promptEst: 0,
      completionEst: 0,
      promptCacheHit: 0,
      promptCacheMiss: 0,
      requests: 0,
      errors: 0,
    },
  );
  const totalTok = total.prompt + total.completion + total.promptEst + total.completionEst;
  const cacheTotal = total.promptCacheHit + total.promptCacheMiss;
  const cacheHitRate = cacheTotal > 0 ? `${Math.round((total.promptCacheHit / cacheTotal) * 100)}%` : '—';

  const doReset = (id) => {
    const label = id
      ? `方案「${rows.find((r) => r.id === id)?.name || '默认方案'}」的用量统计`
      : '全部方案的 Token 用量统计';
    if (!window.confirm(`确定清零${label}？此操作不可撤销。`)) return;
    resetTokenStats(id);
    toast.success(`已清零${id ? '该方案' : '全部'}用量统计`);
  };

  const num = (n, est) => (
    <span title={est ? `其中 ${est} tokens 来自本地估算（响应未上报 usage）` : undefined}>
      {est ? '≈' : ''}
      {fmtTokens((n || 0) + (est || 0))}
    </span>
  );

  return (
    <div className="space-y-3 rounded-lg border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Activity className="text-primary size-4" />
          <p className="text-xs font-semibold">AI 补全 Token 用量统计</p>
        </div>
        {rows.length > 0 && (
          <SmallButton tone="danger" onClick={() => doReset(null)}>
            <Trash2 className="size-3.5" />
            清零全部
          </SmallButton>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="text-muted-foreground text-xs leading-relaxed">
          尚无用量记录 —— 在编辑器触发 AI 补全后，这里会按方案累计真实 Token 与缓存命中率。
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="bg-background/70 rounded-md border px-2.5 py-2">
              <p className="text-muted-foreground text-[10px]">总补全请求</p>
              <p className="mt-0.5 text-sm font-semibold tabular-nums">{total.requests}</p>
            </div>
            <div className="bg-background/70 rounded-md border px-2.5 py-2">
              <p className="text-muted-foreground text-[10px]">累计 Tokens</p>
              <p className="mt-0.5 text-sm font-semibold tabular-nums">{fmtTokens(totalTok)}</p>
            </div>
            <div className="bg-background/70 rounded-md border px-2.5 py-2">
              <p className="text-muted-foreground text-[10px]">提示缓存命中</p>
              <p className="mt-0.5 text-sm font-semibold tabular-nums">{cacheHitRate}</p>
            </div>
            <div className="bg-background/70 rounded-md border px-2.5 py-2">
              <p className="text-muted-foreground text-[10px]">失败次数</p>
              <p className={`mt-0.5 text-sm font-semibold tabular-nums ${total.errors ? 'text-red-600 dark:text-red-400' : ''}`}>
                {total.errors}
              </p>
            </div>
          </div>

          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-left text-[11px]">
              <thead className="bg-muted/40 text-muted-foreground">
                <tr>
                  <th className="px-2.5 py-1.5 font-medium">方案</th>
                  <th className="px-2.5 py-1.5 font-medium">模型</th>
                  <th className="px-2.5 py-1.5 font-medium">请求</th>
                  <th className="px-2.5 py-1.5 font-medium">失败</th>
                  <th className="px-2.5 py-1.5 font-medium">提示 tok</th>
                  <th className="px-2.5 py-1.5 font-medium">补全 tok</th>
                  <th className="px-2.5 py-1.5 font-medium">合计</th>
                  <th className="px-2.5 py-1.5 font-medium">最近延迟</th>
                  <th className="px-2.5 py-1.5 font-medium">缓存命中</th>
                  <th className="px-2.5 py-1.5 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => {
                  const isCurrent = p.id === (activeId || 'default');
                  const rowCacheTotal = (p.promptCacheHit || 0) + (p.promptCacheMiss || 0);
                  return (
                    <tr
                      key={p.id}
                      className={`border-t ${isCurrent ? 'text-foreground' : 'text-muted-foreground'}`}
                    >
                      <td className="px-2.5 py-1.5 whitespace-nowrap">
                        {p.name || '直接配置'}
                        {isCurrent && (
                          <span className="bg-primary/10 text-primary ml-1.5 rounded px-1 py-0.5 text-[10px] font-medium">
                            使用中
                          </span>
                        )}
                      </td>
                      <td className="px-2.5 py-1.5 font-mono whitespace-nowrap">{p.model || '—'}</td>
                      <td className="px-2.5 py-1.5 tabular-nums">{p.requests}</td>
                      <td className={`px-2.5 py-1.5 tabular-nums ${p.errors ? 'text-red-600 dark:text-red-400' : ''}`}>
                        {p.errors || '—'}
                      </td>
                      <td className="px-2.5 py-1.5 tabular-nums">{num(p.prompt, p.promptEst)}</td>
                      <td className="px-2.5 py-1.5 tabular-nums">{num(p.completion, p.completionEst)}</td>
                      <td className="px-2.5 py-1.5 font-medium tabular-nums">
                        {fmtTokens(
                          (p.prompt || 0) +
                            (p.completion || 0) +
                            (p.promptEst || 0) +
                            (p.completionEst || 0),
                        )}
                      </td>
                      <td className="px-2.5 py-1.5 tabular-nums">
                        {p.lastLatencyMs ? `${p.lastLatencyMs}ms` : '—'}
                      </td>
                      <td
                        className="px-2.5 py-1.5 tabular-nums"
                        title={`命中 ${p.promptCacheHit || 0} · 未命中 ${p.promptCacheMiss || 0}`}
                      >
                        {rowCacheTotal
                          ? `${fmtTokens(p.promptCacheHit || 0)} / ${fmtTokens(rowCacheTotal)}`
                          : '—'}
                      </td>
                      <td className="px-2.5 py-1.5 text-right">
                        <button
                          type="button"
                          onClick={() => doReset(p.id)}
                          className="text-muted-foreground hover:text-foreground cursor-pointer rounded border px-1.5 py-0.5 text-[10px] transition-colors"
                        >
                          清零
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <p className="text-muted-foreground text-[11px]">
            统计始于 {new Date(stats.since || Date.now()).toLocaleDateString('zh-CN')}；带「≈」表示接口未返回 usage 而按字符数估算。
          </p>
        </>
      )}
    </div>
  );
}

function fmtLogTime(ts) {
  const d = new Date(ts);
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

/** 诊断日志查看器（支持模块/级别过滤、关键字搜索、复制与导出）。 */
function LogViewerPanel() {
  const [, setVer] = useState(0);
  useEffect(() => subscribeLogs(() => setVer((v) => v + 1)), []);
  const [tag, setTag] = useState('');
  const [level, setLevel] = useState('');
  const [query, setQuery] = useState('');
  const [copied, setCopied] = useState(false);

  const all = getLogEntries({
    tag: tag || undefined,
    level: level || undefined,
    q: query.trim() || undefined,
  });
  const shown = all.slice(-150).reverse();
  const tags = logTags();

  const doCopy = async () => {
    const text = exportLogsText();
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast.success(`已复制 ${getLogEntries().length} 条日志到剪贴板`);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('自动复制失败，请使用「导出 .txt」或手动选择文本');
    }
  };

  const doExport = () => {
    const text = exportLogsText();
    if (!text) {
      toast.info('暂无可导出的日志');
      return;
    }
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ac-ai-logs-${new Date().toISOString().slice(0, 10)}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success('已导出诊断日志');
  };

  const doClear = () => {
    const count = getLogEntries().length;
    if (!count) {
      toast.info('当前没有可清空的日志');
      return;
    }
    if (!window.confirm(`确定清空全部诊断日志（共 ${count} 条）？`)) return;
    clearLogs();
    toast.info('已清空诊断日志');
  };

  return (
    <div className="space-y-2.5 rounded-lg border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <FileText className="text-primary size-4" />
          <p className="text-xs font-semibold">诊断日志（AI 补全与 WebGPU）</p>
        </div>
        <span className="text-muted-foreground text-[11px] tabular-nums">
          显示 {shown.length} / 匹配 {all.length} 条
        </span>
      </div>

      <p className="text-muted-foreground text-[11px] leading-relaxed">
        自动记录 <code className="bg-muted rounded px-1">ai/webllm</code>、
        <code className="bg-muted rounded px-1">ai/provider</code>、
        <code className="bg-muted rounded px-1">ai/inline</code> 状态（最多保留 1200 条，API Key 与源码不会写入日志）。
      </p>

      <div className="flex flex-wrap items-center gap-1.5">
        <select
          className={`${inputCls} h-8 w-auto py-1 text-xs`}
          value={tag}
          onChange={(e) => setTag(e.target.value)}
          aria-label="按模块过滤日志"
        >
          <option value="">全部模块</option>
          {tags.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>

        <select
          className={`${inputCls} h-8 w-auto py-1 text-xs`}
          value={level}
          onChange={(e) => setLevel(e.target.value)}
          aria-label="按级别过滤日志"
        >
          <option value="">全部级别</option>
          {Object.entries(LV_META).map(([k, v]) => (
            <option key={k} value={k}>
              {v.label}
            </option>
          ))}
        </select>

        <div className="relative min-w-[140px] flex-1">
          <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2" />
          <input
            className={`${inputCls} h-8 py-1 pl-8 text-xs`}
            placeholder="搜索日志关键词…"
            aria-label="搜索诊断日志"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <SmallButton onClick={doCopy}>
          {copied ? <Check className="size-3.5 text-emerald-600 dark:text-emerald-400" /> : <Copy className="size-3.5" />}
          {copied ? '已复制' : '复制全部'}
        </SmallButton>
        <SmallButton onClick={doExport}>
          <Download className="size-3.5" />
          导出 .txt
        </SmallButton>
        <SmallButton onClick={doClear}>
          <Trash2 className="size-3.5" />
          清空
        </SmallButton>
      </div>

      <div className="bg-background max-h-56 overflow-auto rounded-md border p-2.5 font-mono text-[11px] leading-relaxed">
        {shown.length === 0 ? (
          <p className="text-muted-foreground py-2 text-center font-sans text-xs">
            暂无匹配日志 —— 在编辑器触发补全或加载本地模型后这里会出现记录
          </p>
        ) : (
          <div className="space-y-1">
            {shown.map((e, i) => {
              const lv = LV_META[e.level] || LV_META.info;
              return (
                <div key={`${e.ts}-${i}`} className="break-all">
                  <span className="text-muted-foreground">{fmtLogTime(e.ts)}</span>{' '}
                  <span className="text-muted-foreground">[{e.tag}]</span>{' '}
                  <span className={`inline-block rounded px-1 py-0 text-[10px] font-sans font-medium ${lv.cls}`}>
                    {lv.label}
                  </span>{' '}
                  <span className="text-foreground">{e.msg}</span>
                  {e.data !== undefined && (
                    <span className="text-muted-foreground">
                      {' '}
                      {typeof e.data === 'string' ? e.data : JSON.stringify(e.data)}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export default function AiCompletionSettingsSection() {
  const { settings, setSettings } = useSettings();
  const [ai, setAi] = useState(null);
  const [testState, setTestState] = useState(null); // null | 'testing' | { ok, msg }
  const [showFimHelp, setShowFimHelp] = useState(false);
  const [renamingId, setRenamingId] = useState(null);
  const [renameDraft, setRenameDraft] = useState('');
  const lastOnlineApiTypeRef = useRef('openai-chat');

  const [wlStatus, setWlStatus] = useState(() =>
    typeof window === 'undefined' ? { state: 'idle' } : getWebllmStatus(),
  );
  useEffect(() => subscribeWebllmStatus(() => setWlStatus(getWebllmStatus())), []);

  const [gpuCheck, setGpuCheck] = useState(() =>
    typeof window === 'undefined' ? null : getWebllmPreflight(),
  );

  // 实时同步全局服务商 / 模块分配与本机补全设置
  useEffect(() => {
    const sync = () => setAi(loadAiSettings(undefined, settings));
    sync();
    window.addEventListener(AI_SETTINGS_CHANGED_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(AI_SETTINGS_CHANGED_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, [settings]);

  useEffect(() => {
    if (ai?.apiType && ai.apiType !== 'webllm') {
      lastOnlineApiTypeRef.current = ai.apiType;
    }
  }, [ai?.apiType]);

  const runPreflight = () => {
    webllmPreflight()
      .then((r) => setGpuCheck(r))
      .catch(() => {});
  };

  useEffect(() => {
    if (!ai || ai.apiType !== 'webllm') return;
    let alive = true;
    webllmPreflight()
      .then((r) => {
        if (alive) setGpuCheck(r);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [ai?.apiType]);

  const providers = normalizeProviders(settings.aiProviders);
  const compAssign = normalizeAssign(settings.aiAssign?.completion);
  const activeProvider = providers.list.find((p) => p.id === providers.activeId) || null;
  const selectedProviderId =
    !compAssign.providerId || compAssign.providerId === 'auto'
      ? providers.activeId
      : compAssign.providerId;
  const selectedProvider = providers.list.find((p) => p.id === selectedProviderId) || null;
  const providerModels = selectedProvider?.models || [];

  const onlinePresets = useMemo(
    () => AI_PRESETS.filter((p) => p.category !== 'webgpu'),
    [],
  );

  if (!ai) return null;

  const updateAi = (patchOrFn) => {
    const latest = loadAiSettings(undefined, settings);
    const next =
      typeof patchOrFn === 'function' ? patchOrFn(latest) : { ...latest, ...patchOrFn };
    saveAiSettings(next);
    setAi(loadAiSettings(undefined, settings));
  };

  const patchCompletionAssign = (assignPatch) => {
    setSettings((prev) => ({
      ...prev,
      aiAssign: {
        ...(prev.aiAssign || {}),
        completion: {
          ...normalizeAssign(prev.aiAssign?.completion),
          ...assignPatch,
        },
      },
    }));
    // 若当前已有选中方案且为在线模式，顺带记忆其绑定的服务商/模型引用
    if (ai.activeId && ai.apiType !== 'webllm') {
      const refPatch = {};
      if ('providerId' in assignPatch) refPatch.providerId = assignPatch.providerId;
      if ('model' in assignPatch) refPatch.modelRef = assignPatch.model;
      if (Object.keys(refPatch).length) updateAi(refPatch);
    }
  };

  const resetTest = () => setTestState(null);
  const isWebllm = ai.apiType === 'webllm';
  const readyState = isCompletionReady(ai);
  const currentTpl = fimTemplateById(ai.fimTemplate);

  const switchMode = (targetMode) => {
    resetTest();
    if (targetMode === 'webllm') {
      updateAi((cur) => ({
        ...cur,
        apiType: 'webllm',
        webllmModel: cur.webllmModel || DEFAULT_WEBLLM_MODEL,
      }));
      return;
    }
    const onlineFallback =
      lastOnlineApiTypeRef.current && lastOnlineApiTypeRef.current !== 'webllm'
        ? lastOnlineApiTypeRef.current
        : 'openai-chat';
    updateAi((cur) => ({
      ...cur,
      apiType: cur.apiType === 'webllm' ? onlineFallback : cur.apiType,
    }));
  };

  const addProfile = () => {
    const profile = createCompletionProfile(`方案 ${ai.profiles.length + 1}`, {
      apiType: ai.apiType,
      fimTemplate: ai.fimTemplate,
      customTemplate: ai.customTemplate,
      temperature: ai.temperature,
      maxTokens: ai.maxTokens,
      downloadSource: ai.downloadSource,
      webllmModel: ai.webllmModel,
      stream: ai.stream,
      stopOverrides: ai.stopOverrides,
      providerId: ai.apiType !== 'webllm' ? compAssign.providerId : '',
      modelRef: ai.apiType !== 'webllm' ? compAssign.model : '',
    });
    updateAi((cur) => ({
      ...cur,
      ...profile,
      activeId: profile.id,
      profiles: [...cur.profiles, profile],
    }));
    resetTest();
    toast.success(`已保存方案「${profile.name}」`);
  };

  const switchProfile = (profileId) => {
    const { nextAi, assignPatch } = switchCompletionProfile(ai, profileId);
    saveAiSettings(nextAi);
    setAi(loadAiSettings(undefined, settings));
    if (assignPatch) {
      setSettings((prev) => ({
        ...prev,
        aiAssign: {
          ...(prev.aiAssign || {}),
          completion: {
            ...normalizeAssign(prev.aiAssign?.completion),
            ...assignPatch,
          },
        },
      }));
    }
    resetTest();
  };

  const copyProfile = (p) => {
    const cloned = createCompletionProfile(`${p.name || '未命名'} 副本`, p);
    updateAi((cur) => ({
      ...cur,
      ...cloned,
      activeId: cloned.id,
      profiles: [...cur.profiles, cloned],
    }));
    resetTest();
    toast.success(`已复制方案「${p.name || '未命名'}」`);
  };

  const removeProfile = (p) => {
    const nextAi = deleteCompletionProfile(ai, p.id);
    saveAiSettings(nextAi);
    setAi(loadAiSettings(undefined, settings));
    resetTest();
    toast.info(
      nextAi.profiles.length === 0
        ? '已删除最后一个方案，已恢复默认参数'
        : `已删除方案「${p.name || '未命名'}」`,
    );
  };

  const commitRename = (p) => {
    const name = renameDraft.trim();
    setRenamingId(null);
    if (!name || name === p.name) return;
    if (p.id === ai.activeId) {
      updateAi({ name });
    } else {
      updateAi((cur) => ({
        ...cur,
        profiles: cur.profiles.map((x) => (x.id === p.id ? { ...x, name } : x)),
      }));
    }
  };

  const applyPreset = (preset) => {
    const nextAi = applyCompletionPreset(ai, preset);
    saveAiSettings(nextAi);
    setAi(loadAiSettings(undefined, settings));
    setTestState({
      ok: true,
      msg: `已套用「${preset.label}」预设，请确认服务商与模型或点击「测试连接」验证。`,
    });
    toast.success(`已套用预设「${preset.label}」`);
  };

  const doTestOrLoad = async () => {
    setTestState('testing');
    if (isWebllm) {
      toast.info('正在加载本地 WebGPU 模型（首次需下载权重）…');
      try {
        const eng = await getWebllmEngine(
          ai.webllmModel,
          (r) => {
            const pct = Number.isFinite(r?.progress) ? `${(r.progress * 100).toFixed(0)}%` : '';
            setTestState({ ok: true, msg: `加载中 ${pct} ${r?.text ?? ''}`.trim() });
          },
          { downloadSource: ai.downloadSource ?? 'auto' },
        );
        if (!eng) {
          setTestState({
            ok: false,
            msg: '加载已停止（已下载分片仍保存在浏览器缓存，可随时继续）',
          });
          return;
        }
        setTestState({
          ok: true,
          msg: '本地模型已就绪（权重已缓存，刷新页面无需重新下载）',
        });
        toast.success('本地模型已就绪');
      } catch (exn) {
        const msg = truncate(exn?.message ?? String(exn), 200);
        setTestState({ ok: false, msg });
        toast.error(`本地模型加载失败：${truncate(msg, 80)}`);
      }
      return;
    }

    const t0 = Date.now();
    try {
      toast.info('正在测试补全接口连接…');
      const models = await fetchModelList(ai);
      const ms = Date.now() - t0;
      setTestState({
        ok: true,
        msg: `连接成功（耗时 ${ms}ms，发现 ${models.length} 个模型 · 实际请求 ${ai.resolvedEndpoint || ai.baseUrl}）`,
      });
      toast.success(`连接成功：发现 ${models.length} 个模型`);
    } catch (exn) {
      const msg = truncate(exn?.message ?? String(exn), 200);
      setTestState({ ok: false, msg });
      toast.error(`连接失败：${truncate(msg, 80)}`);
    }
  };

  const streamValue =
    ai.stream === true ? 'on' : ai.stream === false ? 'off' : 'auto';
  const webllmReady = isWebllmReady(ai.webllmModel);
  const loadingProgressPct =
    wlStatus.state === 'loading' && Number.isFinite(wlStatus.progress?.progress)
      ? Math.round(wlStatus.progress.progress * 100)
      : null;

  return (
    <div className="space-y-6">
      <Group
        id="ai-completion"
        title="AI 代码补全"
        desc="编辑器内灰色幽灵文本补全：Tab 接受，Alt+\ 手动触发。支持在线模型（OpenAI 兼容 / Ollama / DeepSeek FIM）与浏览器内本地模型（WebGPU）。"
        right={
          <span
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
              !ai.enabled
                ? 'bg-muted text-muted-foreground'
                : readyState.ready
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
            }`}
          >
            {!ai.enabled
              ? '未启用'
              : readyState.ready
                ? isWebllm
                  ? 'WebGPU 就绪'
                  : '在线就绪'
                : '待配置'}
          </span>
        }
      >
        <SwitchRow
          label="启用 AI 代码补全"
          hint={
            !ai.enabled
              ? '开启后在代码编辑器（题目页 / 独立 IDE / 模拟赛）自动或手动触发幽灵文本补全'
              : readyState.reason
          }
          checked={!!ai.enabled}
          onChange={(v) => updateAi({ enabled: v })}
        />

        <Pad className="space-y-5">
          {/* 1. 运行模式选择（双卡片切换，立即可用） */}
          <div className="space-y-2">
            <p className="text-muted-foreground text-xs font-medium">推理引擎模式</p>
            <div className="grid gap-2.5 sm:grid-cols-2" role="radiogroup" aria-label="补全推理模式">
              <button
                type="button"
                role="radio"
                aria-checked={!isWebllm}
                onClick={() => switchMode('online')}
                className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  !isWebllm
                    ? 'border-primary bg-primary/10 text-foreground'
                    : 'bg-background/60 text-muted-foreground hover:bg-accent/50 hover:text-foreground'
                }`}
              >
                <span className="bg-primary/10 text-primary mt-0.5 grid size-8 shrink-0 place-items-center rounded-md">
                  <Cloud className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-semibold text-foreground">在线模型 / 本地服务</span>
                  <span className="text-muted-foreground mt-0.5 block text-[11px] leading-relaxed">
                    DeepSeek FIM、OpenAI 兼容接口或本机 Ollama，延迟低、质量高
                  </span>
                </span>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={isWebllm}
                onClick={() => switchMode('webllm')}
                className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  isWebllm
                    ? 'border-primary bg-primary/10 text-foreground'
                    : 'bg-background/60 text-muted-foreground hover:bg-accent/50 hover:text-foreground'
                }`}
              >
                <span className="bg-primary/10 text-primary mt-0.5 grid size-8 shrink-0 place-items-center rounded-md">
                  <Cpu className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-semibold text-foreground">WebGPU 本地（WebLLM）</span>
                  <span className="text-muted-foreground mt-0.5 block text-[11px] leading-relaxed">
                    浏览器内 GPU 离线推理，免 API Key，首次加载需下载模型权重
                  </span>
                </span>
              </button>
            </div>
          </div>

          {/* 2. 多配置方案管理栏（可选保存与一键切换） */}
          <div className="bg-background/50 space-y-2 rounded-lg border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-medium">配置方案（可选）</p>
                <p className="text-muted-foreground text-[11px]">
                  {ai.profiles.length > 0
                    ? '点击方案一键切换参数（当前修改自动保存到选中方案）'
                    : '无需建方案即可直接修改下方参数；也可保存多套方案方便快速切换'}
                </p>
              </div>
              <SmallButton onClick={addProfile}>
                <Plus className="size-3.5" />
                {ai.profiles.length > 0 ? '新建方案' : '保存当前为方案'}
              </SmallButton>
            </div>

            {ai.profiles.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {ai.profiles.map((p) => {
                  const active = p.id === ai.activeId;
                  const pModel =
                    p.apiType === 'webllm'
                      ? p.webllmModel
                      : p.modelRef || (active ? ai.model : '') || '沿用全局分配';
                  const isRenaming = renamingId === p.id;

                  if (isRenaming) {
                    return (
                      <form
                        key={p.id}
                        className="border-primary bg-background inline-flex items-center gap-1 rounded-md border px-2 py-1"
                        onSubmit={(e) => {
                          e.preventDefault();
                          commitRename(p);
                        }}
                      >
                        <input
                          className="w-28 bg-transparent text-xs outline-none"
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onKeyDown={(e) => e.key === 'Escape' && setRenamingId(null)}
                          autoFocus
                        />
                        <button
                          type="submit"
                          aria-label="确认重命名"
                          className="text-primary cursor-pointer p-0.5"
                        >
                          <Check className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setRenamingId(null)}
                          aria-label="取消重命名"
                          className="text-muted-foreground cursor-pointer p-0.5"
                        >
                          <X className="size-3.5" />
                        </button>
                      </form>
                    );
                  }

                  return (
                    <div
                      key={p.id}
                      className={`inline-flex max-w-full items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-colors ${
                        active
                          ? 'border-primary bg-primary/10 text-foreground'
                          : 'bg-background text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => !active && switchProfile(p.id)}
                        className="flex min-w-0 cursor-pointer items-center gap-1.5 text-left"
                        title={active ? '当前使用中' : '点击切换到此方案'}
                      >
                        {active ? (
                          <CheckCircle2 className="text-primary size-3.5 shrink-0" />
                        ) : (
                          <span className="border-muted-foreground/50 inline-block size-3 shrink-0 rounded-full border" />
                        )}
                        <span className="max-w-[120px] truncate font-medium text-foreground">
                          {p.name || '未命名'}
                        </span>
                        <span className="bg-muted text-muted-foreground shrink-0 rounded px-1 py-0 text-[10px]">
                          {API_SHORT_LABEL[p.apiType] || p.apiType}
                        </span>
                        <span className="text-muted-foreground hidden max-w-[150px] truncate font-mono text-[10px] sm:inline">
                          {pModel}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setRenamingId(p.id);
                          setRenameDraft(p.name || '');
                        }}
                        aria-label={`重命名方案 ${p.name || '未命名'}`}
                        title="重命名"
                        className="text-muted-foreground hover:text-foreground cursor-pointer rounded p-0.5 transition-colors"
                      >
                        <Pencil className="size-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => copyProfile(p)}
                        aria-label={`复制方案 ${p.name || '未命名'}`}
                        title="复制"
                        className="text-muted-foreground hover:text-foreground cursor-pointer rounded p-0.5 transition-colors"
                      >
                        <Copy className="size-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeProfile(p)}
                        aria-label={`删除方案 ${p.name || '未命名'}`}
                        title="删除方案"
                        className="text-muted-foreground hover:text-red-600 dark:hover:text-red-400 cursor-pointer rounded p-0.5 transition-colors"
                      >
                        <Trash2 className="size-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 3A. 在线模型 / 本地服务配置区 */}
          {!isWebllm ? (
            <div className="space-y-4">
              {/* 快速协议预设 */}
              <div className="space-y-1.5">
                <p className="text-muted-foreground text-xs font-medium">协议快速预设</p>
                <div className="flex flex-wrap gap-1.5">
                  {onlinePresets.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      title={p.desc}
                      onClick={() => applyPreset(p)}
                      className="bg-background text-muted-foreground hover:border-primary/50 hover:bg-accent hover:text-foreground inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {p.localOnly ? <Laptop className="size-3" /> : <Cloud className="size-3" />}
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 实时连接绑定卡片（直接与 aiAssign.completion 双向同步） */}
              <div className="bg-background/60 space-y-3 rounded-lg border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold">服务商与模型连接</p>
                    <p className="text-muted-foreground text-[11px]">
                      与上方「各功能使用的模型 → AI 代码补全」实时双向同步
                    </p>
                  </div>
                  <SmallButton
                    onClick={doTestOrLoad}
                    disabled={testState === 'testing' || !ai.baseUrl}
                    title={!ai.baseUrl ? '请先在上方添加并选择服务商' : '请求模型列表验证连接'}
                  >
                    {testState === 'testing' ? (
                      <Spinner className="size-3.5" />
                    ) : (
                      <PlugZap className="size-3.5" />
                    )}
                    测试连接
                  </SmallButton>
                </div>

                {providers.list.length === 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                    <span className="flex items-center gap-1.5">
                      <AlertTriangle className="size-4 shrink-0" />
                      尚未添加任何 AI 服务商，无法发起在线代码补全。
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        document.getElementById('ai-providers')?.scrollIntoView({ behavior: 'smooth' })
                      }
                      className="cursor-pointer font-medium underline underline-offset-2 hover:opacity-80"
                    >
                      去顶部添加服务商
                    </button>
                  </div>
                ) : (
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <Field label="补全使用服务商">
                      <select
                        className={inputCls}
                        aria-label="代码补全服务商"
                        value={compAssign.providerId || 'auto'}
                        onChange={(e) =>
                          patchCompletionAssign({ providerId: e.target.value, model: '' })
                        }
                      >
                        <option value="auto">
                          跟随默认
                          {activeProvider
                            ? `（${activeProvider.name}${
                                providerReady(activeProvider) ? '' : ' · 缺 Key'
                              }）`
                            : ''}
                        </option>
                        {providers.list.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                            {providerReady(p)
                              ? isLocalHost(p.baseUrl)
                                ? '（本地免 Key）'
                                : ''
                              : '（未配置 Key）'}
                          </option>
                        ))}
                      </select>
                    </Field>

                    <Field group label="补全使用模型">
                      <ModelCombobox
                        value={compAssign.model || ''}
                        models={providerModels}
                        onChange={(model) => patchCompletionAssign({ model })}
                        placeholder={
                          providerModels[0]
                            ? `留空 = ${providerModels[0]}`
                            : '留空或手动输入模型名'
                        }
                        ariaLabel="代码补全模型"
                      />
                    </Field>
                  </div>
                )}

                <div className="bg-card flex flex-wrap items-center justify-between gap-2 rounded-md border px-2.5 py-2 text-[11px]">
                  <span className="text-muted-foreground min-w-0 flex-1 font-mono break-all">
                    请求端点：{ai.resolvedEndpoint || '未配置服务商'}
                  </span>
                  {ai.baseUrl && (
                    <span className="bg-muted text-muted-foreground shrink-0 rounded px-1.5 py-0.5 text-[10px]">
                      {ai.proxyLocal
                        ? '本地直连'
                        : ai.useProxy
                          ? '经本站转发'
                          : '浏览器直连'}
                    </span>
                  )}
                </div>

                {testState && testState !== 'testing' && (
                  <div
                    className={`flex items-start gap-1.5 rounded-md border px-2.5 py-2 text-[11px] leading-relaxed ${
                      testState.ok
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300'
                    }`}
                  >
                    {testState.ok ? (
                      <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" />
                    ) : (
                      <XCircle className="mt-0.5 size-3.5 shrink-0" />
                    )}
                    <span className="break-all">{testState.msg}</span>
                  </div>
                )}
              </div>

              {/* API 协议与 FIM 模板 */}
              <div className="grid gap-3 sm:grid-cols-2">
                <Field
                  label="API 协议格式"
                  hint={ONLINE_API_TYPES.find((t) => t.id === ai.apiType)?.hint}
                >
                  <select
                    className={inputCls}
                    aria-label="API 协议格式"
                    value={ai.apiType}
                    onChange={(e) => {
                      updateAi({ apiType: e.target.value });
                      resetTest();
                    }}
                  >
                    {ONLINE_API_TYPES.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </Field>

                <Field
                  label="FIM 提示模板"
                  hint={
                    ai.apiType === 'deepseek-fim'
                      ? 'DeepSeek FIM 由服务端拼接 prompt / suffix，此处无需配置'
                      : `控制标记：${currentTpl.hint}`
                  }
                >
                  <select
                    className={`${inputCls} disabled:opacity-50`}
                    aria-label="FIM 提示模板"
                    value={ai.fimTemplate}
                    onChange={(e) => updateAi({ fimTemplate: e.target.value })}
                    disabled={ai.apiType === 'deepseek-fim'}
                  >
                    {FIM_TEMPLATES.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>

              {ai.apiType !== 'deepseek-fim' && ai.fimTemplate === 'custom' && (
                <Field
                  label="自定义 FIM 模板"
                  hint="使用 {prefix} 表示光标前代码，{suffix} 表示光标后代码"
                >
                  <input
                    className={`${inputCls} font-mono text-xs`}
                    value={ai.customTemplate}
                    onChange={(e) => updateAi({ customTemplate: e.target.value })}
                    placeholder="<|fim_prefix|>{prefix}<|fim_suffix|>{suffix}<|fim_middle|>"
                    spellCheck={false}
                  />
                </Field>
              )}
            </div>
          ) : (
            /* 3B. WebGPU 本地模型（WebLLM）配置区 */
            <div className="bg-background/60 space-y-3.5 rounded-lg border p-3.5">
              {/* WebGPU 预检状态条 */}
              <div className="flex flex-wrap items-start justify-between gap-2 rounded-md border bg-card px-3 py-2.5 text-xs">
                <div className="flex min-w-0 flex-1 items-start gap-2">
                  {gpuCheck?.ok ? (
                    gpuCheck.f16 === false ? (
                      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
                    ) : (
                      <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    )
                  ) : gpuCheck ? (
                    <XCircle className="mt-0.5 size-4 shrink-0 text-red-600 dark:text-red-400" />
                  ) : (
                    <Spinner className="mt-0.5 size-4 shrink-0" />
                  )}
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="font-medium">
                      {!gpuCheck
                        ? '正在检测 WebGPU 支持环境…'
                        : gpuCheck.ok
                          ? gpuCheck.f16 === false
                            ? 'WebGPU 可用，但缺少 shader-f16 特性'
                            : 'WebGPU 硬件加速就绪'
                          : '当前浏览器不支持 WebGPU 本地推理'}
                    </p>
                    <p className="text-muted-foreground text-[11px] leading-relaxed">
                      {gpuCheck?.ok
                        ? [
                            gpuCheck.adapterInfo?.vendor
                              ? `适配器：${gpuCheck.adapterInfo.vendor}${gpuCheck.adapterInfo.architecture ? ` · ${gpuCheck.adapterInfo.architecture}` : ''}`
                              : null,
                            gpuCheck.f16 === false
                              ? 'q4f16 模型将无法加载，请使用下方「f32 兼容版」模型。'
                              : '支持 f16 量化加速，推荐选择 0.5B 或 1.5B 模型。',
                          ]
                            .filter(Boolean)
                            .join(' · ')
                        : gpuCheck?.reason || '需 Chrome / Edge 113+ 或 Safari 26+，或改用上方在线模型。'}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  {gpuCheck?.ok &&
                    gpuCheck.f16 === false &&
                    ai.webllmModel?.includes('q4f16') && (
                      <SmallButton
                        tone="primary"
                        onClick={() =>
                          updateAi({
                            webllmModel: 'Qwen2.5-Coder-0.5B-Instruct-q4f32_1-MLC',
                          })
                        }
                      >
                        切为 f32 兼容版
                      </SmallButton>
                    )}
                  <SmallButton onClick={runPreflight}>
                    <RefreshCw className="size-3.5" />
                    重新检测
                  </SmallButton>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <Field
                  label="本地 WebGPU 模型"
                  hint="独立于在线模型存储；首次下载后存入浏览器缓存，离线可用"
                >
                  <select
                    className={`${inputCls} font-mono text-xs`}
                    aria-label="本地 WebGPU 模型"
                    value={ai.webllmModel}
                    onChange={(e) => {
                      updateAi({ webllmModel: e.target.value });
                      resetTest();
                    }}
                  >
                    {WEBLLM_MODELS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </Field>

                <Field
                  label="权重下载源"
                  hint="国内网络建议保持「自动探测」或直接选用「魔搭 ModelScope」"
                >
                  <select
                    className={inputCls}
                    aria-label="权重下载源"
                    value={ai.downloadSource ?? 'auto'}
                    onChange={(e) => {
                      updateAi({ downloadSource: e.target.value });
                      resetTest();
                    }}
                  >
                    <option value="auto">自动探测（直连不通自动切魔搭）</option>
                    <option value="modelscope">魔搭 ModelScope（国内高速直连）</option>
                    <option value="hfmirror">hf-mirror.com（国内镜像）</option>
                    <option value="direct">huggingface.co 直连</option>
                  </select>
                </Field>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <Field
                  label="FIM 提示模板"
                  hint={`WebLLM 默认适配 ${currentTpl.label}（${currentTpl.hint}）`}
                >
                  <select
                    className={inputCls}
                    aria-label="本地模型 FIM 模板"
                    value={ai.fimTemplate}
                    onChange={(e) => updateAi({ fimTemplate: e.target.value })}
                  >
                    {FIM_TEMPLATES.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </Field>

                <div className="flex flex-col justify-end gap-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <SmallButton
                      tone={webllmReady ? 'default' : 'primary'}
                      onClick={doTestOrLoad}
                      disabled={testState === 'testing' || webllmReady || gpuCheck?.ok === false}
                    >
                      {webllmReady ? (
                        <CheckCircle2 className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                      ) : testState === 'testing' ? (
                        <Spinner className="size-3.5" />
                      ) : (
                        <Download className="size-3.5" />
                      )}
                      {webllmReady
                        ? '模型已就绪'
                        : testState === 'testing'
                          ? '正在加载…'
                          : '预加载本地模型'}
                    </SmallButton>

                    {wlStatus.state !== 'idle' && (
                      <SmallButton
                        tone="danger"
                        title={
                          wlStatus.state === 'ready'
                            ? '卸载模型并释放显存/内存'
                            : '中止加载（已下载分片仍保留在缓存）'
                        }
                        onClick={() => {
                          stopWebllmEngine();
                          resetTest();
                        }}
                      >
                        <Square className="size-3" />
                        {wlStatus.state === 'ready' ? '卸载模型' : '停止加载'}
                      </SmallButton>
                    )}
                  </div>
                  <p className="text-muted-foreground text-[11px]">
                    也可不手动加载 —— 在编辑器首次触发补全时会自动初始化引擎。
                  </p>
                </div>
              </div>

              {(wlStatus.state === 'loading' || (testState && testState !== 'testing')) && (
                <div className="space-y-1.5">
                  {loadingProgressPct !== null && (
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-muted-foreground truncate">
                          {wlStatus.progress?.text || '正在下载权重并编译 WebGPU 着色器…'}
                        </span>
                        <span className="font-mono font-medium tabular-nums">
                          {loadingProgressPct}%
                        </span>
                      </div>
                      <div className="bg-muted h-1.5 w-full overflow-hidden rounded-full">
                        <div
                          className="bg-primary h-full rounded-full transition-all duration-200"
                          style={{ width: `${loadingProgressPct}%` }}
                        />
                      </div>
                    </div>
                  )}
                  {testState && testState !== 'testing' && (
                    <p
                      className={`text-[11px] leading-relaxed ${
                        testState.ok
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : 'text-red-700 dark:text-red-300'
                      }`}
                    >
                      {testState.msg}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {/* FIM 说明可折叠小卡片 */}
          <div>
            <button
              type="button"
              onClick={() => setShowFimHelp((v) => !v)}
              aria-expanded={showFimHelp}
              className="text-muted-foreground hover:text-foreground inline-flex cursor-pointer items-center gap-1 text-[11px] transition-colors"
            >
              <HelpCircle className="size-3.5" />
              <span>{showFimHelp ? '收起 FIM 模板说明' : '什么是 FIM（中间填充）模板？'}</span>
              <ChevronDown
                className={`size-3 transition-transform ${showFimHelp ? 'rotate-180' : ''}`}
              />
            </button>
            {showFimHelp && (
              <p className="bg-muted/40 text-muted-foreground mt-2 rounded-md border px-3 py-2 text-[11px] leading-relaxed">
                FIM（Fill-in-the-Middle）让模型同时读取光标前（prefix）与光标后（suffix）的代码，准确生成中间空缺部分。
                Qwen2.5-Coder 使用 <code className="font-mono">{'<|fim_prefix|>…<|fim_suffix|>…<|fim_middle|>'}</code>，
                DeepSeek-Coder 使用 <code className="font-mono">{'<|fim▁begin|>…<|fim▁hole|>…<|fim▁end|>'}</code>；
                使用通用 Chat 模型时通常选「无模板」或对应模型家族模板；DeepSeek 官方 FIM Beta 接口直接由服务端拼接。
              </p>
            )}
          </div>

          {/* 4. 触发方式与生成参数（两种模式共用） */}
          <div className="space-y-3 border-t pt-4">
            <p className="text-xs font-semibold">触发方式与生成参数</p>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                group
                label="触发方式"
                hint="自动模式沿用 Monaco 自适应触发；任何模式下按 Alt+\ 均立即触发"
              >
                <SegButtons
                  ariaLabel="AI 补全触发方式"
                  size="sm"
                  value={ai.trigger}
                  onChange={(trigger) => updateAi({ trigger })}
                  options={[
                    { id: 'auto', label: '自动触发' },
                    { id: 'manual', label: '仅手动 (Alt+\\)' },
                  ]}
                />
              </Field>

              {!isWebllm && ai.apiType !== 'ollama' && (
                <Field
                  group
                  label="流式响应（SSE）"
                  hint="开启后流式接收并收齐完整首行/短段即渲染幽灵文本；自动模式仅对 DeepSeek FIM 开启流式"
                >
                  <SegButtons
                    ariaLabel="补全流式响应"
                    size="sm"
                    value={streamValue}
                    onChange={(v) =>
                      updateAi({
                        stream: v === 'on' ? true : v === 'off' ? false : null,
                      })
                    }
                    options={[
                      { id: 'auto', label: '自动' },
                      { id: 'on', label: '强制开启' },
                      { id: 'off', label: '关闭' },
                    ]}
                  />
                </Field>
              )}

              {ai.trigger === 'auto' && (
                <Field
                  group
                  label="额外防抖延迟（0–3000ms）"
                  hint="设为 0ms 响应最快；调高可减少打字过程中的无效请求次数"
                >
                  <div className="space-y-1.5">
                    <DraftNumberInput
                      value={ai.debounceMs}
                      min={0}
                      max={3000}
                      step={25}
                      fallback={0}
                      integer
                      ariaLabel="补全额外防抖毫秒"
                      suffix="ms"
                      className="w-28"
                      onCommit={(debounceMs) => updateAi({ debounceMs })}
                    />
                    <div className="flex flex-wrap gap-1">
                      {[0, 150, 300, 600].map((ms) => (
                        <button
                          key={ms}
                          type="button"
                          onClick={() => updateAi({ debounceMs: ms })}
                          className={`cursor-pointer rounded border px-2 py-0.5 text-[10px] transition-colors ${
                            ai.debounceMs === ms
                              ? 'border-primary/60 bg-primary/10 text-foreground font-medium'
                              : 'bg-background text-muted-foreground hover:text-foreground'
                          }`}
                        >
                          {ms === 0 ? '0ms 极速' : `${ms}ms`}
                        </button>
                      ))}
                    </div>
                  </div>
                </Field>
              )}

              <Field
                label="温度（Temperature）"
                hint="范围 0–2；0 为确定性输出，代码补全建议 0 – 0.2"
              >
                <DraftNumberInput
                  value={ai.temperature}
                  min={0}
                  max={2}
                  step={0.05}
                  fallback={0.2}
                  precision={2}
                  ariaLabel="补全采样温度"
                  onCommit={(temperature) => updateAi({ temperature })}
                />
              </Field>

              <Field
                label="最大生成长度（Tokens）"
                hint="单次补全最多生成的 token 数（16 – 2048）"
              >
                <DraftNumberInput
                  value={ai.maxTokens}
                  min={16}
                  max={2048}
                  step={16}
                  fallback={256}
                  integer
                  ariaLabel="补全最大生成长度"
                  suffix="tok"
                  className="w-28"
                  onCommit={(maxTokens) => updateAi({ maxTokens })}
                />
              </Field>

              <Field
                label="自定义停止词（可选）"
                hint="以逗号分隔多个 stop 序列，留空使用模板默认值"
              >
                <input
                  className={`${inputCls} font-mono text-xs`}
                  aria-label="自定义停止词"
                  placeholder="例如：\n\n, <｜end▁of▁sentence｜>"
                  value={ai.stopOverrides || ''}
                  onChange={(e) => updateAi({ stopOverrides: e.target.value })}
                  spellCheck={false}
                />
              </Field>
            </div>

            <div className="bg-muted/40 text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-md border px-3 py-2 text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                <Keyboard className="text-primary size-3.5" />
                快捷键与上下文
              </span>
              <span>
                <kbd className="bg-background rounded border px-1 py-0.5 font-mono text-[10px]">Tab</kbd> 接受建议
              </span>
              <span>
                <kbd className="bg-background rounded border px-1 py-0.5 font-mono text-[10px]">Esc</kbd> 关闭建议
              </span>
              <span>
                <kbd className="bg-background rounded border px-1 py-0.5 font-mono text-[10px]">Alt+\</kbd> 立即触发
              </span>
              <span className="inline-flex items-center gap-1">
                <Sparkles className="size-3" />
                发送光标前 6000 / 后 3000 字符
              </span>
            </div>
          </div>
        </Pad>
      </Group>

      <Advanced
        title="补全用量统计与诊断日志"
        desc="查看各方案 Token 与缓存命中统计，以及可检索的 AI 补全诊断日志。"
      >
        <TokenStatsPanel activeId={ai.activeId} />
        <LogViewerPanel />
      </Advanced>
    </div>
  );
}
