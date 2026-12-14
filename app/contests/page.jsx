import ContestsBrowser from '@/components/ContestsBrowser';
import { getContestPage } from '@/lib/contest-data.mjs';
import { normalizeContestQuery } from '@/lib/contest-query.mjs';

export const metadata = {
  title: '比赛',
};

export default function ContestsPage() {
  const query = normalizeContestQuery();
  const initialData = getContestPage(query);
  return (
    <div className="space-y-6 py-10">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">比赛</h1>
        <p className="text-muted-foreground mt-2 text-sm">
          按站点、比赛类型或关键词查找五个平台的公开赛事与私有化比赛，点击比赛查看题目。
        </p>
      </div>
      <ContestsBrowser initialData={initialData} initialQuery={query} />
    </div>
  );
}
