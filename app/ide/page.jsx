import fs from 'node:fs';
import path from 'node:path';

import IdeShell from '@/components/ide/IdeShell';
import { summarizeIdeCiRuns } from '@/lib/ide-ci-summary.mjs';

export const metadata = { title: 'IDE 编程台' };

const CI_LOG_FILE = path.join(process.cwd(), 'data', 'ci-log.json');
const GITHUB_ACTIONS_URL = 'https://github.com/Sam5440/ac.isam.top/actions';

/** 读取 ci-log.json（读不到 → null，由客户端页展示空态）。 */
function loadRuns() {
  try {
    const log = JSON.parse(fs.readFileSync(CI_LOG_FILE, 'utf8'));
    return Array.isArray(log?.runs) ? log.runs : [];
  } catch {
    return null;
  }
}

/**
 * /ide 在线编程工作台（v1.7 重构）：
 * - 参考 VS Code / TRAE 布局——除顶栏外全局铺满：左活动栏 + 测试面板，
 *   中多标签编辑器，右文件管理器 + AI 对话，底部终端。
 * 页面壳本身不渲染（铺满布局），主体在 IdeShell（client）。
 */
export default function Page() {
  const summary = summarizeIdeCiRuns(loadRuns());
  return <IdeShell ciSummary={summary} ciActionsUrl={GITHUB_ACTIONS_URL} />;
}
