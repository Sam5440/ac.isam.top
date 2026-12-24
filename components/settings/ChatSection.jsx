'use client';

/**
 * 设置页「AI 助手 → AI 对话」组：连接状态条、悬浮按钮与窗口层级开关、
 * 上下文注入开关、清空全部对话记录（带二次确认）。
 */

import { AlertCircle, CheckCircle2, Trash2 } from 'lucide-react';

import { useSettings } from '@/components/settings';
import { useExtensionReady } from '@/components/useExtensionReady';
import ExtensionActions from '@/components/origin/ExtensionActions';
import { clearAllChats } from '@/lib/chat-store';
import { chatClient } from '@/lib/chat-worker-client';
import { chatReady, resolveChatCfg } from '@/lib/chat';
import { clearDeepSeekConversations } from '@/lib/deepseek-bridge';
import { DEEPSEEK_MODELS } from '@/lib/deepseek-web.mjs';
import { LATEST_EXTENSION_VERSION } from '@/lib/origin-bridge.mjs';
import { toast } from '@/lib/toast';
import { Group, Pad, Row, SegButtons, SmallButton, SwitchRow } from './controls';

const DEEPSEEK_MODEL_OPTIONS = DEEPSEEK_MODELS.map((item) => ({
  id: item.id,
  label:
    item.id === 'deepseek-chat'
      ? '快速'
      : item.id === 'deepseek-reasoner'
        ? '深度思考'
        : item.id === 'deepseek-search'
          ? '联网搜索'
          : '深度思考 + 搜索',
}));

