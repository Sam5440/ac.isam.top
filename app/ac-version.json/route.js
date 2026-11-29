import { BUILD_ID } from '@/lib/build-id.mjs';
import { APP_VERSION, CHANGELOG } from '@/lib/changelog';

export const dynamic = 'force-static';

/**
 * /ac-version.json —— 全站版本更新弹窗的数据源：返回当前构建号、语义版本号
 * 与完整更新日志，使已打开的旧页面能检测到线上新版本并展示「旧版 → 最新版」之间
 * 的全部变更内容。
 */
export async function GET() {
  return Response.json(
    { build: BUILD_ID, version: APP_VERSION, changelog: CHANGELOG },
    { headers: { 'Cache-Control': 'public, max-age=0, must-revalidate' } },
  );
}
