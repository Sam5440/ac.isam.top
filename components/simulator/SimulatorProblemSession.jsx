'use client';

import { useParams } from 'next/navigation';
import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { normalizeShareMode, orderSimProblems, simContestLinks, simProblemLabel } from '@/lib/sim-contest.mjs';
import ProblemCompiler from './ProblemCompiler';
import { useSimContest } from './useSimContest';

const Session = createContext(null);

export function useSimulatorProblem() {
  return useContext(Session);
}

function useStatement(entry) {
  const url = entry && `/api/problems/${entry.platform}/${encodeURIComponent(entry.id)}`;
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    const { signal } = controller;
    fetch(url, { signal })
      .then((response) => {
        if (!response.ok) throw new Error(response.status === 404 ? '本站尚未收录这道题。' : '题面暂时无法加载。');
        return response.json();
      })
      .then((problem) => { if (!signal.aborted) setResult({ url, problem }); })
      .catch((error) => { if (!signal.aborted) setResult({ url, problemError: error.message }); });
    return () => controller.abort();
  }, [url]);
  return result?.url === url ? result : null;
}

export default function SimulatorProblemSession({ contestId, children }) {
  const { number } = useParams();
  const state = useSimContest(contestId);
  const { contest } = state;
  const index = /^\d+$/.test(number) ? Number(number) - 1 : -1;
  const entry = contest?.problems[index];
  const result = useStatement(entry);
  const problem = result?.problem;
  const links = useMemo(() => contest && simContestLinks(contest, true, normalizeShareMode(contest.shareMode)), [contest]);
  const ordered = useMemo(() => orderSimProblems(contest?.problems, contest?.sort), [contest?.problems, contest?.sort]);
  const position = ordered.findIndex(({ sourceIndex }) => sourceIndex === index);
  const problemsList = useMemo(() => ordered.map(({ problem: item, sourceIndex }, displayIndex) => ({
    ...item,
    navKey: sourceIndex,
    index: simProblemLabel(displayIndex),
    title: item.alias || item.titleZh || item.title || item.id,
    titleZh: null,
    statementZhMd: Boolean(item.translated),
    href: links.problemHref(sourceIndex),
    ...(item.platform === entry?.platform && item.id === entry?.id ? {
      samples: problem?.samples ?? [],
      judge: problem?.judge,
      timeLimitMs: problem?.timeLimitMs,
      memoryLimitMb: problem?.memoryLimitMb,
      url: problem?.url,
    } : {}),
  })), [ordered, links, entry, problem]);
  const current = entry && { ...problemsList[position], contestId };
  const contestContext = { id: contestId, platform: 'sim', title: contest?.name, problemsList };
  return (
    <Session.Provider value={{ ...state, entry, position, current, contestContext, contestHref: links?.contestHref, problem, problemError: result?.problemError }}>
      {current && <ProblemCompiler contest={contestContext} current={current} />}
      {children}
    </Session.Provider>
  );
}
