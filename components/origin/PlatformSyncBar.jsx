'use client';

import { AlertTriangle, CheckCircle2, ExternalLink, KeyRound, Loader2, RefreshCw, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { LATEST_EXTENSION_VERSION } from '@/lib/origin-bridge.mjs';
import { ORIGIN_PLATFORMS, ORIGIN_PLATFORM_IDS } from '@/lib/origin-platforms.mjs';

const STATE_META = {
  synced: {
    text: '已同步',
    className: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    Icon: CheckCircle2,
  },
  need_login: {
    text: '未同步 · 去登录',
    className: 'border-amber-500/40 bg-amber-500/10 text-amber-800 hover:bg-amber-500/20 dark:text-amber-300',
    Icon: AlertTriangle,
  },
  captcha: {
    text: '待验证',
    className: 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300',
    Icon: ShieldAlert,
  },
  compat_off: {
    text: '兼容已关',
    className: 'border-border bg-muted/60 text-muted-foreground',
    Icon: KeyRound,
  },
  checking: {
    text: '检测中',
    className: 'border-border bg-muted/40 text-muted-foreground',
    Icon: Loader2,
  },
};

/**
 * 在「原站完整网页与站内提交」面板内展示五个 OJ 平台的登录态同步状态；
 * 未同步平台支持直接点击跳转到对应官网登录，切回本页时自动重新检测。
 */
export default function PlatformSyncBar({
  currentPlatform,
  currentLabel,
  currentLoginUrl,
  statuses,
  loading = false,
  supported = true,
  onRefresh,
}) {
  if (!supported) {
    return (
      <div
        data-platform-sync-bar="true"
        data-sync-supported="false"
        className="border-border/70 bg-muted/30 text-muted-foreground flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-xs"
      >
        <KeyRound className="size-3.5 shrink-0" />
        <span>
          当前已连接扩展版本暂不支持各平台登录态检测，升级至 v{LATEST_EXTENSION_VERSION} 后可直接查看全平台同步状态与登录入口。
        </span>
      </div>
    );
  }

  const map = new Map((Array.isArray(statuses) ? statuses : []).map((item) => [item.id, item]));
  const items = ORIGIN_PLATFORM_IDS.map((id) => {
    const spec = ORIGIN_PLATFORMS[id];
    const entry = map.get(id);
    if (entry) {
      return {
        id,
        label: entry.label || spec?.label || id,
        loginUrl: entry.loginUrl || spec?.loginUrl || '',
        state: entry.state || (entry.synced ? 'synced' : 'need_login'),
      };
    }
    return {
      id,
      label: spec?.label || id,
      loginUrl: spec?.loginUrl || '',
      state: 'checking',
    };
  });

  const currentItem = items.find((item) => item.id === currentPlatform) || null;
  const currentNeedsLogin = currentItem?.state === 'need_login';
  const anyOtherNeedsLogin = !currentNeedsLogin && items.some((item) => item.state === 'need_login');
  const syncedCount = items.filter((item) => item.state === 'synced').length;
  const resolvedCount = items.filter((item) => item.state !== 'checking').length;
  const resolvedCurrentLoginUrl = currentLoginUrl || currentItem?.loginUrl || '';

  return (
    <div
      data-platform-sync-bar="true"
      data-sync-supported="true"
      className="border-border/70 bg-muted/25 space-y-2 rounded-lg border px-3 py-2 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 font-medium">
          <KeyRound className="text-primary size-3.5 shrink-0" />
          <span>各平台登录态同步</span>
          <span className="text-muted-foreground font-normal">
            {resolvedCount === 0
              ? '（检测中…）'
              : `（已同步 ${syncedCount}/${items.length}）`}
          </span>
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-6 gap-1 px-2 text-[11px]"
          onClick={onRefresh}
          disabled={loading}
          aria-label="刷新登录状态"
          title="重新检测五个平台的登录 Cookie 与同步状态"
        >
          <RefreshCw className={`size-3 ${loading ? 'animate-spin' : ''}`} />
          刷新登录状态
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {items.map((item) => {
          const isCurrent = item.id === currentPlatform;
          const meta = STATE_META[item.state] || STATE_META.checking;
          const Icon = meta.Icon;
          const spinClass = item.state === 'checking' ? 'animate-spin' : '';
          const ringClass = isCurrent ? 'ring-1 ring-primary/45 font-medium' : '';
          const baseClass = `inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] transition-colors ${meta.className} ${ringClass}`;

          if (item.state === 'need_login' && item.loginUrl) {
            return (
              <a
                key={item.id}
                href={item.loginUrl}
                target="_blank"
                rel="noreferrer"
                data-sync-platform={item.id}
                data-sync-state={item.state}
                data-sync-current={isCurrent ? 'true' : 'false'}
                title={`尚未同步 ${item.label} 登录态，点击前往官网登录`}
                className={baseClass}
              >
                <Icon className="size-3 shrink-0" />
                <span>{item.label}</span>
                <span className="opacity-85">· {meta.text}</span>
                <ExternalLink className="size-2.5 shrink-0 opacity-75" />
              </a>
            );
          }

          return (
            <span
              key={item.id}
              data-sync-platform={item.id}
              data-sync-state={item.state}
              data-sync-current={isCurrent ? 'true' : 'false'}
              title={isCurrent ? `${item.label}（当前题目平台）` : item.label}
              className={baseClass}
            >
              <Icon className={`size-3 shrink-0 ${spinClass}`} />
              <span>{item.label}</span>
              <span className="opacity-85">· {meta.text}</span>
            </span>
          );
        })}
      </div>

      {currentNeedsLogin && resolvedCurrentLoginUrl ? (
        <div
          role="status"
          data-platform-login-prompt="true"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-300"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <AlertTriangle className="size-3.5 shrink-0" />
            <span>
              当前平台「{currentLabel}」尚未同步登录态，请先打开对应网站登录，完成后切回本页会自动刷新。
            </span>
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button asChild size="sm" variant="outline" className="h-6 border-amber-500/40 bg-background/80 px-2 text-[11px]">
              <a
                href={resolvedCurrentLoginUrl}
                target="_blank"
                rel="noreferrer"
                data-platform-login-link={currentPlatform}
              >
                前往 {currentLabel} 登录
                <ExternalLink className="size-3" />
              </a>
            </Button>
          </div>
        </div>
      ) : anyOtherNeedsLogin ? (
        <p className="text-muted-foreground text-[11px]">
          标黄平台尚未同步登录态，点击对应标签即可打开官网登录，返回本页后会自动刷新。
        </p>
      ) : null}
    </div>
  );
}
