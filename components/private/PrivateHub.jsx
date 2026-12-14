'use client';

/**
 * 私有化平台首页：/contests/private
 *
 * 三块内容：
 *  1. 已入库的加密场次（点击 → 输入密码 → 浏览器内解密）；
 *  2. 「添加提示词」——交给任意 AI Agent 就能按同一格式产出载荷；
 *  3. 「加密代码用法」——本地跑 scripts/private-vault.mjs 生成密文再 PR。
 */

import Link from 'next/link';
import { useId, useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  FileLock2,
  KeyRound,
  Lock,
  ShieldCheck,
  Terminal,
  Unlock,
} from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { PRIVATE_PROMPT, PRIVATE_SHARE_NOTES, PRIVATE_USAGE } from '@/lib/private-guide.mjs';
import { formatBytes } from '@/lib/private-vault.mjs';
import { usePrivateVaultList } from '@/lib/private-store';
import { clearAllSavedUnlocks, useSavedUnlocks } from '@/lib/private-unlock-store';
import { unlockDaysLeft } from '@/lib/private-unlock.mjs';
import { formatDateTime } from '@/lib/utils';

function CopyButton({ text, label = '复制' }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };
  return (
    <Button type="button" variant="outline" size="sm" onClick={copy} className="shrink-0">
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      {copied ? '已复制' : label}
    </Button>
  );
}

