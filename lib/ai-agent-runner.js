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

import { CASE_SAMPLE, buildCaseResult, planAgentCases } from '@/lib/ai-agent.mjs';
import { CppClient } from '@/lib/compiler/cpp-client';
import { PyClient } from '@/lib/compiler/py-client';
import { loadCpSettings } from '@/lib/compiler/cp-settings';

let cpp = null;
let py = null;

function getCpp() {
  return (cpp ??= new CppClient());
}

function getPy() {
  return (py ??= new PyClient());
}

/** 终止沙盒（停止生成时调用，防止死循环一直占着 worker）。 */
export function stopAgentSandbox() {
  try {
    cpp?.stop?.();
  } catch {}
  try {
    py?.stop?.();
  } catch {}
}

const PER_CASE_TIMEOUT = 10_000;
const COMPILE_TIMEOUT = 60_000;

function formatCompileError(exn) {
  if (exn?.error?.diagnostics) {
    return exn.error.diagnostics.map((d) => `${d.line}:${d.col} ${d.message}`).join('\n');
  }
  return String(exn?.message || exn);
}

/** 跑一段 Python：逐例独立进程语义（同一 worker，顺序执行）。 */
async function runPython({ source, cases, timeoutMs, cp, onStage }) {
  const results = [];
  for (let i = 0; i < cases.length; i += 1) {
    onStage?.(`Python 沙盒 ${i + 1}/${cases.length}…`);
    let out = '';
    let err = '';
    try {
      const res = await getPy().run({
        code: source,
        stdin: cases[i].input,
        versionId: cp?.pythonVersion,
        timeoutMs: timeoutMs || PER_CASE_TIMEOUT,
        onOutput: (kind, text) => {
          if (kind === 'out') out += text;
          else if (kind === 'err') err += text;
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
      const msg = String(exn?.message || exn);
      const timeout = /超时|强制终止/.test(msg);
      results.push(
        buildCaseResult(cases[i], i, { actual: out, stderr: err, note: msg, failed: timeout ? 'TE' : 'RE' }),
      );
    }
  }
  return { results };
}

/** 跑一段 C++：一次编译 + 多样例（每例独立 stdin，干净进程语义）。 */
async function runCpp({ source, cases, timeoutMs, cp, onStage, onLog }) {
  const perCase = timeoutMs || PER_CASE_TIMEOUT;
  const res = await getCpp().runCases({
    source,
    std: cp?.cppStd ?? 'c++20',
    optimization: cp?.cppOptimization,
    stdins: cases.map((c) => c.input),
    timeoutMs: COMPILE_TIMEOUT + cases.length * perCase,
    perCaseTimeoutMs: perCase,
    onStage,
    onLog,
  });
  const results = res.results.map((r, i) => {
    // 单例超预算由 bridge 的 overtime 标记（C++ 运行期无法抢占，只有总预算看门狗）
    const crashed = r.exitCode !== 0 || Boolean(r.trap);
    const note = crashed ? `exitCode=${r.exitCode}${r.trap ? ` · ${r.trap}` : ''}` : null;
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
export async function runAgentSandbox(req, { samples = [], onStage } = {}) {
  const language = req?.language === 'python' ? 'python' : 'cpp';
  const source = String(req?.source || '');
  const cases = planAgentCases(req, samples);
  const cp = loadCpSettings();
  const timeoutMs = Number.isFinite(req?.timeoutMs) && req.timeoutMs > 0 ? req.timeoutMs : null;
  const name = req?.name || '';
  const custom = req?.stdin != null || (Array.isArray(req?.inputs) && req.inputs.length > 0);

  onStage?.(
    `${language === 'python' ? 'Python' : 'C++'} 沙盒运行 ${cases.length} 个用例${
      custom ? '（自定义输入）' : cases[0]?.origin === CASE_SAMPLE ? '（题目样例）' : '（空输入）'
    }…`,
  );

  try {
    const run = language === 'python' ? runPython : runCpp;
    const { results } = await run({ source, cases, timeoutMs, cp, onStage });
    return { language, source, name, compileError: null, results };
  } catch (exn) {
    return { language, source, name, compileError: formatCompileError(exn), results: [] };
  }
}

/**
 * 跑一次 Agent 轮次里的**所有** run 请求（各自独立，一个失败不影响其它）。
 * @param {Array<object>} reqs extractRunRequests() 的结果
 * @returns {Promise<Array<object>>} 每段代码一份 runAgentSandbox 结果
 */
export async function runAgentSandboxBatch(reqs, { samples = [], onStage } = {}) {
  const list = Array.isArray(reqs) ? reqs : [];
  const runs = [];
  for (let i = 0; i < list.length; i += 1) {
    const req = list[i];
    const label = list.length > 1 ? `第 ${i + 1}/${list.length} 段` : '';
    const out = await runAgentSandbox(req, {
      samples,
      onStage: (stage) => onStage?.(label ? `${label} · ${stage}` : stage),
    });
    runs.push({ ...out, name: out.name || (list.length > 1 ? `运行 ${i + 1}` : '') });
  }
  return runs;
}
