/**
 * AI Agent 模式的纯逻辑（node --test 可测，不碰浏览器 API）。
 *
 * 为什么不用 provider 的 tool calling：站内要兼容 OpenAI 兼容网关、Anthropic
 * 以及各种自建代理，函数调用字段的支持面参差不齐。这里改用**文本协议**：
 * 模型想验证代码时输出
 *
 *   <run language="cpp" name="fast">
 *   ...源码...
 *   </run>
 *   <stdin>
 *   ...标准输入（可选，任意内容）...
 *   </stdin>
 *   <stdout>
 *   ...期望输出（可选；给了就判 AC/WA，不给只回报实际输出）...
 *   </stdout>
 *
 * 一次回复里可以给**多个** `<run>` 块（各自带自己的 `<stdin>` / `<stdout>`），
 * 于是模型可以「暴力 + 正解各跑一遍同一组输入」做对拍，也可以直接拿任意数据
 * 试跑。没写 `<stdin>` 时沿用题目样例（有样例跑样例，没样例跑一次空输入）。
 *
 * 前端解析出来，在浏览器沙盒（CppClient / PyClient，wasm）里跑，再把结果
 * 作为下一轮的用户消息回灌。协议简单、任何模型都能遵守，也便于单测。
 */

import { judgeCase } from "./compiler/diff.js";

export const AGENT_MAX_ROUNDS = 4;
/** 单次回复里最多执行多少段代码（防止模型一次塞几十个 run 拖垮沙盒）。 */
export const AGENT_MAX_RUNS = 6;
/** 单段代码最多配多少组输入（防止一次喂几百组数据把沙盒跑爆）。 */
export const AGENT_MAX_CASES = 12;
export const AGENT_MAX_SOURCE = 60_000;
export const AGENT_MAX_STDIN = 20_000;
export const AGENT_MAX_EXPECT = 20_000;
/** `<run timeout="秒">` 允许的范围（单例运行预算）。 */
export const AGENT_MIN_TIMEOUT = 1_000;
export const AGENT_MAX_TIMEOUT = 30_000;

const RUN_OPEN = /<run((?:\s+[\w-]+\s*=\s*"[^"]*")*)\s*>/gi;
const RUN_CLOSE = "</run>";
const ATTR_RE = /([\w-]+)\s*=\s*"([^"]*)"/g;
/** 输入 / 期望输出块：canonical 是 stdin/stdout，同时容忍常见别名。 */
const INPUT_TAGS = ["stdin", "input"];
const EXPECT_TAGS = ["stdout", "output", "expect"];

/** 规范化语言标识：只接受 cpp / python（其余按 cpp 处理）。 */
export function normalizeAgentLanguage(value) {
  const s = String(value ?? "").trim().toLowerCase();
  if (s === "python" || s === "py" || s === "python3") return "python";
  return "cpp";
}

function parseAttrs(raw) {
  const out = {};
  let m;
  ATTR_RE.lastIndex = 0;
  while ((m = ATTR_RE.exec(raw || ""))) out[m[1].toLowerCase()] = m[2];
  return out;
}

/**
 * 从一段文本里读**所有** `<tag>…</tag>` 块（按出现顺序）。
 * @returns {string[]}
 */
function readBlocks(text, tags, cap) {
  const out = [];
  const re = new RegExp(`<(${tags.join("|")})\\s*>`, "gi");
  let m;
  while ((m = re.exec(text))) {
    const tag = m[1].toLowerCase();
    const start = m.index + m[0].length;
    const end = text.toLowerCase().indexOf(`</${tag}>`, start);
    if (end < 0) break;
    out.push(
      text
        .slice(start, end)
        .replace(/^\n/, "")
        .replace(/\n$/, "")
        .slice(0, cap),
    );
    re.lastIndex = end + tag.length + 3; // 跳过 </tag>，继续找下一块
  }
  return out;
}

function clampTimeout(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(AGENT_MAX_TIMEOUT, Math.max(AGENT_MIN_TIMEOUT, Math.round(n * 1000)));
}

/**
 * 解析回复里**所有** `<run>` 块（按出现顺序），每个块关联它之后、下一个
 * `<run>` 之前的 `<stdin>` / `<stdout>`。
 *
 * 一段代码可以配**多组**输入：按出现顺序第 k 个 `<stdin>` 与第 k 个
 * `<stdout>` 配对（`<stdout>` 可以少给）。于是「同一份代码批量试多组数据」
 * 只需要一个 `<run>` 块，而「暴力 + 正解对拍」用多个 `<run>` 块。
 *
 * @returns {Array<{
 *   language:'cpp'|'python', name:string, source:string,
 *   stdin:string|null, expected:string|null, timeoutMs:number|null,
 *   inputs: Array<{stdin:string, expected:string|null}>,
 * }>}
 */
