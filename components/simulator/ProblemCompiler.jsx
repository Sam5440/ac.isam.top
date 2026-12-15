'use client';

import { useMemo } from 'react';
import CompilerDock from '@/components/compiler/CompilerDock';

function compilerProblem(problem) {
  return {
    code: problem.id,
    selectionKey: problem.navKey,
    storageKey: `${problem.platform}:${problem.id}`,
    platform: problem.platform,
    judge: problem.judge,
    title: problem.titleZh || problem.title,
    letter: problem.index ?? null,
    examples: (problem.samples ?? []).map(({ input, output }) => ({ input: input ?? '', output: output ?? '' })),
    examplesUnavailable: problem.samples == null,
    timeLimit: problem.timeLimitMs ? `${problem.timeLimitMs / 1000} s` : null,
    memoryLimit: problem.memoryLimitMb ? `${problem.memoryLimitMb} MB` : null,
    url: problem.url,
  };
}

export default function ProblemCompiler({ contest, current }) {
  const problems = useMemo(() => contest.problemsList.map(compilerProblem), [contest.problemsList]);
  if (!problems.length) return null;
  return (
    <CompilerDock
      problems={problems}
      day={String(current.contestId)}
      currentCode={current.id}
      currentProblemKey={current.navKey}
    />
  );
}
