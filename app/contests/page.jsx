import ContestsBrowser from '@/components/ContestsBrowser';
import { getAllContests } from '@/lib/data';
import { privateContestSummaries } from '@/lib/private-data.mjs';
import { normalizeContestQuery, queryContests } from '@/lib/contest-query.mjs';

export const metadata = {
  title: '比赛',
};

export default function ContestsPage() {
  const query = normalizeContestQuery();
  const initialData = queryContests([...getAllContests(), ...privateContestSummaries()], query);
  return (
    <div className="space-y-6 py-10">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">比赛</h1>
        <p className="text-muted-foreground mt-2 text-sm">
          AtCoder（ABC / ARC / AGC）、Codeforces（Div. 1–4）与私有化加密赛事的列表，支持按类型筛选，点击查看每场比赛的题目。
        </p>
      </div>
      <ContestsBrowser initialData={initialData} initialQuery={query} />
    </div>
  );
}
