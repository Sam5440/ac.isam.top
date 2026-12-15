export const JUDGE_LABELS = Object.freeze({
  traditional: '传统题',
  special: '特殊判断题',
  program: '程序判断题',
  interactive: '交互题',
  communication: '通信题',
  multithread: '多线程交互题',
});

export function normalizeJudgeType(type) {
  return typeof type === 'string' && Object.hasOwn(JUDGE_LABELS, type) ? type : null;
}

export function problemJudgeType(problem) {
  return normalizeJudgeType(problem?.judge?.type ?? problem?.judgeType);
}
