import HistoryList from '@/components/history/HistoryList';

export const metadata = { title: '浏览历史' };

/** /history 浏览历史：薄壳服务端组件，主体为客户端 HistoryList（IndexedDB 只在浏览器可读）。 */
export default function HistoryPage() {
  return (
    <div className="space-y-6 py-10">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">浏览历史</h1>
        <p className="text-muted-foreground mt-2 text-sm">
          累计停留满 1 分钟的题目会显示在这里。清空历史会同时删除未满 1 分钟的记录。
        </p>
      </div>
      <HistoryList />
    </div>
  );
}
