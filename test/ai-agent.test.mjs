import test from "node:test";
import assert from "node:assert/strict";

import {
  AGENT_MAX_CASES,
  AGENT_MAX_ROUNDS,
  AGENT_MAX_RUNS,
  CASE_CUSTOM,
  CASE_SAMPLE,
  agentRoundExceeded,
  agentSystemPrompt,
  buildCaseResult,
  extractRunRequest,
  extractRunRequests,
  formatAgentReport,
  formatRunReport,
  normalizeAgentLanguage,
  normalizeAgentState,
  planAgentCases,
  stripRunBlocks,
} from "../lib/ai-agent.mjs";

test("agent: 解析 <run> 块与语言", () => {
  const req = extractRunRequest('思路如下。\n<run language="cpp">\nint main(){return 0;}\n</run>');
  assert.equal(req.language, "cpp");
  assert.equal(req.source, "int main(){return 0;}");
  assert.equal(req.stdin, null);
  assert.equal(req.expected, null);

  const py = extractRunRequest('<run language="python">\nprint(1)\n</run>');
  assert.equal(py.language, "python");
});

test("agent: 缺省语言按 C++，未知语言也回落 C++", () => {
  assert.equal(extractRunRequest("<run>\nint main(){}\n</run>").language, "cpp");
  assert.equal(extractRunRequest('<run language="rust">\nx\n</run>').language, "cpp");
  assert.equal(normalizeAgentLanguage("py"), "python");
  assert.equal(normalizeAgentLanguage("Python3"), "python");
});

test("agent: 只取最后一个 run 块", () => {
  const text = '<run language="cpp">\nfirst\n</run>\n中间解释\n<run language="python">\nsecond\n</run>';
  const req = extractRunRequest(text);
  assert.equal(req.language, "python");
  assert.equal(req.source, "second");
});

test("agent: 未闭合 / 空源码 / 无 run 块都返回 null", () => {
  assert.equal(extractRunRequest("<run language=\"cpp\">\nint main(){}"), null);
  assert.equal(extractRunRequest('<run language="cpp">\n\n</run>'), null);
  assert.equal(extractRunRequest("就是普通回答，没有代码块"), null);
});

test("agent: 解析 run 之后的 stdin 块", () => {
  const req = extractRunRequest('<run language="cpp">\nint main(){}\n</run>\n<stdin>\n1 2 3\n</stdin>');
  assert.equal(req.stdin, "1 2 3");
});

test("agent: 空 <stdin> 与「没写 stdin」是两种状态", () => {
  const empty = extractRunRequest('<run language="cpp">\nint main(){}\n</run>\n<stdin>\n</stdin>');
  assert.equal(empty.stdin, "", "显式空输入应按空输入跑，而不是回落到题目样例");
  const none = extractRunRequest('<run language="cpp">\nint main(){}\n</run>');
  assert.equal(none.stdin, null);
});

test("agent: 解析 <stdout> 期望输出与 name / timeout 属性", () => {
  const req = extractRunRequest(
    '<run language="cpp" name="fast" timeout="3">\nint main(){}\n</run>\n<stdin>\n5\n</stdin>\n<stdout>\n25\n</stdout>',
  );
  assert.equal(req.name, "fast");
  assert.equal(req.timeoutMs, 3000);
  assert.equal(req.stdin, "5");
  assert.equal(req.expected, "25");
});

test("agent: timeout 超出范围被钳制", () => {
  assert.equal(extractRunRequest('<run timeout="0">\nx\n</run>').timeoutMs, null);
  assert.equal(extractRunRequest('<run timeout="999">\nx\n</run>').timeoutMs, 30_000);
});

test("agent: 一次回复里的多个 run 各自绑定自己的 stdin/stdout", () => {
  const text = [
    '<run language="cpp" name="brute">',
    "int main(){}",
    "</run>",
    "<stdin>",
    "1 2",
    "</stdin>",
    '<run language="python" name="fast">',
    "print(1)",
    "</run>",
    "<stdin>",
    "3 4",
    "</stdin>",
    "<stdout>",
    "7",
    "</stdout>",
  ].join("\n");
  const reqs = extractRunRequests(text);
  assert.equal(reqs.length, 2);
  assert.deepEqual(
    reqs.map((r) => [r.language, r.name, r.stdin, r.expected]),
    [
      ["cpp", "brute", "1 2", null],
      ["python", "fast", "3 4", "7"],
    ],
  );
});

test("agent: 多个 run 数量有上限", () => {
  const one = '<run language="cpp">int main(){}</run>\n<stdin>x</stdin>';
  const reqs = extractRunRequests(one.repeat(AGENT_MAX_RUNS + 4));
  assert.equal(reqs.length, AGENT_MAX_RUNS);
});

