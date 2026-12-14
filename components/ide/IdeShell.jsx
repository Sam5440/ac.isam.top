"use client";

/**
 * /ide 外壳：把服务端读到的 CI 记录注入 VS Code 式工作台（IdePage 为唯一状态
 * 中枢，负责布局 / 面板 / 状态栏；本组件只组装 CI 日志面板）。
 */

import IdePage from "@/components/ide/IdePage";
import CiLogPanel from "@/components/ide/CiLogPanel";

export default function IdeShell({ ciSummary, ciActionsUrl }) {
  return (
    <IdePage
      ciCount={ciSummary.count}
      ciActionsUrl={ciActionsUrl}
      ciSlot={<CiLogPanel latest={ciSummary.latest} history={ciSummary.history} actionsUrl={ciActionsUrl} />}
    />
  );
}
