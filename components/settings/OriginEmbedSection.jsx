'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, FolderOpen, Puzzle, RefreshCw } from 'lucide-react';

import { useSettings } from '@/components/settings';
import { Group, Pad, Row, SegButtons, SmallButton, SwitchRow } from '@/components/settings/controls';
import {
  BRIDGE_TYPES,
  createBridgeMessage,
  describeExtensionVersionDiff,
  EXTENSION_DOWNLOAD_PATH,
  EXTENSION_LOCAL_DIR,
  isBridgeMessage,
  LATEST_EXTENSION_VERSION,
  normalizeOriginEmbed,
} from '@/lib/origin-bridge.mjs';
import { PLATFORMS } from '@/lib/platforms';

const TAB_OPTIONS = [
  { id: 'statement', label: '原题完整页' },
  { id: 'submit', label: '提交页' },
  { id: 'records', label: '提交记录' },
];

const HEIGHT_OPTIONS = [
  { id: '560', label: '紧凑 560' },
  { id: '760', label: '标准 760' },
  { id: '980', label: '宽敞 980' },
  { id: '1200', label: '全高 1200' },
];

export default function OriginEmbedSection() {
  const { settings, setSettings } = useSettings();
  const cfg = normalizeOriginEmbed(settings.originEmbed);
  const [bridge, setBridge] = useState(null);
  const [probing, setProbing] = useState(false);

  const patch = (next) => {
    setSettings((prev) => ({
      ...prev,
      originEmbed: normalizeOriginEmbed({ ...(prev.originEmbed || {}), ...next }),
    }));
  };

  const probe = () => {
    if (typeof window === 'undefined') return;
    setProbing(true);
    window.postMessage(createBridgeMessage(BRIDGE_TYPES.HELLO, { source: 'settings' }), window.location.origin);
    window.setTimeout(() => setProbing(false), 600);
  };

  useEffect(() => {
    const onMessage = (event) => {
      if (event.source !== window || !isBridgeMessage(event.data)) return;
      if (event.data.type === BRIDGE_TYPES.READY) {
        setBridge(event.data.payload || { impl: 'extension' });
        setProbing(false);
      }
    };
    window.addEventListener('message', onMessage);
    probe();
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const versionDiff = bridge ? describeExtensionVersionDiff(bridge.version, LATEST_EXTENSION_VERSION) : null;

  return (
    <Group
      id="origin-embed"
      title="原站内嵌与一键提交（浏览器扩展）"
      desc="在每道题页面题目信息下方内嵌原站完整网页，支持读取编辑器代码自动填充与一键提交，适配当前全部公开平台。"
    >
      <Pad>
        <div
          data-ext-version-status={versionDiff?.status || 'none'}
          className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3 py-2.5 ${
            versionDiff?.hasUpdate
              ? 'border-amber-500/40 bg-amber-500/10'
              : 'bg-muted/40'
          }`}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            {versionDiff?.hasUpdate ? (
              <AlertTriangle className="size-4 shrink-0 text-amber-500" />
            ) : bridge ? (
              <CheckCircle2 className="size-4 shrink-0 text-emerald-500" />
            ) : (
              <Puzzle className="text-muted-foreground size-4 shrink-0" />
            )}
            <div className="min-w-0">
              <p className="text-[13px] font-medium">
                {versionDiff?.hasUpdate
                  ? `已连接 AC 原站联动扩展 v${versionDiff.installed}（站点最新 v${versionDiff.latest}，建议更新）`
                  : bridge
                    ? `已连接 AC 原站联动扩展 ${versionDiff?.label || `v${bridge.version || '1.0.0'}`}`
                    : `尚未检测到浏览器扩展（最新版本 v${LATEST_EXTENSION_VERSION}，安装后刷新即可生效）`}
              </p>
              <p className="text-muted-foreground text-[11px] leading-relaxed">
                {versionDiff?.hasUpdate
                  ? versionDiff.detail
                  : bridge
                    ? `已启用能力：${(bridge.caps || []).join(' / ') || '内嵌 + 一键提交'} · Cookie 兼容：${bridge.cookieCompat ? '开启' : '关闭'}`
                    : `在 Chrome / Edge 打开 chrome://extensions，开启「开发者模式」，点击「加载已解压的扩展程序」并选择仓库中的 ${EXTENSION_LOCAL_DIR} 目录。`}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SmallButton onClick={probe} disabled={probing}>
              <RefreshCw className={`size-3.5 ${probing ? 'animate-spin' : ''}`} />
              重新检测
            </SmallButton>
            <a
              href={EXTENSION_DOWNLOAD_PATH}
              download="ac-bridge-extension.zip"
              className="bg-primary text-primary-foreground inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-opacity hover:opacity-90"
            >
              <Download className="size-3.5" />
              {versionDiff?.hasUpdate ? `下载最新版 v${versionDiff.latest}` : `下载扩展包 v${LATEST_EXTENSION_VERSION} (.zip)`}
            </a>
          </div>
          {versionDiff?.hasUpdate && versionDiff.changes.length > 0 ? (
            <ul className="w-full list-inside list-disc space-y-0.5 border-t border-amber-500/25 pt-2 text-[11px] text-amber-900 dark:text-amber-200">
              {versionDiff.changes.map((item) => (
                <li key={item.version}>
                  <span className="font-mono font-medium">v{item.version}</span>：{item.summary}
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="text-muted-foreground inline-flex items-center gap-1">
            <FolderOpen className="size-3.5" />
            已统一适配平台：
          </span>
          {PLATFORMS.map((p) => (
            <span
              key={p.id}
              className="bg-background inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-medium"
            >
              <span className={`size-1.5 rounded-full ${p.dot}`} />
              {p.label}
            </span>
          ))}
        </div>
      </Pad>

      <SwitchRow
        label="在题目页底部显示原站面板"
        hint="关闭后将隐藏题目详情页与模拟赛题面底部的原站内嵌区域。"
        checked={cfg.enabled}
        onChange={(enabled) => patch({ enabled })}
      />

      <SwitchRow
        label="进入题目页自动加载原站完整网页"
        hint="默认关闭：原题网页保持隐藏，只有点击「一键提交」或手动点「打开原题网页」时才加载，节省流量与渲染开销。"
        checked={cfg.autoLoad}
        disabled={!cfg.enabled}
        onChange={(autoLoad) => patch({ autoLoad })}
      />

      <Row label="默认打开的原站标签" hint="控制进入题目页时内嵌窗口默认定位到原题完整页、提交页或个人提交记录。">
        <SegButtons
          ariaLabel="默认原站标签"
          size="sm"
          options={TAB_OPTIONS}
          value={cfg.defaultTab}
          onChange={(defaultTab) => patch({ defaultTab })}
        />
      </Row>

      <Row label="内嵌窗口默认高度" hint="也可在题目页原站面板右下角实时调整。">
        <SegButtons
          ariaLabel="内嵌窗口高度"
          size="sm"
          options={HEIGHT_OPTIONS}
          value={String(cfg.height)}
          onChange={(v) => patch({ height: Number(v) })}
        />
      </Row>

      <SwitchRow
        label="精简原站导航栏"
        hint="默认关闭，完整保留原站全部导航与元素；开启后扩展会在内嵌窗口内隐藏部分外围页头。"
        checked={cfg.compactOrigin}
        disabled={!cfg.enabled}
        onChange={(compactOrigin) => patch({ compactOrigin })}
      />

      <SwitchRow
        label="一键提交前二次确认"
        hint="开启后点击「一键提交」会弹出确认提示，防止误提交草稿。"
        checked={cfg.confirmSubmit}
        disabled={!cfg.enabled}
        onChange={(confirmSubmit) => patch({ confirmSubmit })}
      />
    </Group>
  );
}