export default function ChatSection() {
  const { settings, setSettings } = useSettings();
  const chat = settings.chat || {};

  const patchChat = (p) =>
    setSettings((prev) => ({ ...prev, chat: { ...(prev.chat || {}), ...p } }));

  const source = chat.source === 'inline' ? 'inline' : 'deepseek';
  const isDeepSeek = source === 'deepseek';
  const ext = useExtensionReady();
  const deepseekReady = ext.status === 'ready';
  const cfg = resolveChatCfg(settings);
  const ready = isDeepSeek ? deepseekReady : chatReady(cfg);
  const deepseekLabel = DEEPSEEK_MODELS.find((item) => item.id === cfg.model)?.label || cfg.model;

  const clearAll = () => {
    if (!window.confirm('确定清空全部本机 AI 对话会话记录？此操作不可撤销。')) return;
    const n = clearAllChats();
    clearDeepSeekConversations();
    // 同步清掉引擎内存态，否则已打开的对话面板会继续显示旧会话
    chatClient.reset();
    if (n) toast.success(`已清空 ${n} 个会话记录`);
    else toast.info('当前没有可清空的对话记录');
  };

  return (
    <Group
      id="ai-chat"
      title="AI 对话"
      desc="手机和电脑均以浮窗打开，默认与页面同级且不阻挡窗口外的滚动与代码编辑。默认使用 DeepSeek 网页版（经浏览器扩展代理，无需 API Key），也可在下方改为站内 AI 使用自己的 API。"
    >
      <Pad>
        <div
          className={`flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
            ready
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
          }`}
        >
          {ready ? (
            <CheckCircle2 className="size-4 shrink-0" />
          ) : (
            <AlertCircle className="size-4 shrink-0" />
          )}
          <span className="min-w-0 flex-1 break-all">
            {isDeepSeek
              ? deepseekReady
                ? `DeepSeek 网页版就绪：经浏览器扩展代理请求 chat.deepseek.com${ext.version ? ` · 扩展 v${ext.version}` : ''} · 模型 ${deepseekLabel}`
                : ext.status === 'checking'
                  ? '正在检测浏览器扩展…'
                  : ext.status === 'outdated'
                    ? `需要更新浏览器扩展（已安装 ${ext.version ? `v${ext.version}` : '旧版本'}，需要 v${LATEST_EXTENSION_VERSION} 及以上）`
                    : '未检测到浏览器扩展 —— DeepSeek 请求需要「AC 题库 · 原站内嵌与一键提交」扩展代理，安装并启用后刷新页面。'
              : ready
                ? `站内 AI 就绪：${cfg.baseUrl} · 模型 ${cfg.model}${cfg.proxy ? ' · 经本站转发' : ' · 浏览器直连'}`
                : '尚未配置可用对话模型 —— 请在上方添加服务商并在「各功能使用的模型 → AI 对话」确认模型，或切回 DeepSeek 网页版。'}
          </span>
          {isDeepSeek && ext.status !== 'ready' && ext.status !== 'checking' && (
            <ExtensionActions size="sm" />
          )}
        </div>
        {isDeepSeek && deepseekReady && ext.diff?.hasUpdate && (
          <div className="text-muted-foreground mt-2 flex flex-wrap items-center gap-2 text-xs">
            <span className="min-w-0 flex-1">{ext.diff.detail}</span>
            <ExtensionActions size="sm" />
          </div>
        )}
      </Pad>

      <Row
        label="默认对话来源"
        hint="DeepSeek 使用网页版对话接口，由扩展代理请求并附带官网登录态与 Cookie，无需 API Key；站内 AI 使用上方配置的服务商与模型。浮窗顶部切换后会同步更新这里。"
      >
        <SegButtons
          ariaLabel="默认对话来源"
          value={source}
          onChange={(v) => patchChat({ source: v })}
          options={[
            { id: 'deepseek', label: 'DeepSeek' },
            { id: 'inline', label: '站内 AI' },
          ]}
        />
      </Row>
      <Row
        label="DeepSeek 模型"
        hint="深度思考会显示思考过程，联网搜索会触发网页搜索。浮窗内也可随时切换。"
      >
        <SegButtons
          ariaLabel="DeepSeek 模型"
          value={chat.deepseekModel || 'deepseek-chat'}
          onChange={(v) => patchChat({ deepseekModel: v })}
          options={DEEPSEEK_MODEL_OPTIONS}
        />
      </Row>
      <SwitchRow
        label="题目页 AI 悬浮按钮"
        hint="在题目页右下角显示 AI 对话入口。"
        checked={chat.floatingButton !== false}
        onChange={(v) => patchChat({ floatingButton: v })}
      />
      <SwitchRow
        label="AI 对话窗口浮于上层"
        hint="关闭时窗口与页面操作同级（不抢占 Toast、菜单等上层浮层），打开窗口后仍可滚动页面、点击下层按钮和编辑代码；开启后窗口固定显示在其他页面元素和提示上方。两种模式都不遮挡窗口外的操作，窗口可拖动、拖拽上/下/左/右四条边或四个角缩放（最小 400×400），任何一条边都不会被拖出浏览器视口。"
        checked={chat.floatOnTop === true}
        onChange={(v) => patchChat({ floatOnTop: v })}
      />
      <Row
        label="默认对话模式"
        hint="对话：普通问答。Agent：模型可在浏览器沙盒里真实运行代码、按样例自检后迭代（wasm，不联网、不落盘）。面板内可随时切换，选择随会话保存。"
      >
        <SegButtons
          ariaLabel="默认对话模式"
          value={chat.mode === 'agent' ? 'agent' : 'chat'}
          onChange={(v) => patchChat({ mode: v })}
          options={[
            { id: 'chat', label: '对话' },
            { id: 'agent', label: 'Agent' },
          ]}
        />
      </Row>
      <Row
        label="当前对话模型"
        hint={isDeepSeek
          ? 'DeepSeek 网页版模型，与「DeepSeek 模型」同步，不影响翻译与代码补全。'
          : '与上方「各功能使用的模型 → AI 对话」同步，不影响翻译与代码补全。'}
      >
        <span className="text-muted-foreground font-mono text-xs">
          {isDeepSeek ? deepseekLabel : ready ? cfg.model : '未配置'}
        </span>
      </Row>
      <SwitchRow
        label="自动附带当前题面"
        hint="把题目标题、题面（自动截断）与时间 / 内存限制放入上下文，AI 能直接针对本题作答。"
        checked={chat.includeStatement !== false}
        onChange={(v) => patchChat({ includeStatement: v })}
      />
      <SwitchRow
        label="自动附带题目样例"
        hint="附带样例输入输出（默认前三组）。关闭后 AI 只看题面，回答更聚焦思路。"
        checked={chat.includeSamples !== false}
        onChange={(v) => patchChat({ includeSamples: v })}
      />
      <SwitchRow
        label="自动附带编辑器代码"
        hint="编译器面板打开时，把当前代码草稿一并放入上下文，可直接让 AI 解释 / 修改。"
        checked={chat.includeCode !== false}
        onChange={(v) => patchChat({ includeCode: v })}
      />
      <SwitchRow
        label="自动附带最近一次运行结果"
        hint="跑过样例后，附上编译错误或各样例判定 / 耗时，方便 AI 帮你 Debug。"
        checked={chat.includeRunErrors !== false}
        onChange={(v) => patchChat({ includeRunErrors: v })}
      />
      <Row
        label="对话记录"
        hint="保存在本机浏览器：每会话最多 60 条，每题最多 20 个会话。"
      >
        <SmallButton tone="danger" onClick={clearAll}>
          <Trash2 className="size-3.5" />
          清空全部
        </SmallButton>
      </Row>
    </Group>
  );
}
