import { buildIndex } from './build-index.mjs';
import { fillJudges, recentJudgeEntries } from './lib/judges.mjs';
import { llmConfig } from './lib/llm.mjs';
import { loadEnv, parseArgs } from './lib/util.mjs';

loadEnv();
const { contests = 30, limit = Infinity } = parseArgs(process.argv.slice(2));
if (!Number.isSafeInteger(contests) || contests < 1 || (limit !== Infinity && (!Number.isSafeInteger(limit) || limit < 1))) {
  throw new Error('场次与题数必须是正整数');
}
if (!llmConfig()) throw new Error('请先配置 TRANSLATE_*');
const stats = await fillJudges(recentJudgeEntries(contests), { limit });
if (stats.saved) buildIndex();
if (stats.failed || stats.missing) process.exitCode = 1;