function Collapsible({ title, description, icon: Icon, text, children }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <Card>
      <CardHeader>
        <div className="flex items-start gap-3">
          <button
            type="button"
            aria-label={title}
            aria-expanded={open}
            aria-controls={open ? panelId : undefined}
            className="focus-visible:ring-ring flex min-w-0 flex-1 cursor-pointer items-start gap-3 rounded-lg text-left select-none focus-visible:ring-2"
            onClick={() => setOpen((current) => !current)}
          >
            <span className="bg-muted text-muted-foreground grid size-9 shrink-0 place-items-center rounded-lg max-sm:hidden">
              <Icon className="size-4" />
            </span>
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              <span className="flex items-center gap-2 text-base leading-tight font-semibold tracking-tight">
                {title}
                <ChevronDown className={`text-muted-foreground size-4 shrink-0 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} />
              </span>
              <span className="text-muted-foreground mt-1 block text-sm">{description}</span>
            </span>
          </button>
          <CopyButton text={text} />
        </div>
      </CardHeader>
      {open ? (
        <CardContent id={panelId} className="space-y-3 [overflow-wrap:anywhere]">
          <pre className="bg-muted/50 max-h-[28rem] overflow-auto rounded-lg border p-3 text-[11.5px] leading-5 whitespace-pre-wrap">
            {text}
          </pre>
          {children}
        </CardContent>
      ) : null}
    </Card>
  );
}

export default function PrivateHub({ contests = [] }) {
  const unlocked = usePrivateVaultList();
  const saved = useSavedUnlocks();
  const unlockedSet = useMemo(() => new Set(unlocked), [unlocked.join('|')]);
  const total = contests.reduce((sum, c) => sum + (c.bytes ?? 0), 0);
  const savedCount = Object.keys(saved).length;
  const savedMaxDays = Object.values(saved).reduce((max, r) => Math.max(max, unlockDaysLeft(r)), 0);

  const forgetAll = () => {
    if (!savedCount) return;
    if (!window.confirm(`清除本机记住的 ${savedCount} 场密码？清除后需要重新输入。`)) return;
    clearAllSavedUnlocks();
  };

  return (
    <div className="space-y-6 py-10">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-3xl font-bold tracking-tight">私有化</h1>
          <Badge variant="secondary" className="gap-1">
            <Lock className="size-3" />
            端到端加密
          </Badge>
        </div>
        <p className="text-muted-foreground mt-2 max-w-3xl text-sm leading-6">
          这里的题目只以密文存放在 GitHub 仓库里。你输入密码后，密钥在本地派生、题面在本地解密，
          服务器与构建流程从不接触明文。默认在这台设备上记住 30 天，也可以随时上锁清除；
          还可以生成带密码的链接，让对方点开即自动解锁。
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardContent className="p-5">
            <div className="text-muted-foreground text-xs">已入库场次</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">{contests.length}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <div className="text-muted-foreground text-xs">密文总体积</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">{formatBytes(total)}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <div className="text-muted-foreground text-xs">本会话已解锁 / 本机免密</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">
              {unlocked.length} <span className="text-muted-foreground text-base font-normal">/ {savedCount}</span>
            </div>
            <div className="text-muted-foreground mt-1 text-[11px]">
              {savedCount ? `最长还可免密 ${savedMaxDays} 天` : '未记住任何密码'}
            </div>
          </CardContent>
        </Card>
      </div>

      <section className="space-y-3">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <FileLock2 className="size-4" />
          加密场次
        </h2>
        {contests.length === 0 ? (
          <Card>
            <CardContent className="text-muted-foreground p-8 text-center text-sm">
              还没有私有化比赛。按下面的提示词整理题面，用加密脚本入库后即可出现在这里。
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardContent className="divide-y p-0">
              {contests.map((c) => (
                <Link
                  key={c.id}
                  href={`/contests/private/${encodeURIComponent(c.id)}`}
                  className="hover:bg-accent/40 flex flex-wrap items-center gap-3 px-4 py-3 transition-colors"
                >
                  <span
                    className={`grid size-9 shrink-0 place-items-center rounded-md ${
                      unlockedSet.has(c.id) ? 'bg-emerald-500/10 text-emerald-500' : 'bg-muted text-muted-foreground'
                    }`}
                  >
                    {unlockedSet.has(c.id) ? <Unlock className="size-4" /> : <Lock className="size-4" />}
                  </span>
                  <span className="min-w-0 flex-[1_1_11rem]">
                    <span className="block truncate text-sm font-medium">{c.label}</span>
                    <span className="text-muted-foreground block truncate font-mono text-[11px]">{c.id}</span>
                  </span>
                  <div className="text-muted-foreground ml-auto flex flex-wrap items-center justify-end gap-3 text-xs">
                    <Badge variant="outline" className="text-muted-foreground font-mono tabular-nums">
                      {formatBytes(c.bytes)}
                    </Badge>
                    <span className="hidden tabular-nums sm:block">{formatDateTime(c.createdAt)}</span>
                    <span className="inline-flex items-center gap-1">
                      {unlockedSet.has(c.id)
                        ? '已解锁'
                        : saved[c.id]
                          ? `免密 ${unlockDaysLeft(saved[c.id])} 天`
                          : '输入密码'}
                      <ArrowRight className="size-3.5" />
                    </span>
                  </div>
                </Link>
              ))}
            </CardContent>
          </Card>
        )}
        {savedCount ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed px-3 py-2">
            <span className="text-muted-foreground inline-flex items-center gap-1.5 text-[11.5px] leading-5">
              <KeyRound className="size-3.5 shrink-0" />
              这台设备已记住 {savedCount} 场密码（30 天有效），共享设备请及时清除。
            </span>
            <Button type="button" variant="outline" size="sm" onClick={forgetAll}>
              清除本机记住的密码
            </Button>
          </div>
        ) : null}
      </section>

      <section className="space-y-3">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <KeyRound className="size-4" />
          添加新比赛
        </h2>
        <p className="text-muted-foreground text-sm leading-6">
          把下面这段提示词交给任意 AI Agent（或自己照着做），它会产出符合本站格式的明文载荷；
          再用第二段命令在本地加密。仓库里只会多出密文与一条索引记录。
        </p>
        <Collapsible
          title="① 添加提示词"
          description="整段复制给 AI，附带题目来源（链接 / 题册 HTML / PDF 提取文本）。"
          icon={FileLock2}
          text={PRIVATE_PROMPT}
        >
          <p className="text-muted-foreground text-[11px] leading-5">
            提示词里已经写死了字段、样例与公式约定；Agent 产出后先用
            <code className="bg-muted mx-1 rounded px-1 py-0.5 font-mono">scripts/private-vault.mjs pack</code>
            校验并加密，载荷不合法会直接报错，不会写出半成品。
          </p>
        </Collapsible>
        <Collapsible
          title="② 加密代码用法"
          description="Node 22 本地执行：PBKDF2-HMAC-SHA256（31 万轮）+ AES-256-GCM。"
          icon={Terminal}
          text={PRIVATE_USAGE}
        >
          <div className="text-muted-foreground space-y-2 text-[11.5px] leading-6">
            <p>
              <strong className="text-foreground">密码怎么选：</strong>
              密码不会入库，忘记就无法恢复（AES-GCM 没有后门）。建议 12 位以上、只通过私下渠道告诉需要的人。
            </p>
            <p>
              <strong className="text-foreground">改了题目怎么办：</strong>
              用同一个 id 重新 pack 即可覆盖密文；密码也可以换（密文里带自己的盐与 IV）。
            </p>
            <p>
              <strong className="text-foreground">PR 里能看到什么：</strong>
              只有 <code className="bg-muted rounded px-1 py-0.5 font-mono">data/private/vault/&lt;id&gt;.json</code>{' '}
              与索引里的场次名 / 体积 / 时间，题名、题面、样例、图片全部是密文。
            </p>
          </div>
        </Collapsible>
        <div className="text-muted-foreground rounded-lg border border-dashed p-3 text-[11.5px] leading-5">
          <div className="flex items-start gap-2">
            <ShieldCheck className="mt-0.5 size-3.5 shrink-0" />
            <span>
              安全边界：本站没有服务端数据库，也没有任何「找回密码」接口。加密只能防止仓库与 CDN 泄漏内容，
              不能防止拿到密码的人转发题面。
            </span>
          </div>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {PRIVATE_SHARE_NOTES.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  );
}
