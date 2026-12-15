import { getAllContests } from '../../lib/contest-data.mjs';
import { checkSampleDetailed } from '../../lib/compiler/checker-vm.mjs';
import { normalizeJudgeType } from '../../lib/judge-types.mjs';
import { generateJudge, llmConfig } from './llm.mjs';
import { judgeFingerprint, loadProblem, pendingJudges, saveProblem } from './store.mjs';
import { log, pLimit } from './util.mjs';

export function recentJudgeEntries(count) {
  return getAllContests().slice(0, count).flatMap(({ platform, problems }) =>
    (problems ?? []).map(id => ({ platform, id })));
}

async function validateRejection(source, input, output, actual, message) {
  const { passed, reason } = await checkSampleDetailed(source, input, output, actual);
  if (passed) throw new Error(message);
  if (!/[\u4e00-\u9fff]/.test(reason) || /^(?:答案错误|错误|失败|不正确|未通过|输出错误|不符合要求)[。！!]*$/.test(reason)) {
    throw new Error('缺少具体的中文失败原因');
  }
}

export async function validateJudge(problem, candidate) {
  const type = normalizeJudgeType(candidate?.type);
  if (!type) throw new Error('题型无效');
  const fingerprint = judgeFingerprint(problem);
  if (type === 'traditional') return { type, fingerprint };
  const source = typeof candidate.source === 'string' ? candidate.source.trim() : '';
  const samples = problem.samples ?? [];
  if (!samples.length) await validateRejection(source, '', '', '', '未拒绝空输出');
  for (const { input, output } of samples) {
    if (!(await checkSampleDetailed(source, input, output, output)).passed) throw new Error('未通过标准样例');
    await validateRejection(source, input, output, `${output}\n__EXTRA_TOKEN__`, '未拒绝额外输出');
    if (output.trim()) await validateRejection(source, input, output, '', '未拒绝空输出');
  }
  if (!/^\s*(?:\/\/|\/\*|\*)[^\n]*[\u4e00-\u9fff]/m.test(source)) throw new Error('缺少中文注释');
  return { type, fingerprint, source, ...(!samples.length && candidate.outputOnly === true ? { outputOnly: true } : {}) };
}

export async function fillJudges(entries, { config = llmConfig(), generate = generateJudge, limit = Infinity, deadline = Infinity } = {}) {
  const stats = { saved: 0, failed: 0, missing: 0, skipped: 0 };
  if (!config || limit <= 0) return stats;
  const queue = pLimit(4);
  const tasks = [];
  const seen = new Set();
  for (const { platform, id } of entries) {
    if (tasks.length >= limit || Date.now() >= deadline) break;
    const key = `${platform}:${String(id).toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const problem = loadProblem(platform, id);
    if (problem?.reuseOf) continue;
    if (!problem?.statementMd && !problem?.statementZhMd) {
      stats.missing++;
      continue;
    }
    if (problem.judge?.fingerprint === judgeFingerprint(problem) && normalizeJudgeType(problem.judge.type) &&
        (problem.judge.type === 'traditional' || problem.judge.source)) {
      stats.skipped++;
      continue;
    }
    tasks.push(queue(async () => {
      if (Date.now() >= deadline) return;
      try {
        const candidate = await generate({ ...config, task: 'judge', target: key }, problem);
        const judge = await validateJudge(problem, candidate);
        const current = loadProblem(platform, id);
        if (!current || judge.fingerprint !== judgeFingerprint(current)) throw new Error('题面已更新');
        saveProblem(platform, { ...current, judge });
        stats.saved++;
      } catch {
        stats.failed++;
        log('judge', `${key} 生成或自检未通过，留待重试`);
      }
    }));
  }
  await Promise.all(tasks);
  log('judge', JSON.stringify(stats));
  return stats;
}

export async function judgeFetchedProblems({ recent = 0, onUsage } = {}) {
  const limit = Number(process.env.JUDGE_LIMIT ?? 60);
  if (!Number.isSafeInteger(limit) || limit <= 0) return;
  try {
    const config = llmConfig();
    if (!config) return;
    const entries = [...pendingJudges.values()];
    if (recent) entries.push(...recentJudgeEntries(recent));
    if (entries.length) await fillJudges(entries, { config: { ...config, onUsage }, limit, deadline: Date.now() + 180000 });
  } catch {
    log('judge', '生成中断，已抓取题面保留');
  }
}
