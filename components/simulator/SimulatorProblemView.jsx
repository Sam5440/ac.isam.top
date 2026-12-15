'use client';

import Link from 'next/link';
import { useMemo } from 'react';
import { ArrowLeft, Clock, ExternalLink, MemoryStick, Tag } from 'lucide-react';
import { DifficultyBadge, PlatformBadge } from '@/components/Badges';
import JudgeBadge from '@/components/JudgeBadge';
import { JudgeMeta } from '@/components/compiler/SampleChecker';
import AiFab from '@/components/chat/AiFab';
import CopyProblemButton from '@/components/CopyProblemButton';
import ProblemStatementViewer from '@/components/ProblemStatementViewer';
import ProblemViewShell, { ProblemLetterRail, ProblemSwitcher, ProblemTopBar } from '@/components/ProblemViewShell';
import SamplesSection from '@/components/SamplesSection';
import OriginPanel from '@/components/origin/OriginPanel';
import ViewHistoryTracker from '@/components/ViewHistoryTracker';
import SimTimer from '@/components/simulator/SimTimer';
import { useSimulatorProblem } from '@/components/simulator/SimulatorProblemSession';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { originalProblemUrl } from '@/lib/sim-contest.mjs';
import { pairSegments } from '@/lib/statement-segments';
import { tagZh } from '@/lib/tags';

