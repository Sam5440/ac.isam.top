'use client';

/**
 * 设置页「AI 助手」顶部能力总览条：
 * 一眼展示「实时翻译」「AI 对话」「AI 代码补全」三项功能的当前绑定状态、
 * 使用模型与就绪度，点击卡片平滑定位至对应配置区域。
 */

import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Languages,
  MessageSquare,
  PowerOff,
  Sparkles,
} from 'lucide-react';

import { useSettings } from '@/components/settings';
import { useExtensionReady } from '@/components/useExtensionReady';
import { isLocalHost, normalizeProviders, providerReady, resolveTranslationCfg } from '@/lib/ai-providers';
import { chatReady, resolveChatCfg } from '@/lib/chat';
import {
  AI_SETTINGS_CHANGED_EVENT,
  isCompletionReady,
  loadAiSettings,
} from '@/lib/ai/ai-settings';

const API_TYPE_BADGE = {
  'deepseek-fim': 'DeepSeek FIM',
  'openai-chat': 'OpenAI Chat',
  'openai-completion': 'OpenAI FIM',
  ollama: 'Ollama 原生',
  webllm: 'WebGPU 本地',
};

function scrollToSection(id) {
  if (typeof document === 'undefined') return;
  const el = document.getElementById(id);
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function StatusBadge({ status }) {
  if (status === 'ready') {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
        <CheckCircle2 className="size-3" />
        已就绪
      </span>
    );
  }
  if (status === 'off') {
    return (
      <span className="text-muted-foreground bg-muted/60 inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium">
        <PowerOff className="size-3" />
        未启用
      </span>
    );
  }
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
      <AlertCircle className="size-3" />
      待配置
    </span>
  );
}

export default function AiOverviewBar() {
  const { settings } = useSettings();
  const [ai, setAi] = useState(null);
  const ext = useExtensionReady();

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

  const providers = normalizeProviders(settings.aiProviders);
  const findProvider = (assignModule) => {
    const pid = assignModule?.providerId;
    const id = !pid || pid === 'auto' ? providers.activeId : pid;
    return providers.list.find((p) => p.id === id) || null;
  };

  // 1. 实时翻译
  const transProvider = findProvider(settings.aiAssign?.translation);
  const transCfg = resolveTranslationCfg(settings);
  const transReady = !!(
    transProvider &&
    providerReady(transProvider) &&
    transCfg.baseUrl &&
    (transCfg.apiKey || isLocalHost(transCfg.baseUrl))
  );

  // 2. AI 对话
  const chatProvider = findProvider(settings.aiAssign?.chat);
  const chatIsDeepSeek = settings.chat?.source !== 'inline';
  const chatCfg = resolveChatCfg(settings);
  const isChatReady = chatIsDeepSeek ? ext.status === 'ready' : chatReady(chatCfg);
  const chatModeLabel = settings.chat?.mode === 'agent' ? 'Agent 沙盒' : '普通对话';

  // 3. AI 代码补全
  const compCheck = ai ? isCompletionReady(ai) : { ready: false, reason: '加载中…' };
  const compStatus = !ai?.enabled ? 'off' : compCheck.ready ? 'ready' : 'pending';
  const compModeLabel = API_TYPE_BADGE[ai?.apiType] || '在线模型';
  const compTriggerLabel = ai?.trigger === 'manual' ? '手动 Alt+\\' : `自动 ${ai?.debounceMs ?? 0}ms`;

  const cards = [
    {
      id: 'ai-assign-translation',
      title: '实时翻译',
      icon: Languages,
      status: transReady ? 'ready' : 'pending',
      primary: transReady
        ? transProvider?.name || '已配置服务商'
        : '尚未配置可用服务商',
      secondary: transReady
        ? `模型 ${settings.aiAssign?.translation?.model || transProvider?.models?.[0] || transCfg.model}`
        : '点击定位到翻译模型分配',
    },
    {
      id: 'ai-chat',
      title: 'AI 对话',
      icon: MessageSquare,
      status: isChatReady ? 'ready' : 'pending',
      primary: chatIsDeepSeek
        ? isChatReady
          ? `DeepSeek 网页版 · ${chatModeLabel}`
          : ext.status === 'outdated'
            ? '需要更新浏览器扩展'
            : ext.status === 'checking'
              ? '正在检测浏览器扩展…'
              : '未检测到扩展，DeepSeek 不可用'
        : isChatReady
          ? `${chatProvider?.name || '服务商'} · ${chatModeLabel}`
          : '尚未配置可用服务商',
      secondary: chatIsDeepSeek
        ? `模型 ${chatCfg.model}`
        : isChatReady
          ? `模型 ${chatCfg.model}`
          : '点击定位到对话设置与模型分配',
    },
    {
      id: 'ai-completion',
      title: 'AI 代码补全',
      icon: Sparkles,
      status: compStatus,
      primary: ai?.enabled
        ? `${compModeLabel} · ${compTriggerLabel}`
        : `未开启 · ${compModeLabel}`,
      secondary:
        ai?.apiType === 'webllm'
          ? ai.webllmModel || '未选本地模型'
          : compCheck.ready
            ? `${ai.resolvedProviderName || '服务商'} · ${ai.model}`
            : compCheck.reason,
    },
  ];

  return (
    <section aria-label="AI 能力总览" className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
      {cards.map((card) => {
        const Icon = card.icon;
        return (
          <button
            key={card.id}
            type="button"
            onClick={() => scrollToSection(card.id)}
            className="bg-card hover:border-primary/40 hover:bg-accent/30 flex min-w-0 cursor-pointer flex-col gap-1.5 rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <div className="flex w-full items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1.5 text-xs font-semibold">
                <Icon className="text-primary size-3.5 shrink-0" />
                <span className="truncate">{card.title}</span>
              </span>
              <StatusBadge status={card.status} />
            </div>
            <p className="text-foreground truncate text-xs font-medium">{card.primary}</p>
            <p className="text-muted-foreground truncate text-[11px]">{card.secondary}</p>
          </button>
        );
      })}
    </section>
  );
}
