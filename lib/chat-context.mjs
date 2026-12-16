/**
 * AI 对话的 system 提示词构建（纯函数）。
 *
 * 从 components/chat/ChatPanel.jsx 抽出：对话引擎已搬进 Web Worker
 * （lib/chat-worker.js），而 worker 内没有 window / Monaco / localStorage，
 * 拿不到「当前编辑器代码」。所以代码由**主线程**用 lib/editor-bridge 读好，
 * 作为 `code` 参数注入，本模块保持无副作用，node --test 可直接覆盖。
 */

export const STATEMENT_CAP = 8000;
export const CODE_CAP = 6000;
export const RUNRESULT_CAP = 2000;
/** 随上下文附带的样例数量上限。 */
export const SAMPLE_CAP = 3;

export function deepSeekDraft(problem, chat, context) {
  if (problem?.platform === 'private') return null;
  const includeProblem = problem?.id && chat?.includeStatement !== false;
  const id = includeProblem ? String(problem.id) : 'context';
  const label = includeProblem ? [problem.platform, id, problem.titleZh || problem.title].filter(Boolean).join(' · ') : '所选上下文';
  const name = 'AC-' + id.replace(/[^a-z0-9._-]/gi, '_').slice(0, 90) + '.txt';
  const text = includeProblem ? '题目信息：' + label + '\n\n' + context : context;
  return { name, label, text };
}

/**
 * @param {object|null} problem 题目摘要（title/titleZh/statementMd/samples/...）
 * @param {{includeStatement?:boolean, includeCode?:boolean, includeSamples?:boolean, runResult?:object|null}} opts
 * @param {string} [code] 当前编辑器代码（主线程读取后传入）
 * @returns {string}
 */
export function buildSystemPrompt(problem, opts = {}, code = '') {
  const { includeStatement = true, includeCode = true, includeSamples = true, runResult = null } = opts || {};
  const parts = [
    '你是一位算法竞赛教练与编程助手，用简体中文回答。解答要具体、直接：先给思路与复杂度分析，再给代码（默认 C++20，除非用户要求其他语言）。数学公式用 $...$，代码用 markdown 代码块。',
  ];

  if (problem && includeStatement) {
    const seg = [];
    seg.push(`# 当前题目：${problem.index ? `${problem.index}. ` : ''}${problem.titleZh || problem.title}`);
    if (problem.titleZh && problem.title && problem.titleZh !== problem.title) {
      seg.push(`（原题名：${problem.title}）`);
    }
    if (problem.timeLimitMs) {
      seg.push(
        `时限 ${(problem.timeLimitMs / 1000).toFixed(problem.timeLimitMs % 1000 ? 1 : 0)}s${
          problem.memoryLimitMb ? `，内存 ${problem.memoryLimitMb}MB` : ''
        }`,
      );
    }
    const md = String(problem.statementMd || '').slice(0, STATEMENT_CAP);
    if (md) seg.push(`## 题面\n\n${md}`);
    if (includeSamples) {
      const samples = (problem.samples || [])
        .slice(0, SAMPLE_CAP)
        .map(
          (s, i) =>
            `### 样例 ${i + 1}\n\n输入：\n\`\`\`\n${s.input}\n\`\`\`\n\n输出：\n\`\`\`\n${s.output}\n\`\`\``,
        )
        .join('\n\n');
      if (samples) seg.push(samples);
    }
    if (seg.length) parts.push(`## 题目上下文\n\n${seg.join('\n\n')}`);
  }

  if (includeCode) {
    const src = String(code || '').slice(0, CODE_CAP);
    if (src.trim()) parts.push(`## 当前编辑器代码\n\n\`\`\`\n${src}\n\`\`\``);
  }

  if (runResult) {
    const seg = [];
    if (runResult.compileError) {
      seg.push(`编译失败：\n\n\`\`\`\n${String(runResult.compileError).slice(0, RUNRESULT_CAP)}\n\`\`\``);
    } else if (runResult.cases?.length) {
      const verdictZh = { AC: '通过', WA: '答案错误', RE: '运行时错误', TE: '超时' };
      const lines = runResult.cases
        .map(
          (c) =>
            `- 样例 ${c.index + 1}：${verdictZh[c.verdict] || c.verdict}${c.elapsedMs != null ? `（${c.elapsedMs}ms）` : ''}`,
        )
        .join('\n');
      seg.push(lines);
    }
    if (seg.length) {
      parts.push(
        `## 最近一次运行\n\n（编译器面板最近一次对拍结果，${(includeStatement && runResult.problemKey) || '当前题目'}）\n\n${seg.join('\n\n')}`.slice(
          0,
          RUNRESULT_CAP,
        ),
      );
    }
  }

  return parts.join('\n\n');
}

/** 从设置里取「附带上下文」开关，统一兜底为默认开启。 */
export function contextSwitches(chatCfg) {
  const cfg = chatCfg || {};
  return {
    includeStatement: cfg.includeStatement !== false,
    includeSamples: cfg.includeSamples !== false,
    includeCode: cfg.includeCode !== false,
    includeRunErrors: cfg.includeRunErrors !== false,
  };
}

/** 随对话附带的样例（受开关与数量上限约束）。 */
export function contextSamples(problem, chatCfg) {
  if (!problem || (chatCfg || {}).includeSamples === false) return [];
  return (problem.samples || []).slice(0, SAMPLE_CAP);
}