export function extractRunRequests(text) {
  const s = String(text ?? "");
  const re = new RegExp(RUN_OPEN.source, "gi");
  const opens = [...s.matchAll(re)];
  const out = [];
  for (let i = 0; i < opens.length; i += 1) {
    if (out.length >= AGENT_MAX_RUNS) break;
    const open = opens[i];
    const start = open.index + open[0].length;
    const end = s.indexOf(RUN_CLOSE, start);
    if (end < 0) continue; // 未闭合：跳过这一段，继续找后面的块
    const source = s.slice(start, end).trim();
    if (!source || source.length > AGENT_MAX_SOURCE) continue;

    const attrs = parseAttrs(open[1] || "");
    // 只在本 run 与下一个 run 之间找输入/期望块，避免串到别段代码上
    const segEnd = i + 1 < opens.length ? opens[i + 1].index : s.length;
    const tail = s.slice(end + RUN_CLOSE.length, segEnd);

    const stdins = readBlocks(tail, INPUT_TAGS, AGENT_MAX_STDIN).slice(0, AGENT_MAX_CASES);
    const expects = readBlocks(tail, EXPECT_TAGS, AGENT_MAX_EXPECT).slice(0, AGENT_MAX_CASES);
    const inputs = stdins.map((stdin, k) => ({
      stdin,
      expected: k < expects.length ? expects[k] : null,
    }));

    out.push({
      language: normalizeAgentLanguage(attrs.language),
      name: String(attrs.name || "").trim().slice(0, 40),
      source,
      // 兼容旧字段：第一个输入块 / 第一个期望块
      stdin: stdins.length ? stdins[0] : null,
      expected: expects.length ? expects[0] : null,
      timeoutMs: clampTimeout(attrs.timeout),
      inputs,
    });
  }
  return out;
}

/**
 * 兼容旧调用：只取**最后一个** run 块。
 * @returns {{language:'cpp'|'python', source:string, stdin:string|null,
 *   expected:string|null, name:string, timeoutMs:number|null}|null}
 */
export function extractRunRequest(text) {
  const all = extractRunRequests(text);
  return all.length ? all[all.length - 1] : null;
}

/** 用例来源：自定义输入 / 题目样例 / 空输入兜底。 */
export const CASE_CUSTOM = "custom";
export const CASE_SAMPLE = "sample";

/**
 * 把 run 请求归一化成要跑的用例列表（**纯函数，决定「能不能测任意数据」**）。
 *
 * 优先级：自定义 `<stdin>` > 题目样例 > 空输入。旧实现写成
 * `if (!cases.length) 用 req.stdin`，一旦题目自带样例，模型给的任意输入就被
 * 静默丢弃 —— 表现就是「Agent 只能测样例数据」，别调回去。
 *
 * @param {{stdin?: string|null, expected?: string|null}} req
 * @param {Array<{input?: string, output?: string}>} samples
 * @returns {Array<{input:string, expected:string|null, origin:'custom'|'sample', label:string}>}
 */
export function planAgentCases(req, samples) {
  const inputs = Array.isArray(req?.inputs) ? req.inputs.filter((x) => x && typeof x.stdin === "string") : [];
  if (inputs.length) {
    return inputs.map((x, i) => ({
      input: x.stdin,
      expected: typeof x.expected === "string" ? x.expected : null,
      origin: CASE_CUSTOM,
      label: inputs.length > 1 ? `第 ${i + 1} 组输入` : "自定义输入",
    }));
  }
  const stdin = typeof req?.stdin === "string" ? req.stdin : null;
  if (stdin != null) {
    return [
      {
        input: stdin,
        expected: typeof req?.expected === "string" ? req.expected : null,
        origin: CASE_CUSTOM,
        label: "自定义输入",
      },
    ];
  }
  const list = (Array.isArray(samples) ? samples : [])
    .filter((s) => s && typeof s.input === "string")
    .map((s, i) => ({
      input: s.input,
      expected: typeof s.output === "string" ? s.output : null,
      origin: CASE_SAMPLE,
      label: `样例 ${i + 1}`,
    }));
  return list.length
    ? list
    : [{ input: "", expected: null, origin: CASE_CUSTOM, label: "空输入" }];
}

