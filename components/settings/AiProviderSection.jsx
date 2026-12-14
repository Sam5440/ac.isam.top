'use client';

/**
 * 设置页「AI 助手」分区的服务商部分：
 *  - <ProviderList />       全站唯一配置 AI 接口地址 / API Key 的地方
 *  - <ModuleAssignments />  翻译 / AI 对话 / AI 代码补全各自挑选服务商与模型
 *  - <SettingsIO />         全部设置导出 / 导入
 */

import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  Copy,
  FileJson,
  Laptop,
  Pencil,
  Plus,
  Server,
  Trash2,
  Upload,
} from 'lucide-react';

import { useSettings } from '@/components/settings';
import { Spinner } from '@/components/ui/LoadingOverlay';
import { toast } from '@/lib/toast';
import {
  isLocalHost,
  makeProviderId,
  normalizeProviders,
  providerReady,
} from '@/lib/ai-providers';
import {
  AI_SETTINGS_CHANGED_EVENT,
  loadAiSettings,
} from '@/lib/ai/ai-settings';
import {
  SETTING_KEYS,
  exportAllSettings,
  importAllSettings,
  validateImportPayload,
} from '@/lib/settings-io';
import ModuleAssignPicker from './ModuleAssignPicker';
import ProviderEditor from './ProviderEditor';
import { Group, Pad, Row, SmallButton } from './controls';

const MODULES = [
  { id: 'translation', label: '实时翻译' },
  { id: 'chat', label: 'AI 对话' },
  { id: 'completion', label: 'AI 代码补全' },
];

