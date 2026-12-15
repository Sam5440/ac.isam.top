import { CalendarDays, Clock, ExternalLink, MemoryStick, Tag } from 'lucide-react';
import Link from 'next/link';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { cn, formatDateTime } from '@/lib/utils';

function MetaItem({ field, icon: Icon, label, className, children }) {
  return (
    <div data-meta-field={field} className={cn('flex min-w-0 items-start gap-2.5', className)}>
      <Icon className="text-muted-foreground mt-0.5 size-4 shrink-0" />
      <div className="min-w-0">
        <div className="text-muted-foreground text-xs">{label}</div>
        <div className="mt-0.5">{children}</div>
      </div>
    </div>
  );
}

export default function ProblemMetaCard({ problem, contestHref, contestTitle, startTime, children }) {
  const appearance = formatDateTime(startTime);
  return (
    <Card data-problem-meta-card="true" className="@container">
      <CardHeader className="pb-3">
        <CardTitle className="text-sm">题目信息</CardTitle>
      </CardHeader>
      <CardContent
        data-problem-meta-grid="true"
        className="grid grid-cols-1 gap-x-6 gap-y-3.5 text-sm @[420px]:grid-cols-2"
      >
        <MetaItem field="id" icon={Tag} label="题号">
          <span className="font-mono break-all">{problem.id}</span>
        </MetaItem>
        {contestHref && (
          <MetaItem field="contest" icon={ExternalLink} label="所属比赛">
            <Link href={contestHref} className="text-primary line-clamp-2 underline-offset-4 hover:underline">
              {contestTitle}
            </Link>
          </MetaItem>
        )}
        {problem.timeLimitMs ? (
          <MetaItem field="time" icon={Clock} label="时间限制" className="@[420px]:col-start-1">
            {(problem.timeLimitMs / 1000).toFixed(problem.timeLimitMs % 1000 ? 1 : 0)} s
          </MetaItem>
        ) : null}
        {problem.memoryLimitMb ? (
          <MetaItem field="memory" icon={MemoryStick} label="内存限制">
            {problem.memoryLimitMb} MB
          </MetaItem>
        ) : null}
        <MetaItem field="appearance" icon={CalendarDays} label="出现时间" className="@[420px]:col-start-1">
          {appearance === '—' ? '暂无记录' : (
            <div className="flex flex-wrap items-baseline gap-x-1.5" title="原比赛开始时间">
              <time dateTime={startTime} className="tabular-nums">{appearance}</time>
              <span className="text-muted-foreground text-xs">北京时间</span>
            </div>
          )}
        </MetaItem>
        {children}
      </CardContent>
    </Card>
  );
}
