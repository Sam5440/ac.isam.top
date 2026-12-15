'use client';

import { useEffect, useRef, useState } from 'react';
import { CodeXml, Play, Plus, Square, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  AGENT_MAX_CASES, AGENT_MAX_EXPECT, AGENT_MAX_SOURCE, AGENT_MAX_STDIN, normalizeAgentLanguage,
} from '@/lib/ai-agent.mjs';
import { runAgentSandbox, stopAgentSandbox } from '@/lib/ai-agent-runner';
import { truncate } from '@/lib/compiler/diff';

const blankCase = () => ({ stdin: '', expected: '' });
const inputStyle = 'block w-full min-w-0 resize-y rounded-lg border border-input bg-background px-2.5 py-2 font-mono text-[13px] leading-5 outline-none focus-visible:ring-1 focus-visible:ring-ring';
const verdicts = { AC: '通过', WA: '输出不符', OUT: '已运行', RE: '运行错误', TE: '超时' };

function Output({ label, value }) {
  if (value == null) return null;
  return (
    <div className="min-w-0 space-y-1">
      <p className="text-muted-foreground">{label}</p>
      <pre className="max-h-36 overflow-auto rounded-md bg-muted/60 p-2 font-mono whitespace-pre-wrap [overflow-wrap:anywhere]">{truncate(value, 8000) || '（空）'}</pre>
    </div>
  );
}

function Results({ result }) {
  if (result.compileError) {
    return <div role="alert" className="space-y-2 text-destructive"><b>编译或加载失败</b><Output label="错误信息" value={result.compileError} /></div>;
  }
  return result.results.map((item) => {
    const failed = item.verdict !== 'AC' && item.verdict !== 'OUT';
    return (
      <details key={item.index} data-verdict={item.verdict} open={failed || item.index === 0} className="min-w-0 rounded-lg border">
        <summary className="cursor-pointer px-2.5 py-2.5">
          <span className="font-medium">{item.label}</span>
          <span className={failed ? 'ml-2 text-destructive' : 'ml-2 text-primary'}>{item.verdict} · {verdicts[item.verdict]}</span>
          {item.elapsedMs != null && <span className="ml-2 text-muted-foreground">{item.elapsedMs} ms</span>}
        </summary>
        <div className="space-y-2 p-2.5 pt-0">
          {item.note && <p className="text-destructive whitespace-pre-wrap [overflow-wrap:anywhere]">{item.note}</p>}
          {item.diff && <p className="text-destructive">第 {item.diff.line} 行与期望输出不同</p>}
          <Output label="实际输出" value={item.actual} />
          <Output label="期望输出" value={item.expected} />
          <Output label="标准错误" value={item.stderr} />
        </div>
      </details>
    );
  });
}