test("agent: 别名标签 <input> / <output> 等价于 stdin / stdout", () => {
  const req = extractRunRequest('<run language="cpp">int main(){}</run>\n<input>7</input>\n<output>8</output>');
  assert.equal(req.stdin, "7");
  assert.equal(req.expected, "8");
});

test("agent: 某段 run 的输入块不会串到下一段", () => {
  const text = '<run language="cpp">a</run>\n<run language="cpp">b</run>\n<stdin>z</stdin>';
  const reqs = extractRunRequests(text);
  assert.equal(reqs[0].stdin, null);
  assert.equal(reqs[1].stdin, "z");
});

test("agent: stripRunBlocks 去掉代码与输入输出块", () => {
  const text =
    '先说明。\n<run language="cpp">\nint main(){}\n</run>\n<stdin>\n1\n</stdin>\n<stdout>\n1\n</stdout>\n后记。';
  assert.equal(stripRunBlocks(text), "先说明。\n\n后记。");
});

test("agent: 运行报告含通过数与错误输出", () => {
  const ok = formatRunReport({
    language: "cpp",
    source: "int main(){}",
    results: [
      { index: 0, verdict: "AC", elapsedMs: 12, origin: "sample" },
      { index: 1, verdict: "WA", expected: "2", actual: "3", origin: "sample" },
    ],
  });
  assert.match(ok, /1\/2 个用例通过/);
  assert.match(ok, /样例 2：WA/);
  assert.match(ok, /期望输出/);

  const ce = formatRunReport({ language: "cpp", compileError: "error: expected ';'" });
  assert.match(ce, /编译失败/);
  assert.match(ce, /expected/);
});

test("agent: 自定义输入的报告标「用例」而不是「样例」", () => {
  const r = formatRunReport({
    language: "cpp",
    source: "int main(){}",
    results: [
      { index: 0, verdict: "AC", origin: "custom", label: "自定义输入", input: "1 2", expected: "3", actual: "3" },
      { index: 1, verdict: "OUT", origin: "custom", label: "自定义输入", input: "9", actual: "42" },
    ],
  });
  assert.match(r, /用例 1（自定义输入）：AC/);
  assert.match(r, /用例 2（自定义输入）：OUT/);
  assert.match(r, /实际输出/);
  // 没有期望输出时不判 WA，只回报输出
  assert.match(r, /1\/1 个用例通过/);
});

test("agent: 报告截断超长输出，空样例给出提示", () => {
  const long = "x".repeat(5000);
  const r = formatRunReport(
    { language: "python", results: [{ index: 0, verdict: "WA", expected: long, actual: long }] },
    { maxOutput: 20 },
  );
  assert.match(r, /截断，共 5000 字符/);
  assert.match(formatRunReport({ language: "cpp", results: [], note: "没有样例" }), /没有可运行的用例（没有样例）/);
});

test("agent: 多段代码的合并报告", () => {
  const text = formatAgentReport({
    runs: [
      { language: "cpp", name: "brute", source: "x", results: [{ index: 0, verdict: "AC", origin: "custom" }] },
      { language: "python", name: "fast", source: "y", results: [{ index: 0, verdict: "WA", origin: "custom" }] },
    ],
  });
  assert.match(text, /^【沙盒运行结果】本轮共运行 2 段代码/);
  assert.match(text, /C\+\+ · brute/);
  assert.match(text, /Python · fast/);
  assert.match(text, /<stdin>/);
  assert.match(formatAgentReport({ runs: [] }), /没有可运行的用例/);
});

test("agent: 系统提示词包含协议与样例提示", () => {
  assert.match(agentSystemPrompt({ hasSamples: true }), /<run language="cpp"/);
  assert.match(agentSystemPrompt({ hasSamples: true }), /官方样例/);
  assert.match(agentSystemPrompt({ hasSamples: false }), /<stdin>/);
  // 两种情况下都要说明「可以给任意输入、可多段对拍」
  for (const hasSamples of [true, false]) {
    const p = agentSystemPrompt({ hasSamples });
    assert.match(p, /<stdout>/);
    assert.match(p, /多个/);
    assert.match(p, /任意/);
  }
});

test("agent: planAgentCases 优先级（自定义输入 > 题目样例 > 空输入）", () => {
  const samples = [
    { input: "1 2", output: "3" },
    { input: "4 5", output: "9" },
  ];
  // 有自定义输入：样例完全不参与（这正是旧实现丢掉 req.stdin 的地方）
  const custom = planAgentCases({ stdin: "7 8", expected: "15" }, samples);
  assert.deepEqual(custom, [
    { input: "7 8", expected: "15", origin: CASE_CUSTOM, label: "自定义输入" },
  ]);
  // 显式空输入也按自定义处理，不回落样例
  assert.deepEqual(planAgentCases({ stdin: "", expected: null }, samples), [
    { input: "", expected: null, origin: CASE_CUSTOM, label: "自定义输入" },
  ]);
  // 没给 stdin → 跑题目样例
  const fromSamples = planAgentCases({ stdin: null }, samples);
  assert.equal(fromSamples.length, 2);
  assert.deepEqual(
    fromSamples.map((c) => [c.input, c.expected, c.origin, c.label]),
    [
      ["1 2", "3", CASE_SAMPLE, "样例 1"],
      ["4 5", "9", CASE_SAMPLE, "样例 2"],
    ],
  );
  // 没样例也没 stdin → 空输入跑一次
  assert.deepEqual(planAgentCases({}, []), [
    { input: "", expected: null, origin: CASE_CUSTOM, label: "空输入" },
  ]);
});

