/**
 * Agent 沙盒执行器（仅浏览器）：把 `lib/ai-agent.mjs` 解析出的 run 请求交给
 * 站内已有的 wasm 运行时（CppClient / PyClient）真实跑一遍。
 *
 * 支持任意输入输出：
 *  - 模型给了 `<stdin>`：按它跑；再给了 `<stdout>` 就逐行判 AC/WA，否则只回报输出；
 *  - 没给 `<stdin>`：沿用题目样例（有样例逐例对拍，没样例以空输入跑一次）；
 *  - 一次回复里的多个 run 各自独立跑（用于「暴力 + 正解」对拍）。
 *
 * 不联网、不落盘：源码与输出都只存在于当前内存；不写 IndexedDB、不写
 * localStorage、不发请求（运行时资源除外，走已缓存的 Cache API）。
 */

'use client';

import {
  AGENT_MAX_CASES, AGENT_MAX_RUNS, AGENT_MAX_TIMEOUT, AGENT_MIN_TIMEOUT,
  CASE_SAMPLE, buildCaseResult, planAgentCases,
} from './ai-agent.mjs';
import { CppClient } from './compiler/cpp-client.js';
import { PyClient } from './compiler/py-client.js';
import { loadCpSettings } from './compiler/cp-settings.js';
import { taskAbortError } from './task-scheduler.mjs';

const active = new Map();

export function stopAgentSandbox(scope = 'global') {
  active.get(scope)?.abort(taskAbortError('已停止运行'));
}

const OUTPUT_LIMIT = 128 * 1024;

function formatCompileError(exn) {
  if (exn?.error?.diagnostics?.length) {
    return exn.error.diagnostics.map((d) => `${d.line}:${d.col} ${d.message}`).join('\n');
  }
  return String(exn?.message || exn);
}

/** 跑一段 Python：逐例独立进程语义（同一 worker，顺序执行）。 */
async function runPython({ source, cases, timeoutMs, cp, onStage, client, signal }) {
  const results = [];
  for (let i = 0; i < cases.length; i += 1) {
    signal.throwIfAborted();
    onStage?.(`Python 沙盒 ${i + 1}/${cases.length}…`);
    let out = '';
    let err = '';
    try {
      const res = await client.run({
        code: source,
        stdin: cases[i].input,
        versionId: cp?.pythonVersion,
        timeoutMs,
        signal,
        onOutput: (kind, text) => {
          if (kind === 'out') out += text;
          else if (kind === 'err') err += text;
          if (out.length + err.length > OUTPUT_LIMIT) client.stop(new Error('输出超过 128 K 字符，已终止运行'));
        },
      });
      const note = res.success ? null : String(res.error || '').slice(0, 600);
      results.push(
        buildCaseResult(cases[i], i, {
          actual: out,
          elapsedMs: res.elapsedMs,
          stderr: err,
          note,
          failed: res.success ? null : 'RE',
        }),
      );
    } catch (exn) {
      signal.throwIfAborted();
      const msg = String(exn?.message || exn);
      const timeout = exn?.error?.kind === 'timeout';
      results.push(
        buildCaseResult(cases[i], i, { actual: out, stderr: err, note: msg, failed: timeout ? 'TE' : 'RE' }),
      );
    }
  }
  return { results };
}

