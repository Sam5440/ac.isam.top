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

export function createIdeProblemLoader(loadPublicProblem) {
  const cache = new Map();

  return async function loadProblem(platform, id, override = null) {
    const key = `${platform}:${id}`;
    if (platform === 'private') {
      if (ideProblemKey(override) === key) return override;
      throw new Error('请先在私有化比赛页解锁题目');
    }
    if (ideProblemKey(override) === key) {
      cache.set(key, override);
      return override;
    }
    if (cache.has(key)) return cache.get(key);

    const request = loadPublicProblem(platform, id);
    cache.set(key, request);
    try {
      return await request;
    } catch (error) {
      if (cache.get(key) === request) cache.delete(key);
      throw error;
    }
  };
}
