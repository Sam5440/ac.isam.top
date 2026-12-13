import { getIndexData } from '@/lib/problem-index';
import { findProblemSummary, getProblemWithReuse } from '@/lib/data';
import { contestLookup } from '@/lib/contest-data.mjs';
import { PLATFORMS } from '@/lib/platforms';
import { SIM_MAX_PROBLEMS, summarizeSimulatorProblem } from '@/lib/sim-contest.mjs';
import { isSafeProblemId } from '@/lib/problem-id.mjs';
import { readBodyLimited } from '@/lib/secure-proxy.mjs';

export const dynamic = 'force-dynamic';
const platformIds = new Set(PLATFORMS.map(({ id }) => id));
const MAX_REQUEST_BYTES = 256 * 1024;

export async function POST(request) {
  let body;
  try {
    const bytes = await readBodyLimited(request, MAX_REQUEST_BYTES, request.signal);
    if (!bytes) return Response.json({ error: '请求内容超过限制' }, { status: 413 });
    body = JSON.parse(bytes.toString('utf8'));
  } catch {
    if (request.signal.aborted) return new Response(null, { status: 499 });
    return Response.json({ error: '请求不是有效 JSON' }, { status: 400 });
  }
  if (!Array.isArray(body?.problems) || body.problems.length > SIM_MAX_PROBLEMS || body.problems.some((problem) =>
    !platformIds.has(problem?.platform) || typeof problem.id !== 'string' || problem.id.length > 80 || !isSafeProblemId(problem.id)
  )) return Response.json({ error: '题单格式无效或超过 300 题' }, { status: 400 });
  const index = getIndexData();
  if (!Array.isArray(index?.problems)) return Response.json({ error: '题库索引暂时不可用' }, { status: 503 });
  const legacyIndex = (index.schemaVersion ?? 1) < 2;
  const contests = new Map();
  const startTimeOf = (platform, contestId) => {
    if (!contests.has(platform)) contests.set(platform, contestLookup(platform));
    return contests.get(platform)(contestId)?.startTime ?? null;
  };
  const problems = body.problems.map(({ platform, id }) => {
    const match = findProblemSummary(platform, id, index.problems);
    const reused = match?.reuseOf ? findProblemSummary('codeforces', match.reuseOf, index.problems) : null;
    const legacyProblem = match && legacyIndex ? getProblemWithReuse(platform, match.id) : null;
    return {
      ...summarizeSimulatorProblem(platform, id, match, { reused, legacyProblem, legacyIndex }),
      ...(match ? { startTime: startTimeOf(platform, match.contestId) } : {}),
    };
  });
  return Response.json({ problems }, { headers: { 'Cache-Control': 'no-store' } });
}
