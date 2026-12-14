import { problemWorkspacePlan, safeSegment } from './problem-workspace.mjs';

export function ideProblemKey(problem) {
  return problem?.platform && problem.id != null ? `${problem.platform}:${problem.id}` : null;
}

export function ideWorkspacePlan({ contest, problem, language }) {
  if (problem.platform !== 'private') return problemWorkspacePlan({ contest, problem, language });
  const folder = safeSegment(`private-${contest?.id ?? problem.contestId}`, 'private', 72);
  const base = safeSegment(problem.index);
  return { folder, base, codePath: `${folder}/${base}.${language === 'python' ? 'py' : 'cpp'}` };
}

export function initialIdeCode(options, contents, template) {
  if (options.problem.platform !== 'private') return template;
  const { codePath } = problemWorkspacePlan(options);
  const previous = contents[codePath];
  return previous?.trim() ? previous : template;
}

export function privateIdeContestId(path) {
  return /^private-([a-z0-9][a-z0-9-]{0,63})\/[^/]+\.(?:cpp|py)$/.exec(path)?.[1] ?? null;
}

export function privateIdeProblem(path, payload) {
  if (!payload || privateIdeContestId(path) !== payload.id) return null;
  const base = path.slice(path.indexOf('/') + 1, path.lastIndexOf('.'));
  return payload.problems.find((problem) => safeSegment(problem.index) === base) ?? null;
}

export function createIdeProblemLoader(loadPublicProblem, { maxEntries = 32 } = {}) {
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 0) throw new RangeError('maxEntries 必须是非负安全整数');
  const cache = new Map();
  const pending = new Map();

  function remember(key, problem) {
    if (!maxEntries || problem?.platform === 'private') return problem;
    cache.delete(key);
    cache.set(key, problem);
    if (cache.size > maxEntries) cache.delete(cache.keys().next().value);
    return problem;
  }

  return async function loadProblem(platform, id, override = null) {
    const key = `${platform}:${id}`;
    if (platform === 'private') {
      if (ideProblemKey(override) === key) return override;
      throw new Error('请先在私有化比赛页解锁题目');
    }
    if (ideProblemKey(override) === key) {
      pending.delete(key);
      return remember(key, override);
    }
    if (cache.has(key)) return remember(key, cache.get(key));
    if (pending.has(key)) return pending.get(key);

    const request = Promise.resolve(loadPublicProblem(platform, id));
    pending.set(key, request);
    try {
      const problem = await request;
      if (pending.get(key) === request) remember(key, problem);
      return problem;
    } finally {
      if (pending.get(key) === request) pending.delete(key);
    }
  };
}