export function ProviderList() {
  const { settings, setSettings } = useSettings();
  const providers = normalizeProviders(settings.aiProviders);
  const assign = settings.aiAssign || {};
  const [editing, setEditing] = useState(null);

  // 在 aiProviders 真实提交到 state 与 localStorage 之后再广播变更，
  // 避免读取方拿到旧的 localStorage 快照
  const didMountRef = useRef(false);
  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true;
      return;
    }
    window.dispatchEvent(new Event('ac-providers-changed'));
  }, [settings.aiProviders]);

  const patchProviders = (p) =>
    setSettings((prev) => ({
      ...prev,
      aiProviders: { ...(prev.aiProviders || { list: [], activeId: null }), ...p },
    }));

  const patchAssign = (moduleId, p) =>
    setSettings((prev) => ({
      ...prev,
      aiAssign: {
        ...(prev.aiAssign || {}),
        [moduleId]: {
          ...(prev.aiAssign?.[moduleId] || { providerId: 'auto', model: '' }),
          ...p,
        },
      },
    }));

  const saveProvider = (form) => {
    const clean = {
      id: form.id || makeProviderId(),
      name: (form.name || '').trim(),
      note: (form.note || '').trim(),
      apiFormat: form.apiFormat,
      baseUrl: (form.baseUrl || '').trim(),
      apiKey: form.apiKey || '',
      models: [...new Set((form.models || []).map((m) => String(m).trim()).filter(Boolean))],
    };
    if (form.id) {
      patchProviders({
        list: providers.list.map((p) => (p.id === form.id ? clean : p)),
      });
      toast.success(`已更新服务商「${clean.name || clean.baseUrl}」`);
    } else {
      patchProviders({
        list: [...providers.list, clean],
        ...(providers.activeId ? {} : { activeId: clean.id }),
      });
      toast.success(`已添加服务商「${clean.name || clean.baseUrl}」`);
    }
    setEditing(null);
  };

  const copyProvider = (p) => {
    const id = makeProviderId();
    patchProviders({
      list: [
        ...providers.list,
        {
          ...p,
          id,
          name: `${p.name} 副本`,
        },
      ],
    });
    toast.success(`已复制服务商「${p.name}」`);
  };

  const removeProvider = (p) => {
    const usedBy = MODULES.filter(
      (m) => (assign[m.id]?.providerId || 'auto') !== 'auto' && assign[m.id].providerId === p.id,
    ).map((m) => m.label);
    const rest = providers.list.filter((q) => q.id !== p.id);
    const msg = usedBy.length
      ? `服务商「${p.name}」正被以下模块使用：${usedBy.join('、')}。删除后这些模块将回落到默认服务商，确定删除？`
      : `确定删除服务商「${p.name}」？`;
    if (!window.confirm(msg)) return;
    if (editing?.id === p.id) setEditing(null);
    setSettings((prev) => {
      const prevAssign = prev.aiAssign || {};
      const nextAssign = { ...prevAssign };
      for (const m of MODULES) {
        if (prevAssign[m.id]?.providerId === p.id) {
          nextAssign[m.id] = { ...(prevAssign[m.id] || {}), providerId: 'auto', model: '' };
        }
      }
      return {
        ...prev,
        aiProviders: {
          ...(prev.aiProviders || { list: [], activeId: null }),
          list: rest,
          ...(providers.activeId === p.id ? { activeId: rest[0]?.id || null } : {}),
        },
        aiAssign: nextAssign,
      };
    });
    toast.info(`已删除服务商「${p.name}」`);
  };

  return (
    <Group
      id="ai-providers"
      title="AI 服务商"
      desc="全站唯一填写接口地址与 API Key 的地方；翻译、AI 对话与在线代码补全都从这里挑选。本机服务（如 Ollama）支持免 Key 使用。"
      right={
        <SmallButton
          tone={providers.list.length === 0 && !editing ? 'primary' : 'default'}
          onClick={() =>
            setEditing({
              id: null,
              name: '',
              note: '',
              apiFormat: 'openai',
              baseUrl: '',
              apiKey: '',
              models: [],
            })
          }
          disabled={!!editing && !editing.id}
        >
          <Plus className="size-3.5" />
          添加服务商
        </SmallButton>
      }
    >
      <Pad>
        {providers.list.length === 0 && !editing && (
          <div className="bg-muted/30 rounded-lg border border-dashed px-3.5 py-3 text-xs leading-relaxed">
            <p className="font-medium text-foreground">尚未添加 AI 服务商</p>
            <p className="text-muted-foreground mt-0.5 text-[11px]">
              点右上角「添加服务商」，可一键套用 DeepSeek / OpenAI / SiliconFlow / 本地 Ollama 模板并拉取模型列表。若只使用浏览器内 WebGPU 本地代码补全，可跳过此步直接在下方开启。
            </p>
          </div>
        )}

        {providers.list.length > 0 && (
          <p className="text-muted-foreground text-[11px]">
            点击左侧圆圈可切换全站默认服务商；点击服务商行可编辑接口与模型列表。
          </p>
        )}

        {providers.list.length > 0 && (
          <ul className="space-y-1.5">
            {providers.list.map((p) => {
              const active = p.id === providers.activeId;
              const local = isLocalHost(p.baseUrl);
              const ready = providerReady(p);
              const isEditingThis = editing?.id === p.id;
              return (
                <li
                  key={p.id}
                  className={`flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-xs transition-colors ${
                    isEditingThis
                      ? 'border-primary bg-primary/10 text-foreground'
                      : active
                        ? 'border-primary/50 bg-primary/5 text-foreground'
                        : 'bg-background/60 text-muted-foreground'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => patchProviders({ activeId: p.id })}
                    className="shrink-0 cursor-pointer rounded-full p-0.5 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    title={active ? '当前默认服务商' : '点击设为默认服务商'}
                    aria-label={`设 ${p.name} 为默认`}
                  >
                    {active ? (
                      <CheckCircle2 className="text-primary size-4" />
                    ) : (
                      <Circle className="text-muted-foreground/60 size-4" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setEditing({ ...p })}
                    className="flex min-w-0 flex-1 basis-44 cursor-pointer flex-wrap items-center gap-x-2 gap-y-1 text-left"
                    title="点击编辑该服务商（名称/备注/接口/模型列表）"
                  >
                    <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                      {local ? <Laptop className="size-3.5 text-sky-600 dark:text-sky-400" /> : <Server className="text-muted-foreground size-3.5" />}
                      {p.name}
                    </span>
                    {active && (
                      <span className="bg-primary/15 text-primary rounded px-1.5 py-0.5 text-[10px] font-medium">
                        默认
                      </span>
                    )}
                    {p.note && (
                      <span className="text-muted-foreground text-[11px]">{p.note}</span>
                    )}
                    <span className="text-muted-foreground max-w-full truncate font-mono text-[11px]">
                      {p.baseUrl}
                    </span>
                  </button>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                        ready
                          ? local
                            ? 'bg-sky-500/10 text-sky-700 dark:text-sky-300'
                            : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                          : 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {ready ? (local ? '本地就绪' : '已就绪') : '缺 Key'}
                    </span>
                    <span className="bg-muted text-muted-foreground hidden rounded px-1.5 py-0.5 text-[10px] sm:inline">
                      {p.models.length} 模型
                    </span>
                    <span className="bg-muted text-muted-foreground hidden rounded px-1.5 py-0.5 text-[10px] uppercase sm:inline">
                      {p.apiFormat}
                    </span>

                    <button
                      type="button"
                      onClick={() => setEditing({ ...p })}
                      aria-label={`编辑 ${p.name}`}
                      title="编辑"
                      className="text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer rounded p-1 transition-colors"
                    >
                      <Pencil className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => copyProvider(p)}
                      aria-label={`复制 ${p.name}`}
                      title="复制为新服务商"
                      className="text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer rounded p-1 transition-colors"
                    >
                      <Copy className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeProvider(p)}
                      aria-label={`删除 ${p.name}`}
                      title="删除"
                      className="text-muted-foreground hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400 cursor-pointer rounded p-1 transition-colors"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {editing && (
          <ProviderEditor
            key={editing.id || 'new'}
            initial={editing}
            onCancel={() => setEditing(null)}
            onSave={saveProvider}
          />
        )}
      </Pad>
    </Group>
  );
}

/** 各功能模块挑选服务商 / 模型 / 思考深度 / 本站转发。 */
export function ModuleAssignments() {
  const { settings } = useSettings();
  const [compApiType, setCompApiType] = useState('openai-chat');

  useEffect(() => {
    const sync = () => {
      setCompApiType(loadAiSettings(undefined, settings).apiType);
    };
    sync();
    window.addEventListener(AI_SETTINGS_CHANGED_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(AI_SETTINGS_CHANGED_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, [settings]);

  return (
    <Group
      title="各功能使用的模型"
      desc="每个功能可独立指定服务商、模型、思考深度与本站转发；选「跟随默认」即使用上方打勾的默认服务商。"
    >
      <Pad>
        {MODULES.map((m) => (
          <ModuleAssignPicker
            key={m.id}
            id={`ai-assign-${m.id}`}
            moduleId={m.id}
            label={m.label}
            note={
              m.id === 'completion' && compApiType === 'webllm'
                ? '当前代码补全处于「WebGPU 本地」模式，此处的在线服务商分配仅在切换回在线模型时生效。'
                : undefined
            }
          />
        ))}
      </Pad>
    </Group>
  );
}

/** 全部设置导出 / 导入。 */
export function SettingsIO() {
  const [ioMsg, setIoMsg] = useState(null);
  const [importing, setImporting] = useState(false);
  const [importMode, setImportMode] = useState('merge');
  const fileRef = useRef(null);

  const doExport = () => {
    const name = exportAllSettings();
    if (name) {
      setIoMsg({ ok: true, msg: `已导出 ${SETTING_KEYS.length} 类设置 → ${name}` });
      toast.success(`设置已导出：${name}`);
    }
  };

  const onImportFile = async (file) => {
    if (!file) return;
    setIoMsg(null);
    setImporting(true);
    toast.info('正在解析导入设置…');
    let payload;
    try {
      payload = JSON.parse(await file.text());
    } catch {
      setImporting(false);
      setIoMsg({ ok: false, msg: '文件不是有效的 JSON' });
      toast.error('导入失败：文件不是有效的 JSON');
      return;
    }
    const v = validateImportPayload(payload);
    if (!v.ok) {
      setImporting(false);
      setIoMsg({ ok: false, msg: v.error });
      toast.error(`导入失败：${v.error}`);
      return;
    }
    const confirmMsg =
      importMode === 'replace'
        ? `「替换模式」将先清空本机全部 ${SETTING_KEYS.length} 类设置再写入文件中的 ${v.itemCount} 类，且不可撤销。确定继续？`
        : `将把文件中的 ${v.itemCount} 类设置覆盖写入本机（未包含的类保持不变）。确定继续？`;
    if (!window.confirm(confirmMsg)) {
      setImporting(false);
      return;
    }
    try {
      const n = importAllSettings(payload, { mode: importMode });
      setImporting(false);
      setIoMsg({ ok: true, msg: `已写入 ${n} 类设置，即将刷新页面…` });
      toast.success(`导入成功：已写入 ${n} 类设置`);
      setTimeout(() => window.location.reload(), 800);
    } catch (e) {
      setImporting(false);
      setIoMsg({ ok: false, msg: String(e?.message || e) });
      toast.error(`导入失败：${String(e?.message || e)}`);
    }
  };

  return (
    <Row
      stack
      label="导出 / 导入全部设置"
      hint={`备份或迁移本站全部 ${SETTING_KEYS.length} 类本机设置（外观、翻译、AI 服务商、补全方案、编译器偏好、自定义主题等）；不含对话记录、代码草稿与翻译缓存。`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <SmallButton onClick={doExport}>
          <FileJson className="size-3.5" />
          导出（.json）
        </SmallButton>
        <SmallButton onClick={() => fileRef.current?.click()} disabled={importing}>
          {importing ? <Spinner className="size-3.5" /> : <Upload className="size-3.5" />}
          导入设置文件
        </SmallButton>
        <label className="text-muted-foreground flex cursor-pointer items-center gap-2 text-[11px]">
          <input
            type="checkbox"
            checked={importMode === 'replace'}
            onChange={(e) => setImportMode(e.target.checked ? 'replace' : 'merge')}
          />
          替换模式（先清空本机同类设置再写入）
        </label>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(e) => {
            onImportFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </div>
      {ioMsg && (
        <p className={`text-[11px] leading-relaxed ${ioMsg.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
          {ioMsg.msg}
        </p>
      )}
    </Row>
  );
}
