'use client';

/**
 * 单个 AI 服务商的编辑器：快速模板填充 + 基本信息（名称/备注/API 格式/
 * Base URL/Key 显隐）+ 从端点拉取并测试模型列表（带筛选/全选/耗时反馈）+
 * 手工模型管理。
 */

import { useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  CloudDownload,
  Eye,
  EyeOff,
  Laptop,
  Plus,
  Search,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';

import { toast } from '@/lib/toast';
import { Spinner } from '@/components/ui/LoadingOverlay';
import {
  API_FORMATS,
  PROVIDER_TEMPLATES,
  fetchProviderModels,
  isLocalHost,
  providerEndpointBase,
} from '@/lib/ai-providers';
import { Field, SmallButton, inputCls } from './controls';

const VIA_LABEL = {
  proxy: '经本站转发',
  direct: '浏览器直连',
  local: '本机直连',
  ollama: 'Ollama 原生',
};

function isValidHttpUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return false;
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export default function ProviderEditor({ initial, onCancel, onSave }) {
  const [form, setForm] = useState(() => ({
    id: initial?.id || null,
    name: initial?.name || '',
    note: initial?.note || '',
    apiFormat: initial?.apiFormat || 'openai',
    baseUrl: initial?.baseUrl || '',
    apiKey: initial?.apiKey || '',
    models: Array.isArray(initial?.models) ? initial.models : [],
  }));
  const [showKey, setShowKey] = useState(false);
  const [remote, setRemote] = useState(null); // { state: 'loading'|'done'|'fail', models?, selected?, error?, via?, latencyMs? }
  const [filter, setFilter] = useState('');
  const [newModel, setNewModel] = useState('');
  const filterRef = useRef(null);

  const patch = (p) => setForm((prev) => ({ ...prev, ...p }));
  const local = isLocalHost(form.baseUrl);
  const resolvedBase = providerEndpointBase(form);
  const urlValid = isValidHttpUrl(form.baseUrl);

  const applyTemplate = (tpl) => {
    setForm((prev) => ({
      ...prev,
      name: tpl.name,
      note: tpl.note || '',
      apiFormat: tpl.apiFormat,
      baseUrl: tpl.baseUrl,
      models: [...tpl.models],
    }));
    setRemote(null);
  };

  const pullModels = async () => {
    if (!urlValid) return;
    setRemote({ state: 'loading' });
    toast.info('正在连接端点并拉取模型列表…');
    const r = await fetchProviderModels({ ...form, baseUrl: form.baseUrl.trim() });
    if (r.ok) {
      // 模型数 ≤ 20 时默认全选新发现的模型；过多（如聚合网关 300+）只保留已选，避免刷屏
      const preselected =
        r.models.length <= 20
          ? new Set([...form.models, ...r.models])
          : new Set(form.models.filter((m) => r.models.includes(m)));
      setRemote({
        state: 'done',
        models: r.models,
        selected: preselected,
        via: r.via,
        latencyMs: r.latencyMs,
      });
      setFilter('');
      toast.success(`连接成功：发现 ${r.models.length} 个模型`);
    } else {
      setRemote({ state: 'fail', error: r.error, latencyMs: r.latencyMs });
      toast.error(`拉取模型列表失败：${r.error}`);
    }
  };

  const applyRemoteSelection = () => {
    if (remote?.state !== 'done') return;
    const merged = [...new Set([...remote.selected])];
    patch({ models: merged });
    setRemote(null);
    toast.success(`已更新模型列表（共 ${merged.length} 个）`);
  };

  const addManual = () => {
    const m = newModel.trim();
    if (!m) return;
    if (form.models.includes(m)) {
      setNewModel('');
      return;
    }
    patch({ models: [...form.models, m] });
    setNewModel('');
  };

  const filtered = useMemo(() => {
    if (remote?.state !== 'done') return [];
    const q = filter.trim().toLowerCase();
    return remote.models.filter((m) => !q || m.toLowerCase().includes(q));
  }, [remote, filter]);

  return (
    <div className="bg-muted/20 space-y-3.5 rounded-lg border border-dashed p-3.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[13px] font-semibold">
          {form.id ? '编辑服务商' : '新增服务商'}
        </p>
        <button
          type="button"
          onClick={onCancel}
          aria-label="取消编辑"
          className="text-muted-foreground hover:text-foreground cursor-pointer rounded p-1 transition-colors"
        >
          <X className="size-4" />
        </button>
      </div>

      {/* 仅在新建服务商时提供常用平台一键填充 */}
      {!form.id && (
        <div className="space-y-1.5">
          <p className="text-muted-foreground text-[11px] font-medium">快速填充模板（点击后可继续修改）</p>
          <div className="flex flex-wrap gap-1.5">
            {PROVIDER_TEMPLATES.map((tpl) => {
              const Icon = tpl.local ? Laptop : Cloud;
              const active = form.baseUrl.trim() === tpl.baseUrl && form.name === tpl.name;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => applyTemplate(tpl)}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    active
                      ? 'border-primary/60 bg-primary/10 text-foreground font-medium'
                      : 'bg-background text-muted-foreground hover:text-foreground hover:bg-accent/50'
                  }`}
                >
                  <Icon className="size-3 shrink-0" />
                  {tpl.name}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="grid gap-2.5 sm:grid-cols-2">
        <Field label="名称">
          <input
            className={inputCls}
            placeholder="如：DeepSeek / SiliconFlow / 本地 Ollama"
            value={form.name}
            onChange={(e) => patch({ name: e.target.value })}
          />
        </Field>
        <Field label="备注" hint="可选：用途、套餐或账号说明">
          <input
            className={inputCls}
            placeholder="备注（可选）"
            value={form.note}
            onChange={(e) => patch({ note: e.target.value })}
          />
        </Field>
        <Field label="API 格式" hint="决定对话请求体与模型列表端点的协议形态">
          <select
            className={inputCls}
            value={form.apiFormat}
            onChange={(e) => patch({ apiFormat: e.target.value })}
          >
            {API_FORMATS.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label="Base URL"
          hint={
            resolvedBase
              ? `规范化地址：${resolvedBase}`
              : 'OpenAI 格式自动补 /v1（保留 /beta）；Anthropic 填根地址'
          }
        >
          <input
            className={`${inputCls} font-mono text-xs`}
            placeholder="https://api.deepseek.com"
            value={form.baseUrl}
            onChange={(e) => patch({ baseUrl: e.target.value })}
            spellCheck={false}
          />
        </Field>
        <div className="sm:col-span-2">
          <Field
            label="API Key"
            hint={
              local
                ? '检测到本机服务地址，本地服务（如 Ollama / llama.cpp）通常无需填写 API Key'
                : '仅保存在当前浏览器 localStorage，不会上传至服务器存储'
            }
          >
            <div className="relative flex items-center">
              <input
                className={`${inputCls} pr-9 font-mono text-xs`}
                type={showKey ? 'text' : 'password'}
                placeholder={local ? '本机服务可留空' : 'sk-...'}
                value={form.apiKey}
                onChange={(e) => patch({ apiKey: e.target.value })}
                autoComplete="off"
                spellCheck={false}
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                aria-label={showKey ? '隐藏 API Key' : '显示 API Key'}
                title={showKey ? '隐藏 API Key' : '显示 API Key'}
                className="text-muted-foreground hover:text-foreground absolute right-1.5 inline-flex size-7 cursor-pointer items-center justify-center rounded transition-colors"
              >
                {showKey ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
              </button>
            </div>
          </Field>
        </div>
      </div>

      {/* 模型管理与端点连接测试 */}
      <div className="bg-background/60 space-y-2.5 rounded-lg border p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-medium">
              模型列表（{form.models.length} 个）
            </p>
            <p className="text-muted-foreground text-[11px]">
              各功能模块可从以下列表中快速挑选模型，也支持手工输入。
            </p>
          </div>
          <SmallButton
            onClick={pullModels}
            disabled={!urlValid || remote?.state === 'loading'}
            title={!urlValid ? '请先填写合法的 http(s):// Base URL' : '向端点拉取模型并验证连接'}
          >
            {remote?.state === 'loading' ? (
              <Spinner className="size-3.5" />
            ) : (
              <CloudDownload className="size-3.5" />
            )}
            从端点获取并测试
          </SmallButton>
        </div>

        <div className="flex items-center gap-1.5">
          <input
            className={`${inputCls} h-8 flex-1 py-1 font-mono text-xs`}
            placeholder="手工添加模型名称（如 deepseek-chat，Enter 确认）"
            value={newModel}
            onChange={(e) => setNewModel(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addManual();
              }
            }}
            spellCheck={false}
          />
          <button
            type="button"
            onClick={addManual}
            disabled={!newModel.trim()}
            aria-label="添加模型"
            className="bg-background hover:bg-accent grid size-8 shrink-0 cursor-pointer place-items-center rounded-md border transition-colors disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Plus className="size-3.5" />
          </button>
          {form.models.length > 0 && (
            <button
              type="button"
              onClick={() => patch({ models: [] })}
              title="清空已添加模型"
              aria-label="清空模型列表"
              className="text-muted-foreground hover:bg-accent hover:text-foreground inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2 text-[11px] transition-colors"
            >
              <Trash2 className="size-3" />
              清空
            </button>
          )}
        </div>

        {form.models.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {form.models.map((m) => (
              <span
                key={m}
                className="bg-card inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px]"
              >
                <span className="max-w-[220px] truncate">{m}</span>
                <button
                  type="button"
                  onClick={() => patch({ models: form.models.filter((x) => x !== m) })}
                  aria-label={`删除模型 ${m}`}
                  className="text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="size-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        {remote?.state === 'done' && (
          <div className="border-primary/40 bg-primary/5 space-y-2 rounded-md border p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="size-3.5" />
                发现 {remote.models.length} 个模型
                {remote.via ? `（${VIA_LABEL[remote.via] || remote.via}）` : ''}
                {Number.isFinite(remote.latencyMs) ? ` · ${remote.latencyMs}ms` : ''}
              </span>
              <button
                type="button"
                onClick={() => setRemote(null)}
                aria-label="关闭模型列表"
                className="text-muted-foreground hover:text-foreground cursor-pointer rounded p-0.5"
              >
                <X className="size-3.5" />
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="relative min-w-[160px] flex-1">
                <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2" />
                <input
                  ref={filterRef}
                  className={`${inputCls} h-7 py-0.5 pl-7 text-xs`}
                  placeholder={`筛选 ${remote.models.length} 个模型…`}
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  autoFocus
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  const next = new Set(remote.selected);
                  for (const m of filtered) next.add(m);
                  setRemote({ ...remote, selected: next });
                }}
                className="bg-background hover:bg-accent shrink-0 cursor-pointer rounded-md border px-2 py-1 text-[11px] transition-colors"
              >
                全选筛选
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = new Set(remote.selected);
                  for (const m of filtered) next.delete(m);
                  setRemote({ ...remote, selected: next });
                }}
                className="bg-background hover:bg-accent shrink-0 cursor-pointer rounded-md border px-2 py-1 text-[11px] transition-colors"
              >
                取消筛选
              </button>
              <button
                type="button"
                onClick={() => setRemote({ ...remote, selected: new Set() })}
                className="bg-background hover:bg-accent shrink-0 cursor-pointer rounded-md border px-2 py-1 text-[11px] transition-colors"
              >
                全不选
              </button>
            </div>
            <div className="bg-background max-h-48 overflow-y-auto rounded border p-1">
              <ul className="space-y-0.5">
                {filtered.map((m) => {
                  const on = remote.selected.has(m);
                  return (
                    <li key={m}>
                      <label className="hover:bg-accent/60 flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-xs">
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={() => {
                            const next = new Set(remote.selected);
                            if (on) next.delete(m);
                            else next.add(m);
                            setRemote({ ...remote, selected: next });
                          }}
                        />
                        <span className="min-w-0 flex-1 truncate font-mono text-[11px]">{m}</span>
                        {form.models.includes(m) && (
                          <span className="text-muted-foreground shrink-0 text-[10px]">已在列表</span>
                        )}
                      </label>
                    </li>
                  );
                })}
                {filtered.length === 0 && (
                  <li className="text-muted-foreground px-2 py-3 text-center text-[11px]">无匹配模型</li>
                )}
              </ul>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-muted-foreground text-[11px]">
                已勾选 {remote.selected.size} / {remote.models.length}
              </span>
              <button
                type="button"
                onClick={applyRemoteSelection}
                className="bg-primary text-primary-foreground cursor-pointer rounded-md px-2.5 py-1 text-[11px] font-medium hover:opacity-90"
              >
                应用所选（{remote.selected.size} 个）
              </button>
            </div>
          </div>
        )}

        {remote?.state === 'fail' && (
          <div className="flex items-start gap-1.5 rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-2 text-[11px] leading-relaxed text-red-700 dark:text-red-300">
            <XCircle className="mt-0.5 size-3.5 shrink-0" />
            <span>获取失败：{remote.error}</span>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => urlValid && onSave(form)}
          disabled={!urlValid}
          className="bg-primary text-primary-foreground cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {form.id ? '保存修改' : '添加服务商'}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="bg-background hover:bg-accent cursor-pointer rounded-md border px-3 py-1.5 text-xs text-foreground transition-colors"
        >
          取消
        </button>
        {!urlValid && (
          <span className="text-muted-foreground text-[11px]">
            请填写有效的 http:// 或 https:// Base URL
          </span>
        )}
      </div>
    </div>
  );
}
