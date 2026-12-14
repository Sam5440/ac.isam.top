import CalendarView from '@/components/calendar/CalendarView';
import snapshot from '@/data/clist.json';
import { calendarContestLinks } from '@/lib/calendar-links.mjs';
import { contestLookup } from '@/lib/contest-data.mjs';

export const metadata = { title: '比赛日历' };

/** /calendar 比赛日历：客户端筛选随构建发布的 CI 快照。 */
export default function CalendarPage() {
  const links = calendarContestLinks(snapshot.contests, contestLookup);
  return (
    <div className="space-y-6 py-10">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">比赛日历</h1>
        <p className="text-muted-foreground mt-2 text-sm">
          赛程来自 Clist，每小时更新，按本地时间显示。点击已收录的比赛查看本站详情，带箭头的比赛会在新标签页打开官网。
        </p>
      </div>
      <CalendarView links={links} />
    </div>
  );
}