test("agent: buildCaseResult 无期望输出只回报 OUT，不判 WA", () => {
  const c = { input: "1 2", expected: null, origin: CASE_CUSTOM, label: "自定义输入" };
  const r = buildCaseResult(c, 0, { actual: "3\n", elapsedMs: 5 });
  assert.equal(r.verdict, "OUT");
  assert.equal(r.judged, false);
  assert.equal(r.actual, "3\n");
  assert.equal(r.elapsedMs, 5);
});

test("agent: buildCaseResult 有期望输出逐行判 AC/WA", () => {
  const c = { input: "1 2", expected: "3", origin: CASE_CUSTOM, label: "自定义输入" };
  assert.equal(buildCaseResult(c, 0, { actual: "3  \n" }).verdict, "AC");
  const wa = buildCaseResult(c, 0, { actual: "4" });
  assert.equal(wa.verdict, "WA");
  assert.equal(wa.expected, "3");
  assert.equal(wa.actual, "4");
});

test("agent: buildCaseResult 进程级失败优先（RE/TE 保留输入输出）", () => {
  const c = { input: "1 2", expected: "3", origin: CASE_SAMPLE, label: "样例 1" };
  const re = buildCaseResult(c, 0, { actual: "部分输出", note: "exitCode=1", failed: "RE" });
  assert.equal(re.verdict, "RE");
  assert.equal(re.note, "exitCode=1");
  assert.equal(re.actual, "部分输出");
  assert.equal(buildCaseResult(c, 0, { failed: "TE" }).verdict, "TE");
  // 没有期望输出时也照样把 RE 报出来
  const re2 = buildCaseResult({ ...c, expected: null }, 0, { failed: "RE" });
  assert.equal(re2.verdict, "RE");
});

test("agent: 同一段代码可以跟多组 stdin/stdout（按顺序配对）", () => {
  const text = [
    '<run language="cpp" name="calc">int main(){}</run>',
    "<stdin>1 2</stdin>",
    "<stdout>3</stdout>",
    "<stdin>10 20</stdin>",
    "<stdout>30</stdout>",
    "<stdin>5 5</stdin>",
  ].join("\n");
  const [req] = extractRunRequests(text);
  assert.equal(req.inputs.length, 3);
  assert.deepEqual(
    req.inputs.map((x) => [x.stdin, x.expected]),
    [
      ["1 2", "3"],
      ["10 20", "30"],
      ["5 5", null],
    ],
  );
  // 兼容字段仍指向第一组
  assert.equal(req.stdin, "1 2");
  assert.equal(req.expected, "3");
});

test("agent: planAgentCases 展开多组输入", () => {
  const req = extractRunRequests(
    '<run language="cpp">x</run>\n<stdin>1</stdin>\n<stdout>2</stdout>\n<stdin>3</stdin>',
  )[0];
  const cases = planAgentCases(req, [{ input: "9", output: "9" }]);
  assert.deepEqual(
    cases.map((c) => [c.input, c.expected, c.origin, c.label]),
    [
      ["1", "2", CASE_CUSTOM, "第 1 组输入"],
      ["3", null, CASE_CUSTOM, "第 2 组输入"],
    ],
  );
});

test("agent: 单段代码的输入组数有上限", () => {
  const blocks = Array.from({ length: AGENT_MAX_CASES + 5 }, (_, i) => `<stdin>${i}</stdin>`).join("\n");
  const [req] = extractRunRequests(`<run language="cpp">x</run>\n${blocks}`);
  assert.equal(req.inputs.length, AGENT_MAX_CASES);
});

test("agent: 轮数上限与状态归一化", () => {
  assert.equal(agentRoundExceeded(AGENT_MAX_ROUNDS), true);
  assert.equal(agentRoundExceeded(1), false);
  assert.deepEqual(normalizeAgentState({ mode: "agent", rounds: 2 }), { mode: "agent", rounds: 2 });
  assert.deepEqual(normalizeAgentState({ mode: "weird", rounds: 99 }), { mode: "chat", rounds: AGENT_MAX_ROUNDS });
  assert.deepEqual(normalizeAgentState(null), { mode: "chat", rounds: 0 });
});
