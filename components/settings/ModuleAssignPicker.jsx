'use client';

/**
 * 功能模块挑选组件（共享）：实时翻译 / AI 对话 / AI 代码补全共用。
 * 服务商下拉（跟随默认 + 服务商列表）+ 可搜索模型组合框 + 思考深度 SegButtons +
 * 本站转发开关（支持 local 锁定直连与 mixed-content 显式覆盖恢复）。
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  Code2,
  Info,
  Languages,
  Laptop,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';

import { useSettings } from '@/components/settings';
import {
  isLocalHost,
  normalizeAssign,
  normalizeProviders,
  providerEndpointBase,
  providerReady,
  resolveProxy,
} from '@/lib/ai-providers';
import { Field, SegButtons, ToggleSwitch, inputCls } from './controls';

const THINKING_OPTIONS = [
  { id: 'off', label: '关闭' },
  { id: 'low', label: '低' },
  { id: 'medium', label: '中' },
  { id: 'high', label: '高' },
];

const CHAT_THINKING_OPTIONS = [{ id: 'off', label: '自动' }, ...THINKING_OPTIONS.slice(1)];

const MODULE_ICONS = {
  translation: Languages,
  chat: Bot,
  completion: Code2,
};

/** 可输入且可下拉挑选的模型组合框（供模块分配与代码补全共用）。 */
export function ModelCombobox({
  value = '',
  models = [],
  onChange,
  placeholder = '留空 = 自动选用首个模型',
  ariaLabel = '选择模型',
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const [prevValue, setPrevValue] = useState(value);
  const [filter, setFilter] = useState('');
  const wrapRef = useRef(null);
  const inputRef = useRef(null);

  if (prevValue !== value) {
    setPrevValue(value);
    if (typeof document === 'undefined' || document.activeElement !== inputRef.current) {
      setDraft(value);
    }
  }

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (wrapRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
        inputRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  const filteredModels = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? models.filter((m) => m.toLowerCase().includes(q)) : models;
  }, [models, filter]);

  const commit = (raw) => {
    const trimmed = String(raw || '').trim();
    setDraft(trimmed);
    if (trimmed !== value) onChange?.(trimmed);
  };

  return (
    <div ref={wrapRef} className="relative">
      <div className="relative flex items-center">
        <input
          ref={inputRef}
          className={`${inputCls} pr-14 font-mono text-xs`}
          aria-label={ariaLabel}
          placeholder={placeholder}
          value={draft}
          onChange={(e) => {
            const raw = e.target.value;
            setDraft(raw);
            onChange?.(raw.trim());
          }}
          onBlur={() => commit(draft)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commit(draft);
              setOpen(false);
            } else if (e.key === 'ArrowDown' && models.length > 0) {
              setOpen(true);
            }
          }}
          spellCheck={false}
        />
        <div className="absolute right-1 flex items-center gap-0.5">
          {draft && (
            <button
              type="button"
              onClick={() => {
                setDraft('');
                onChange?.('');
                inputRef.current?.focus();
              }}
              aria-label={`清空${ariaLabel}`}
              title="清空模型"
              className="text-muted-foreground hover:text-foreground inline-flex size-6 cursor-pointer items-center justify-center rounded transition-colors"
            >
              <X className="size-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setFilter('');
              setOpen((v) => !v);
            }}
            aria-label={`展开${ariaLabel}列表`}
            aria-haspopup="listbox"
            aria-expanded={open}
            title="从服务商模型列表中挑选"
            className="text-muted-foreground hover:bg-accent hover:text-foreground inline-flex size-6 cursor-pointer items-center justify-center rounded transition-colors"
          >
            <ChevronDown className={`size-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>

      {open && (
        <div
          role="listbox"
          aria-label={`${ariaLabel}候选列表`}
          className="bg-popover text-popover-foreground absolute top-full right-0 left-0 z-30 mt-1 overflow-hidden rounded-md border p-1 shadow-lg"
        >
          {models.length > 6 && (
            <div className="relative mb-1 border-b pb-1">
              <Search className="text-muted-foreground pointer-events-none absolute top-1.5 left-2 size-3.5" />
              <input
                className="bg-background text-foreground placeholder:text-muted-foreground/60 h-7 w-full rounded border pr-2 pl-7 text-xs outline-none focus:border-primary/60"
                placeholder={`筛选 ${models.length} 个模型…`}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                autoFocus
              />
            </div>
          )}

          <div className="max-h-56 overflow-y-auto">
            {models.length > 0 ? (
              <ul className="space-y-0.5">
                <li>
                  <button
                    type="button"
                    role="option"
                    aria-selected={!value}
                    onClick={() => {
                      setDraft('');
                      onChange?.('');
                      setOpen(false);
                    }}
                    className={`hover:bg-accent flex w-full cursor-pointer items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-left text-xs ${
                      !value ? 'bg-accent/70 font-medium' : ''
                    }`}
                  >
                    <span className="truncate">自动（使用首个模型：{models[0]}）</span>
                    {!value && <Check className="text-primary size-3.5 shrink-0" />}
                  </button>
                </li>
                {filteredModels.map((m) => {
                  const selected = value === m;
                  return (
                    <li key={m}>
                      <button
                        type="button"
                        role="option"
                        aria-selected={selected}
                        onClick={() => {
                          setDraft(m);
                          onChange?.(m);
                          setOpen(false);
                        }}
                        className={`hover:bg-accent flex w-full cursor-pointer items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-left font-mono text-[11px] ${
                          selected ? 'bg-accent/70 font-medium' : ''
                        }`}
                      >
                        <span className="truncate">{m}</span>
                        {selected && <Check className="text-primary size-3.5 shrink-0" />}
                      </button>
                    </li>
                  );
                })}
                {filteredModels.length === 0 && (
                  <li className="text-muted-foreground px-2 py-2 text-center text-[11px]">
                    无匹配模型（可直接关闭后手动输入）
                  </li>
                )}
              </ul>
            ) : (
              <p className="text-muted-foreground px-2 py-2.5 text-[11px] leading-relaxed">
                当前服务商暂无保存的模型列表；可直接在输入框内手填模型名，或点击上方服务商拉取模型。
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function ModuleAssignPicker({ moduleId, label, id, note }) {
  const { settings, setSettings } = useSettings();
  const providers = normalizeProviders(settings.aiProviders);
  const assign = normalizeAssign(settings.aiAssign?.[moduleId]);

  const patchAssign = (p) =>
    setSettings((prev) => ({
      ...prev,
      aiAssign: {
        ...(prev.aiAssign || {}),
        [moduleId]: {
          ...normalizeAssign(prev.aiAssign?.[moduleId]),
          ...p,
        },
      },
    }));

  const activeProvider = providers.list.find((p) => p.id === providers.activeId) || null;
  const providerLabel = (p) => {
    if (providerReady(p)) return isLocalHost(p.baseUrl) ? `${p.name}（本地免 Key）` : p.name;
    return `${p.name}（未配置 Key）`;
  };

  const selectedId =
    !assign.providerId || assign.providerId === 'auto' ? providers.activeId : assign.providerId;
  const selected = providers.list.find((q) => q.id === selectedId) || null;
  const models = selected?.models || [];
  const effectiveModel = assign.model || models[0] || '';
  const ready = !!(selected && providerReady(selected) && (effectiveModel || moduleId !== 'chat'));

  const { proxy, forced, local } = useMemo(
    () => resolveProxy(settings, moduleId),
    [settings, moduleId],
  );
  const baseLocal = selected ? isLocalHost(selected.baseUrl) : false;
  const isLocal = local || baseLocal;
  const Icon = MODULE_ICONS[moduleId] || Bot;
  const isChat = moduleId === 'chat';
  const thinkingLabel = isChat ? '思考强度' : '思考深度';

  const onProxyToggle = (nextChecked) => {
    if (isLocal) return;
    if (forced) {
      patchAssign(
        nextChecked
          ? { proxy: true, proxyOverride: null }
          : { proxy: false, proxyOverride: 'direct' },
      );
      return;
    }
    patchAssign({ proxy: nextChecked, proxyOverride: null });
  };

  return (
    <div id={id} className="bg-background/40 scroll-mt-24 space-y-3 rounded-lg border p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="bg-primary/10 text-primary grid size-6 place-items-center rounded-md">
            <Icon className="size-3.5" />
          </span>
          <p className="text-foreground text-[13px] font-semibold">{label}</p>
        </div>
        <span
          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
            ready
              ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
          }`}
        >
          {ready ? <CheckCircle2 className="size-3" /> : <AlertTriangle className="size-3" />}
          {ready
            ? `${selected.name} · ${effectiveModel || '默认模型'}`
            : !selected
              ? '未配置服务商'
              : !providerReady(selected)
                ? '缺少 API Key'
                : '未选模型'}
        </span>
      </div>

      {note && (
        <p className="bg-muted/50 text-muted-foreground flex items-start gap-1.5 rounded-md border px-2.5 py-1.5 text-[11px] leading-relaxed">
          <Info className="mt-0.5 size-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
          <span>{note}</span>
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="服务商" hint="接口地址与 API Key 在上方服务商列表统一配置">
          <select
            className={inputCls}
            aria-label={`${label}服务商`}
            value={assign.providerId || 'auto'}
            onChange={(e) => patchAssign({ providerId: e.target.value, model: '' })}
          >
            <option value="auto">
              跟随默认{activeProvider ? `（${providerLabel(activeProvider)}）` : '（暂无默认）'}
            </option>
            {providers.list.map((p) => (
              <option key={p.id} value={p.id}>
                {providerLabel(p)}
              </option>
            ))}
          </select>
        </Field>

        <Field
          group
          label="模型"
          hint={
            models.length
              ? `可从列表挑选（共 ${models.length} 个），也可直接手填`
              : '该服务商暂未保存模型，可直接输入或到上方拉取'
          }
        >
          <ModelCombobox
            value={assign.model || ''}
            models={models}
            onChange={(model) => patchAssign({ model })}
            placeholder={models[0] ? `留空 = ${models[0]}` : '留空或手动输入模型名'}
            ariaLabel={`${label}模型`}
          />
        </Field>

        <Field
          group
          label={thinkingLabel}
          hint={isChat
            ? '自动由模型决定，不发送额外参数。部分模型不支持指定强度，或会合并档位。'
            : '关闭不带思考字段；低/中/高映射为 reasoning_effort 或 thinking budget'}
        >
          <SegButtons
            ariaLabel={`${label}${thinkingLabel}`}
            size="sm"
            options={isChat ? CHAT_THINKING_OPTIONS : THINKING_OPTIONS}
            value={assign.thinking || 'off'}
            onChange={(thinking) => patchAssign({ thinking })}
          />
        </Field>

        <div className="bg-card flex items-start justify-between gap-3 rounded-lg border px-3 py-2.5">
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="text-[13px] font-medium">经过本站转发</p>
            <p className="text-muted-foreground text-[11px] leading-relaxed">
              {isLocal
                ? '本机服务仅支持浏览器直连（服务端不可达本机）。'
                : '经 /api/ai/proxy 服务端中转，用于绕过 CORS 或混合内容限制。'}
            </p>
          </div>
          <div className="pt-0.5">
            <ToggleSwitch
              checked={isLocal ? false : !!proxy}
              disabled={isLocal}
              onChange={onProxyToggle}
              label={`${label}经过本站转发`}
            />
          </div>
        </div>
      </div>

      {(forced || isLocal || assign.proxyOverride) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {forced && assign.proxyOverride !== 'direct' && (
            <span className="inline-flex items-center gap-1 rounded border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-700 dark:text-amber-300">
              <AlertTriangle className="size-3" />
              自动开启：https 站点请求 http 接口需经服务端转发
            </span>
          )}
          {forced && assign.proxyOverride === 'direct' && (
            <span className="inline-flex items-center gap-1.5 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-700 dark:text-amber-300">
              <AlertTriangle className="size-3" />
              已强制直连（浏览器可能拦截 https→http 混合内容）
              <button
                type="button"
                onClick={() => patchAssign({ proxy: false, proxyOverride: null })}
                className="inline-flex cursor-pointer items-center gap-0.5 underline underline-offset-2 hover:opacity-80"
              >
                <RotateCcw className="size-2.5" />
                恢复自动
              </button>
            </span>
          )}
          {isLocal && (
            <span className="inline-flex items-center gap-1 rounded border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[10px] text-sky-700 dark:text-sky-300">
              <Laptop className="size-3" />
              本地服务：转发不可达，保持浏览器直连
            </span>
          )}
        </div>
      )}

      {selected && providerEndpointBase(selected) && (
        <p className="text-muted-foreground font-mono text-[11px] leading-relaxed break-all">
          当前接口：{providerEndpointBase(selected)} · 模型 {effectiveModel || '（未指定）'} ·{' '}
          {isLocal ? '本地直连' : proxy ? '经本站转发' : '浏览器直连'}
        </p>
      )}
    </div>
  );
}
