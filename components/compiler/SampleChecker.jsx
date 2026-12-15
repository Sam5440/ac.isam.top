'use client';

import { useState } from 'react';
import { Braces, ChevronDown, CircleCheck, CircleX, Info } from 'lucide-react';
import CopyBox from '@/components/CopyBox';
import { JUDGE_LABELS } from '@/lib/judge-types.mjs';

export function CheckerInfo({ judge }) {
  const [open, setOpen] = useState(false);
  if (!judge || judge.type === 'traditional') return null;
  const replay = ['interactive', 'communication', 'multithread'].includes(judge.type);
  return (
    <div className="mb-2 min-w-0 rounded-md border border-current/15 px-2.5 py-2 text-xs leading-5">
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <strong>{JUDGE_LABELS[judge.type]}</strong>
        {judge.source ? (
          <button type="button" aria-expanded={open} onClick={() => setOpen(value => !value)} className="inline-flex items-center gap-1 hover:underline">
            <Braces className="size-3.5" />检验程序源码<ChevronDown className={`size-3.5 ${open ? 'rotate-180' : ''}`} />
          </button>
        ) : <span>暂无检验程序</span>}
      </div>
      <p className="opacity-80">AC / WA 表示文本对比结果。检测程序由 AI 生成，不一定正确。</p>
      {replay && <p>仅核验固定样例对话，不模拟实时交互或进程间通信。</p>}
      {judge.outputOnly && <p>本题没有输入和标准输出，默认用例留空，请查看下方的 AI 样例检验结果。</p>}
      {open && judge.source && <div className="mt-2 text-foreground"><CopyBox label="检验程序" text={judge.source} plainCode /></div>}
    </div>
  );
}

export function CheckerResult({ result }) {
  const status = result?.checkerStatus;
  if (!status) return null;
  const Icon = status === '通过' ? CircleCheck : status === '未通过' ? CircleX : Info;
  const tone = status === '通过' ? 'text-emerald-700 dark:text-emerald-400' : status === '未通过' ? 'text-destructive' : 'opacity-75';
  return (
    <div role="status" className="flex flex-wrap items-center gap-1.5 border-t border-current/10 px-2.5 py-1.5 text-xs">
      <span>AI 样例检验</span>
      <span className={`inline-flex items-center gap-1 font-medium ${tone}`}><Icon className="size-3.5" />{status}</span>
    </div>
  );
}
