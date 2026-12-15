'use client';

import { useRef, useState } from 'react';
import { Braces, ChevronDown, CircleAlert, CircleCheck, CircleX, Info, Shapes, X } from 'lucide-react';
import CopyBox from '@/components/CopyBox';
import JudgeBadge from '@/components/JudgeBadge';
import { Button } from '@/components/ui/button';
import { isAlternative } from '@/lib/compiler/sample-checker.mjs';
import { JUDGE_LABELS } from '@/lib/judge-types.mjs';

function CheckerNotes({ judge }) {
  const replay = ['interactive', 'communication', 'multithread'].includes(judge.type);
  return (
    <div className="space-y-1 text-xs leading-5 opacity-85">
      <p>黄色感叹号表示输出与样例不同，但检验通过。检测程序由 AI 生成，不一定正确。</p>
      {replay && <p>仅核验固定样例对话，不模拟实时交互或进程间通信。</p>}
      {judge.outputOnly && <p>本题没有输入和标准输出，默认用例留空，请以 AI 样例检验为参考。</p>}
    </div>
  );
}

export function JudgeMeta({ judge }) {
  const dialog = useRef(null);
  const [open, setOpen] = useState(false);
  return (
    <div data-meta-field="judge" className="col-span-full flex min-w-0 items-start gap-2.5">
      <Shapes className="text-muted-foreground mt-0.5 size-4 shrink-0" />
      <div className="min-w-0">
        <div className="text-muted-foreground text-xs">题型</div>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <JudgeBadge type={judge?.type} />
          {judge?.source && <>
            <Button variant="outline" size="sm" className="h-7 text-xs" aria-haspopup="dialog" onClick={() => {
              setOpen(true);
              dialog.current.showModal();
            }}><Braces />查看检验程序</Button>
            <dialog ref={dialog} aria-label="检验程序源码" onClose={() => setOpen(false)}
              className="fixed inset-0 m-auto max-h-[90dvh] w-[min(52rem,94vw)] max-w-none overflow-auto rounded-xl border bg-card p-4 text-card-foreground shadow-xl backdrop:bg-black/50 sm:p-6">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h3 className="font-semibold">{JUDGE_LABELS[judge.type]} · 检验程序源码</h3>
                <Button variant="ghost" size="icon" aria-label="关闭检验程序" onClick={() => dialog.current.close()}><X /></Button>
              </div>
              <CheckerNotes judge={judge} />
              {open && <div className="mt-3"><CopyBox label="检验程序" text={judge.source} plainCode /></div>}
            </dialog>
          </>}
        </div>
      </div>
    </div>
  );
}

export function CheckerInfo({ judge }) {
  const [open, setOpen] = useState(false);
  if (!judge || judge.type === 'traditional') return null;
  return (
    <div className="mt-3 min-w-0 rounded-md border border-current/15 px-2.5 py-2 text-xs leading-5">
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <strong>{JUDGE_LABELS[judge.type]}</strong>
        {judge.source ? (
          <button type="button" aria-expanded={open} onClick={() => setOpen(value => !value)} className="inline-flex items-center gap-1 hover:underline">
            <Braces className="size-3.5" />检验程序源码<ChevronDown className={`size-3.5 ${open ? 'rotate-180' : ''}`} />
          </button>
        ) : <span>暂无检验程序</span>}
      </div>
      <CheckerNotes judge={judge} />
      {open && judge.source && <div className="mt-2 text-foreground"><CopyBox label="检验程序" text={judge.source} plainCode /></div>}
    </div>
  );
}

export function AlternativeVerdict() {
  return <span className="inline-flex shrink-0 items-center gap-1 rounded bg-yellow-100 px-1.5 py-0.5 text-xs font-semibold text-yellow-900 dark:bg-yellow-400/20 dark:text-yellow-300">
    <CircleAlert className="size-3.5" />检验通过
  </span>;
}

export function CheckerResult({ result }) {
  const status = result?.checkerStatus;
  if (!status) return null;
  if (isAlternative(result)) return (
    <div role="status" className="flex flex-wrap items-center gap-1 border-t border-yellow-500/30 bg-yellow-400/10 px-2.5 py-1.5 text-xs text-yellow-900 dark:text-yellow-300">
      <span>AI 样例检验通过，输出与样例不同</span>
    </div>
  );
  const Icon = status === '通过' ? CircleCheck : status === '未通过' ? CircleX : Info;
  const tone = status === '通过' ? 'text-emerald-700 dark:text-emerald-400' : status === '未通过' ? 'text-destructive' : 'opacity-75';
  return (
    <div role="status" className="flex flex-wrap items-center gap-1.5 border-t border-current/10 px-2.5 py-1.5 text-xs">
      <span>AI 样例检验</span>
      <span className={`inline-flex items-center gap-1 font-medium ${tone}`}><Icon className="size-3.5" />{status}</span>
      {result.checkerReason && <p className="basis-full leading-5 [overflow-wrap:anywhere]">{result.checkerReason}</p>}
    </div>
  );
}