export default function CodeRunner({ code, language, problem, onClose }) {
  const samples = (problem?.samples || []).filter((sample) => typeof sample?.input === 'string');
  const [source, setSource] = useState(code || '');
  const [lang, setLang] = useState(() => normalizeAgentLanguage(language));
  const [custom, setCustom] = useState(!samples.length);
  const [cases, setCases] = useState(() => [blankCase()]);
  const [stage, setStage] = useState('');
  const [result, setResult] = useState(null);
  const [stopped, setStopped] = useState(false);
  const running = !!stage;
  const active = useRef(null);
  const output = useRef(null);
  const count = custom ? cases.length : Math.min(samples.length, AGENT_MAX_CASES);

  function cancel() {
    if (!active.current) return;
    stopAgentSandbox(active.current);
    active.current = null;
  }

  useEffect(() => cancel, []);
  useEffect(() => {
    if (result) output.current?.scrollIntoView({ block: 'nearest' });
  }, [result]);

  function reset() {
    setResult(null);
    setStopped(false);
  }

  function editCases(next) {
    setCases(next);
    reset();
  }

  async function run() {
    if (active.current || !source.trim() || source.length > AGENT_MAX_SOURCE) return;
    const scope = Symbol('chat-runner');
    active.current = scope;
    reset();
    setStage('准备运行…');
    try {
      const inputs = custom ? cases.map(({ stdin, expected }) => ({ stdin, expected: expected || null })) : [];
      const report = await runAgentSandbox({ language: lang, source, inputs }, {
        scope,
        samples,
        onStage: (status) => { if (active.current === scope) setStage(status); },
      });
      if (active.current === scope) setResult(report);
    } catch (error) {
      if (active.current === scope) setResult({ compileError: String(error.message || error) });
    } finally {
      if (active.current === scope) {
        active.current = null;
        setStage('');
      }
    }
  }

  return (
    <section data-chat-runner="" aria-label="代码试跑" className="@container flex max-h-[80dvh] min-h-0 w-full min-w-0 flex-col overflow-hidden bg-popover text-xs text-popover-foreground">
      <header className="flex shrink-0 items-center gap-2 border-b px-3 py-2">
        <CodeXml className="size-4" />
        <h3 className="mr-auto text-sm font-semibold">代码试跑</h3>
        <select aria-label="编程语言" className="h-8 rounded-md border bg-background px-1.5" value={lang} disabled={running} onChange={(event) => { setLang(event.target.value); reset(); }}>
          <option value="cpp">C++</option>
          <option value="python">Python</option>
        </select>
        <Button type="button" size="icon" variant="ghost" aria-label="关闭代码试跑" onClick={() => { cancel(); onClose(); }}><X /></Button>
      </header>
      <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain p-3">
        <label className="block space-y-1.5">
          <span>源码 <span className="text-muted-foreground">· 修改仅在此处生效</span></span>
          <textarea aria-label="源码" disabled={running} spellCheck={false} value={source} rows={7} wrap="off" className={inputStyle}
            onChange={(event) => { setSource(event.target.value); reset(); }} />
        </label>
        {source.length > AGENT_MAX_SOURCE && <p role="alert" className="text-destructive">请将源码缩短到 {AGENT_MAX_SOURCE} 字符以内。</p>}
        <div className="flex flex-wrap items-center gap-1">
          <Button type="button" variant={!custom ? 'secondary' : 'ghost'} size="sm" disabled={running || !samples.length} aria-pressed={!custom} onClick={() => { setCustom(false); reset(); }}>题目样例 ({samples.length})</Button>
          <Button type="button" variant={custom ? 'secondary' : 'ghost'} size="sm" disabled={running} aria-pressed={custom} onClick={() => { setCustom(true); reset(); }}>自定义输入</Button>
        </div>
        {custom ? (
          <>
            {cases.map((item, index) => (
              <fieldset className="min-w-0 space-y-2" disabled={running} key={index}>
                <div className="flex items-center justify-between">
                  <span className="font-medium">用例 {index + 1}</span>
                  {cases.length > 1 && <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={`删除用例 ${index + 1}`} onClick={() => editCases(cases.filter((_, pos) => pos !== index))}><Trash2 /></Button>}
                </div>
                <div className="grid min-w-0 gap-2 @sm:grid-cols-2">
                  {['stdin', 'expected'].map((field) => {
                    const isInput = field === 'stdin';
                    const label = isInput ? '输入' : '期望输出';
                    return (
                      <label key={field} className="min-w-0 space-y-1 text-muted-foreground">
                        <span>{label}</span>
                        <textarea className={`${inputStyle} text-foreground`} aria-label={`${label} ${index + 1}`} rows={3} value={item[field]}
                          placeholder={isInput ? '可留空' : '留空不校验'} spellCheck={false} maxLength={isInput ? AGENT_MAX_STDIN : AGENT_MAX_EXPECT}
                          onChange={(event) => editCases(cases.map((current, pos) => pos === index ? { ...current, [field]: event.target.value } : current))} />
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            ))}
            <Button type="button" size="sm" variant="outline" disabled={running || cases.length >= AGENT_MAX_CASES} onClick={() => editCases([...cases, blankCase()])}><Plus />添加用例</Button>
          </>
        ) : (
          <div className="space-y-1.5">
            {samples.length > count && <p className="text-muted-foreground">仅运行前 {count} 组样例。</p>}
            {samples.slice(0, count).map((sample, index) => (
              <details key={index} className="rounded-lg border p-2.5">
                <summary className="cursor-pointer">样例 {index + 1}</summary>
                <div className="mt-2 grid gap-2 @sm:grid-cols-2">
                  <Output label="输入" value={sample.input} />
                  <Output label="期望输出" value={sample.output} />
                </div>
              </details>
            ))}
          </div>
        )}
        {result && <div ref={output} className="space-y-2"><h4 className="font-semibold">运行结果 · 文本比对</h4><Results result={result} /></div>}
      </div>
      <footer className="flex shrink-0 items-center gap-2 border-t p-3">
        <span role="status" className="min-w-0 flex-1 text-muted-foreground [overflow-wrap:anywhere]">{stage || (stopped ? '已停止运行' : `本地沙盒 · ${count} 组用例`)}</span>
        {running ? (
          <Button type="button" variant="outline" onClick={() => { cancel(); setStage(''); setStopped(true); }}><Square />停止运行</Button>
        ) : (
          <Button type="button" disabled={!source.trim() || source.length > AGENT_MAX_SOURCE} onClick={run}><Play />运行代码</Button>
        )}
      </footer>
    </section>
  );
}