/**
 * 一次运行结果 → 报告条目（纯函数）。
 *
 * - 有期望输出 → AC / WA（`judgeCase` 归一化后逐行比对）；
 * - 没有期望输出 → `OUT`（只回报实际输出，绝不判 WA）；
 * - 进程级失败（`failed` = RE / TE）优先，仍保留输入/输出便于排查。
 *
 * @param {{input:string, expected:string|null, origin:string, label:string}} c
 * @param {number} i
 * @param {{actual?:string, elapsedMs?:number, stderr?:string, note?:string|null,
 *   failed?:'RE'|'TE'|null}} run
 * @param {(expected:string, actual:string) => object} judge 默认 judgeCase（注入便于单测）
 */
export function buildCaseResult(c, i, { actual, elapsedMs, stderr, note, failed } = {}, judge) {
  const out = String(actual ?? "");
  const judged = c?.expected != null;
  const base = { index: i, label: c?.label, origin: c?.origin, input: c?.input, actual: out, judged };
  if (elapsedMs != null) base.elapsedMs = elapsedMs;
  if (stderr) base.stderr = String(stderr);
  if (note) base.note = String(note).slice(0, 600);
  if (failed) return { ...base, expected: c?.expected ?? null, verdict: failed };
  if (!judged) return { ...base, verdict: "OUT" };
  return { ...base, ...(judge || judgeCase)(c.expected, out) };
}