export default function SimulatorProblemView({ contestId }) {
  const { status, contest, message, update, entry, position, problem, problemError, current, contestContext, contestHref } = useSimulatorProblem();
  const segments = useMemo(() => problem ? pairSegments(problem.statementMd, problem.statementZhMd) : [], [problem]);
  if (status !== 'ready') return <div className="text-muted-foreground py-16 text-center">{status === 'loading' ? '正在载入模拟赛…' : message}</div>;
  if (!entry) return <div className="space-y-4 py-10"><p>比赛中没有这道题。</p><Button asChild variant="outline"><Link href={contestHref}>返回模拟赛</Link></Button></div>;
  const label = current.index;
  const url = problem?.url || entry.originalUrl || originalProblemUrl(entry.platform, entry.id);
  return <ProblemViewShell motionPosition={position} motionGroup={`sim:${contestId}`} rail={contest.problems.length > 1 && <ProblemLetterRail contest={contestContext} current={current} />}>
    {problem && <><AiFab problem={{ ...problem, platform: entry.platform }} /><ViewHistoryTracker platform={entry.platform} problemId={problem.id} title={problem.title} titleZh={problem.titleZh ?? null} contestId={problem.contestId} url={problem.url} /></>}
    <Button asChild variant="ghost" size="sm"><Link href={contestHref} className="text-muted-foreground"><ArrowLeft className="size-4" />返回模拟赛 · {contest.name}</Link></Button>
    <div className="min-w-0 space-y-6">
      <SimTimer contest={contest} update={update} problemKey={entry.key} />
      <ProblemTopBar contest={contestContext} current={current} />
      <Card data-problem-card=""><CardHeader><div className="flex flex-wrap items-start gap-4"><div className="bg-primary text-primary-foreground grid h-12 min-w-12 shrink-0 place-items-center rounded-lg px-2 font-mono text-lg font-bold">{label}</div><div className="min-w-0 flex-1 basis-56"><CardTitle className="text-xl leading-snug break-words">{entry.alias || problem?.titleZh || problem?.title || entry.titleZh || entry.title || entry.id}</CardTitle><CardDescription className="mt-1">{entry.id} · {problem?.titleZh || problem?.title || entry.titleZh || entry.title || '原题名称未知'}</CardDescription>
        <div className="mt-3 flex flex-wrap gap-2">
          <PlatformBadge platform={entry.platform} />
          <JudgeBadge type={problem?.judge?.type ?? entry.judgeType} />
          <DifficultyBadge difficulty={problem?.difficulty ?? entry.difficulty} platform={entry.platform} />
          <Badge variant="secondary">{entry.points} 分</Badge>
        </div>
      </div><div className="flex shrink-0 gap-2">{problem?.statementMd && <CopyProblemButton platform={entry.platform} index={problem.index} title={problem.title} titleZh={problem.titleZh} url={problem.url} timeLimitMs={problem.timeLimitMs} memoryLimitMb={problem.memoryLimitMb} statementMd={problem.statementMd} statementZhMd={problem.statementZhMd ?? null} samples={problem.samples ?? []} />}<Button asChild size="sm"><a href={url} target="_blank" rel="noreferrer">原题<ExternalLink className="size-3.5" /></a></Button></div></div><div className="mt-3"><ProblemSwitcher contest={contestContext} current={current} /></div></CardHeader>
        <CardContent>{problemError ? <p className="text-muted-foreground text-sm">{problemError} 可通过右上角原题链接查看。</p> : !problem ? <p className="text-muted-foreground text-sm">正在加载题面…</p> : problem.statementMd || problem.statementPdf ? <ProblemStatementViewer platform={entry.platform} code={problem.id} segments={segments} title={problem.title} titleZh={problem.titleZh} zhModel={problem.translateModel} hasPdf={Boolean(problem.statementPdf)} hasText={Boolean(problem.statementMd)} pdfUrl={problem.statementPdf} pdfFormatted={Boolean(problem.pdfFormattedAt)} pdfFormatModel={problem.pdfFormatModel ?? null} /> : <p className="text-muted-foreground text-sm">题面尚未拉取成功，可通过原题链接查看。</p>}</CardContent>
      </Card>
      {problem?.statementMd && <SamplesSection platform={entry.platform} samples={problem.samples} />}
      {problem && (
        <div className="@container">
          <div
            className={`grid grid-cols-1 gap-4 ${
              problem.tags?.length > 0 ? '@[720px]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]' : ''
            }`}
          >
            <Card data-problem-meta-card="true" className="@container">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm">题目信息</CardTitle>
              </CardHeader>
              <CardContent
                data-problem-meta-grid="true"
                className="grid grid-cols-1 gap-x-6 gap-y-3.5 text-sm @[420px]:grid-cols-2"
              >
                <div data-meta-field="id" className="flex min-w-0 items-start gap-2.5">
                  <Tag className="text-muted-foreground mt-0.5 size-4 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-muted-foreground text-xs">题号</div>
                    <div className="mt-0.5 font-mono text-sm break-all">{problem.id}</div>
                  </div>
                </div>
                <div data-meta-field="contest" className="flex min-w-0 items-start gap-2.5">
                  <ExternalLink className="text-muted-foreground mt-0.5 size-4 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-muted-foreground text-xs">所属比赛</div>
                    <div className="mt-0.5">
                      <Link
                        href={contestHref}
                        className="text-primary line-clamp-2 underline-offset-4 hover:underline"
                      >
                        {contest.name}
                      </Link>
                    </div>
                  </div>
                </div>
                {problem.timeLimitMs ? (
                  <div data-meta-field="time" className="flex min-w-0 items-start gap-2.5 @[420px]:col-start-1">
                    <Clock className="text-muted-foreground mt-0.5 size-4 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-muted-foreground text-xs">时间限制</div>
                      <div className="mt-0.5">
                        {(problem.timeLimitMs / 1000).toFixed(problem.timeLimitMs % 1000 ? 1 : 0)} s
                      </div>
                    </div>
                  </div>
                ) : null}
                {problem.memoryLimitMb ? (
                  <div data-meta-field="memory" className="flex min-w-0 items-start gap-2.5">
                    <MemoryStick className="text-muted-foreground mt-0.5 size-4 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-muted-foreground text-xs">内存限制</div>
                      <div className="mt-0.5">{problem.memoryLimitMb} MB</div>
                    </div>
                  </div>
                ) : null}
                <JudgeMeta key={entry.key} judge={problem.judge} />
              </CardContent>
            </Card>
            {problem.tags?.length > 0 && (
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm">标签</CardTitle>
                </CardHeader>
                <CardContent className="flex flex-wrap gap-1.5">
                  {problem.tags.map((tag) => (
                    <Badge key={tag} variant="secondary">
                      {tagZh(tag)}
                    </Badge>
                  ))}
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      )}
      <OriginPanel
        platform={entry.platform}
        problemId={entry.id}
        contestId={problem?.contestId ?? null}
        index={problem?.index ?? null}
        url={url}
        storageKey={`${entry.platform}:${entry.id}`}
      />
    </div>
  </ProblemViewShell>;
}
