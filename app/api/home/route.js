import { getHomeData } from '@/lib/home-data';

// 首页由静态首屏或缓存快速显示后，通过此接口读取本次部署的最新快照。
export const dynamic = 'force-dynamic';

export async function GET() {
  const data = await getHomeData();
  if (!data) return Response.json({ error: '题库数据尚未初始化' }, { status: 503 });
  return Response.json(data, {
    headers: { 'Cache-Control': 'no-store, max-age=0' },
  });
}