/** 去掉 run/stdin/stdout 块后的可读文本（用于「已提交沙盒」的折叠展示）。 */
export function stripRunBlocks(text) {
  let s = String(text ?? "");
  s = s.replace(/<run(?:\s+[\w-]+\s*=\s*"[^"]*")*\s*>[\s\S]*?<\/run>/gi, "");
  s = s.replace(/<(?:stdin|input)\s*>[\s\S]*?<\/(?:stdin|input)>/gi, "");
  s = s.replace(/<(?:stdout|output|expect)\s*>[\s\S]*?<\/(?:stdout|output|expect)>/gi, "");
  return s.replace(/\n{3,}/g, "\n\n").trim();
}

function cutText(v, maxOutput) {
  const s = String(v ?? "");
  return s.length <= maxOutput ? s : `${s.slice(0, maxOutput)}\n…（截断，共 ${s.length} 字符）`;
}

/**
 * 单段代码的运行结果 → 可读文本（不含外层「沙盒运行结果」前缀）。
 *
 * verdict：AC 通过 / WA 答案错误 / RE 运行时错误 / TE 超时 /
 * OUT 已运行（没有给期望输出，只回报实际输出）。
 */
export function formatRunReport({ language, source, compileError, results, note, name } = {}, { maxOutput = 1200 } = {}) {
  const langLabel = language === "python" ? "Python" : "C++";
  const title = name ? `${langLabel} · ${name}` : langLabel;
  if (compileError) {
    return `${title} 编译失败：\n\n\`\`\`\n${cutText(compileError, maxOutput)}\n\`\`\``;
  }
  if (!results?.length) {
    return `${title} 没有可运行的用例${note ? `（${note}）` : ""}。`;
  }
  const isJudged = (r) =>
    r.judged ?? (r.verdict === "AC" || r.verdict === "WA" || r.expected != null);
  const judged = results.filter(isJudged);
  const ac = judged.filter((r) => r.verdict === "AC").length;
  const failed = results.filter((r) => !isJudged(r) && (r.verdict === "RE" || r.verdict === "TE")).length;
  const lineCount = source ? source.split("\n").length : 0;
  const head = judged.length
    ? `${title}，${ac}/${judged.length} 个用例通过（源码 ${lineCount} 行）。`
    : failed
      ? `${title}，运行完成，其中 ${failed} 个用例出错（未给期望输出，仅回报实际输出；源码 ${lineCount} 行）。`
      : `${title}，运行完成（未给期望输出，仅回报实际输出；源码 ${lineCount} 行）。`;

  const lines = results.map((r, i) => {
    const idx = Number.isInteger(r.index) ? r.index + 1 : i + 1;
    const verdict = String(r.verdict || "OUT");
    // 题目样例沿用「样例 N」，自定义输入 / 空输入用「用例 N」+ 标签
    const tag =
      r.label && r.origin === "custom"
        ? `用例 ${idx}（${r.label}）`
        : r.origin === "custom"
          ? `用例 ${idx}`
          : `样例 ${idx}`;
    const headLine = `${tag}：${verdict}${r.elapsedMs != null ? `（${r.elapsedMs}ms）` : ""}`;
    if (verdict === "AC") return headLine;
    const parts = [headLine];
    if (r.note) parts.push(`说明：${cutText(r.note, maxOutput)}`);
    if (r.input != null && String(r.input) !== "") parts.push(`输入：\n\`\`\`\n${cutText(r.input, maxOutput)}\n\`\`\``);
    if (r.expected != null) parts.push(`期望输出：\n\`\`\`\n${cutText(r.expected, maxOutput)}\n\`\`\``);
    if (r.actual != null) parts.push(`实际输出：\n\`\`\`\n${cutText(r.actual, maxOutput)}\n\`\`\``);
    if (r.stderr) parts.push(`标准错误：\n\`\`\`\n${cutText(r.stderr, maxOutput)}\n\`\`\``);
    return parts.join("\n");
  });
  return [head, "", ...lines].join("\n");
}

/**
 * 一次 Agent 轮次的完整回灌文本（可能是多段代码）。
 * @param {{runs?: Array<object>, note?: string}} report
 */
export function formatAgentReport({ runs = [], note } = {}, { maxOutput = 1200 } = {}) {
  const list = (Array.isArray(runs) ? runs : []).filter(Boolean);
  if (!list.length) {
    return `【沙盒运行结果】没有可运行的用例${note ? `（${note}）` : ""}。`;
  }
  const blocks = list.map((r, i) =>
    formatRunReport({ ...r, name: r.name || (list.length > 1 ? `运行 ${i + 1}` : "") }, { maxOutput }),
  );
  const head =
    blocks.length === 1 ? `【沙盒运行结果】${blocks[0]}` : `【沙盒运行结果】本轮共运行 ${blocks.length} 段代码：\n\n${blocks.join("\n\n")}`;
  return [
    head,
    "",
    "以上是真实运行结果（输入、输出、编译与运行错误都来自浏览器沙盒）。请据此继续：需要再验证就再给 <run> 块（用 <stdin> 指定任意输入、<stdout> 指定期望输出，同一段代码可跟多组输入，也可给多个 <run> 做对拍）；全部符合预期则总结思路与复杂度。",
  ].join("\n");
}

/** Agent 模式的系统提示词（在通用教练提示词之后追加）。 */
export function agentSystemPrompt({ hasSamples = false } = {}) {
  const sampleHint = hasSamples
    ? "没写 <stdin> 时，沙盒会用当前题目的官方样例逐例对拍；写了 <stdin> 就按你给的输入跑（样例不再参与）。"
    : "当前题目没有附带样例：不写 <stdin> 时以空输入跑一次，只回报输出、不判题。";
  return [
    "## Agent 模式",
    "你可以调用浏览器内的编译沙盒（C++20 / Python，wasm，不联网、不落盘）真实运行任意代码，拿到真实的编译错误、标准输出、标准错误与退出码。",
    "需要验证时，在回复中输出如下格式的块（源码必须是可独立编译运行的完整程序）：",
    "",
    '<run language="cpp" name="fast" timeout="10">',
    "...完整源码...",
    "</run>",
    "<stdin>",
    "...第一组任意标准输入...",
    "</stdin>",
    "<stdout>",
    "...第一组期望输出（可选）...",
    "</stdout>",
    "<stdin>",
    "...第二组输入（可选，可重复多组）...",
    "</stdin>",
    "<stdout>",
    "...第二组期望输出（可选）...",
    "</stdout>",
    "",
    "规则：",
    "- `language` 取 `cpp`（默认）或 `python`；`name` 是给这段代码起的短标签；`timeout` 是单例超时秒数（1–30，可省略）。",
    "- `<stdin>` 是任意输入数据；`<stdout>` 是期望输出——给了就逐行判 AC/WA，不给就只回报实际输出。",
    "- 同一段代码可以跟**多组** `<stdin>` / `<stdout>`（按顺序一一配对），用来批量试多组数据。",
    "- 一次回复可以给**多个** `<run>` 块，每块后面各自跟自己的输入/期望块。于是你可以写一个暴力程序 + 一个正解，喂同一组输入做对拍。",
    sampleHint,
    "系统会执行并把真实结果回给你，你再据此修正。不要臆造运行结果；不确定就先跑。最终答复里不要包含 <run> 块，直接给结论与最终代码。",
  ].join("\n");
}

/** 是否已达轮数上限（供 UI 提示）。 */
export function agentRoundExceeded(round) {
  return Number(round) >= AGENT_MAX_ROUNDS;
}

/**
 * 归一化 Agent 会话状态（UI 持久化用）。
 * @returns {{mode:'chat'|'agent', rounds:number}}
 */
export function normalizeAgentState(raw) {
  const mode = raw?.mode === "agent" ? "agent" : "chat";
  const n = Number(raw?.rounds);
  return { mode, rounds: Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), AGENT_MAX_ROUNDS) : 0 };
}