/** 跑一段 C++：一次编译 + 多样例（每例独立 stdin，干净进程语义）。 */
async function runCpp({ source, cases, timeoutMs, cp, onStage, client, signal }) {
  const completed = [];
  let watchdog;
  let runStarted = false;
  let rows;
  try {
    const res = await client.runCases({
      source,
      std: cp?.cppStd ?? 'c++20',
      optimization: cp?.cppOptimization,
      stdins: cases.map((item) => item.input),
      timeoutMs: cases.length * timeoutMs,
      perCaseTimeoutMs: timeoutMs,
      signal,
      onStage(stage) {
        if (stage.startsWith('运行')) {
          runStarted = true;
          clearTimeout(watchdog);
          watchdog = setTimeout(() => client.stop(taskAbortError(`运行超时（${timeoutMs / 1000}s）`, 'timeout')), timeoutMs);
        }
        onStage?.(stage);
      },
      onCase({ result }) {
        clearTimeout(watchdog);
        completed.push(result);
      },
    });
    rows = res.results;
  } catch (error) {
    if (!runStarted || error?.error?.kind !== 'timeout') throw error;
    const skipped = cases.length - completed.length - 1;
    rows = [...completed, { overtime: true, exitCode: 0, note: error.message + (skipped > 0 ? `，后续 ${skipped} 组未运行` : '') }];
  } finally {
    clearTimeout(watchdog);
  }
  const results = rows.map((r, i) => {
    const crashed = r.exitCode !== 0 || Boolean(r.trap);
    const note = crashed ? `exitCode=${r.exitCode}${r.trap ? ` · ${r.trap}` : ''}` : r.note;
    return buildCaseResult(cases[i], i, {
      actual: r.stdout ?? '',
      elapsedMs: r.elapsedMs,
      stderr: r.stderr,
      note,
      failed: r.overtime ? 'TE' : crashed ? 'RE' : null,
    });
  });
  return { results };
}

/**
 * 跑一次 Agent 请求。
 * @param {{language:string, source:string, stdin?:string|null, expected?:string|null,
 *   name?:string, timeoutMs?:number|null}} req
 * @param {{samples?: {input:string, output:string}[], onStage?: (s:string)=>void}} opts
 * @returns {Promise<{language:string, source:string, name:string,
 *   compileError:string|null, results:Array, note?:string}>}
 */
export async function runAgentSandbox(req, options) {
  const [run] = await runAgentSandboxBatch([req], options);
  return run;
}

async function execute(req, { samples, onStage, clients, signal }) {
  const language = req?.language === 'python' ? 'python' : 'cpp';
  const source = String(req?.source || '');
  const cases = planAgentCases(req, samples).slice(0, AGENT_MAX_CASES);
  const cp = loadCpSettings();
  const budget = Number.isFinite(req?.timeoutMs) && req.timeoutMs > 0 ? req.timeoutMs : cp.timeoutSec * 1000;
  const timeoutMs = Math.min(AGENT_MAX_TIMEOUT, Math.max(AGENT_MIN_TIMEOUT, budget));
  const name = req?.name || '';
  const custom = req?.stdin != null || (Array.isArray(req?.inputs) && req.inputs.length > 0);

  onStage?.(
    `${language === 'python' ? 'Python' : 'C++'} 沙盒运行 ${cases.length} 个用例${
      custom ? '（自定义输入）' : cases[0]?.origin === CASE_SAMPLE ? '（题目样例）' : '（空输入）'
    }…`,
  );

  try {
    const run = language === 'python' ? runPython : runCpp;
    const client = clients[language] ??= language === 'python' ? new PyClient() : new CppClient();
    const { results } = await run({ source, cases, timeoutMs, cp, onStage, client, signal });
    return { language, source, name, compileError: null, results };
  } catch (exn) {
    signal.throwIfAborted();
    return { language, source, name, compileError: formatCompileError(exn), results: [] };
  }
}

/**
 * 跑一次 Agent 轮次里的**所有** run 请求（各自独立，一个失败不影响其它）。
 * @param {Array<object>} reqs extractRunRequests() 的结果
 * @returns {Promise<Array<object>>} 每段代码一份 runAgentSandbox 结果
 */
export async function runAgentSandboxBatch(reqs, { samples = [], onStage, scope = 'global' } = {}) {
  const list = Array.isArray(reqs) ? reqs.slice(0, AGENT_MAX_RUNS) : [];
  stopAgentSandbox(scope);
  const controller = new AbortController();
  active.set(scope, controller);
  const { signal } = controller;
  const clients = {};
  const runs = [];
  try {
    for (const [index, req] of list.entries()) {
      const label = list.length > 1 ? `第 ${index + 1}/${list.length} 段` : '';
      const out = await execute(req, {
        samples, clients, signal,
        onStage: (stage) => onStage?.(label ? `${label} · ${stage}` : stage),
      });
      signal.throwIfAborted();
      runs.push({ ...out, name: out.name || (list.length > 1 ? `运行 ${index + 1}` : '') });
    }
    return runs;
  } finally {
    if (active.get(scope) === controller) active.delete(scope);
    for (const client of Object.values(clients)) client.dispose();
  }
}
