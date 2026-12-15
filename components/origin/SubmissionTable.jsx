import { CircleCheck, CircleHelp, CircleX, History, Loader2, PauseCircle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { normalizeOriginVerdict } from '@/lib/origin-bridge.mjs';
import { submissionUrl } from '@/lib/origin-submissions.mjs';

const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'medium', hour12: false });

function RowStatus({ row, connected }) {
  const accepted = row.state === 'final' && normalizeOriginVerdict(row.status) === 'ac';
  const failed = row.state === 'rejected' || (row.state === 'final' && !accepted);
  const polling = row.state === 'pending' && connected;
  const busy = polling || row.state === 'sending';
  const Icon = accepted ? CircleCheck : failed ? CircleX : busy ? Loader2 : row.state === 'unknown' ? CircleHelp : PauseCircle;
  const color = accepted ? 'text-emerald-700 dark:text-emerald-400' : failed ? 'text-rose-600 dark:text-rose-400'
    : busy ? 'text-primary' : 'text-amber-700 dark:text-amber-400';
  let hint = '';
  if (row.state === 'paused') hint = row.needUser === 'login' ? '登录后续查' : row.needUser === 'captcha' ? '验证后续查' : '查询已暂停';
  if (row.state === 'pending') hint = !connected ? '连接扩展后续查' : row.retrying ? '正在重试查询' : `已查询 ${row.attempts} 次`;
  return (
    <div>
      <span className={`inline-flex items-center gap-1.5 font-medium ${color}`}>
        <Icon className={`size-3.5 shrink-0 ${busy ? 'motion-safe:animate-spin' : ''}`} />{row.status}
      </span>
      {hint && <span className="text-muted-foreground mt-0.5 block text-[11px]">{hint}</span>}
    </div>
  );
}

export default function SubmissionTable({ rows, refresh, platform, urls, connected }) {
  return (
    <section data-origin-submissions aria-label="本站提交记录" className="min-w-0 overflow-hidden rounded-lg border text-xs">
      <div className="flex flex-wrap items-center justify-between gap-1 px-3 py-2.5">
        <h3 className="flex items-center gap-1.5 font-medium"><History className="text-muted-foreground size-3.5" />本站提交记录</h3>
        <span className="text-muted-foreground">本机 · 本题 {rows.length} 条</span>
      </div>
      <div className="max-h-72 overflow-auto border-t">
        <table aria-label="本站提交记录" className="w-full text-left whitespace-nowrap tabular-nums">
          <thead className="bg-muted text-muted-foreground sticky top-0 z-10 [&_th]:px-3 [&_th]:py-2 [&_th]:font-medium">
            <tr><th>提交号</th><th>评测状态</th><th>查询</th><th>提交时间</th><th>语言</th><th>长度</th><th>耗时</th><th>内存</th></tr>
          </thead>
          <tbody className="divide-y" aria-live="polite">
            {!rows.length && <tr><td className="text-muted-foreground px-3 py-4" colSpan={8}>暂无记录，使用「一键提交」后显示。</td></tr>}
            {rows.map((row) => (
              <tr key={row.key} data-submission-id={row.submissionId || undefined} className="hover:bg-muted/40 [&_td]:px-3 [&_td]:py-2">
                <td>{row.submissionId || row.state === 'unknown' ? (
                  <a className="text-primary font-medium hover:underline" target="_blank" rel="noreferrer" href={submissionUrl(platform, urls, row.submissionId)}>
                    {row.submissionId ? `#${row.submissionId}` : '原站核对'}
                  </a>
                ) : '—'}</td>
                <td><RowStatus row={row} connected={connected} /></td>
                <td>{['pending', 'paused'].includes(row.state) ? (
                  <Button type="button" variant="ghost" size="sm" disabled={!connected} onClick={() => refresh(row)}
                    aria-label={`查询提交 ${row.submissionId}`} title="只查询状态，不重新提交" className="h-7 px-1.5 text-xs">
                    <RefreshCw className="size-3" />{row.state === 'paused' ? '续查' : '刷新'}
                  </Button>
                ) : '—'}</td>
                <td>{dateFormat.format(row.createdAt)}</td>
                <td>{row.language}</td>
                <td>{row.size == null ? '—' : `${row.size} B`}</td>
                <td>{row.timeMs == null ? '—' : `${row.timeMs} ms`}</td>
                <td>{row.memoryKb == null ? '—' : `${row.memoryKb} KB`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
