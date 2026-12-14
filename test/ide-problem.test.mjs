import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createIdeProblemLoader, ideWorkspacePlan, initialIdeCode, privateIdeContestId, privateIdeProblem } from '../lib/ide-problem.mjs';

test('IDE 按平台和完整题号复用当前页，手动选择其他文件时不串题', async () => {
  const requests = [];
  const load = createIdeProblemLoader(async (platform, id) => {
    requests.push([platform, id]);
    return { platform, id };
  });
  const current = { platform: 'atcoder', id: 'arc233_b', title: 'B' };
  assert.equal(await load('atcoder', 'arc233_b', current), current);
  assert.equal((await load('atcoder', 'arc233_a', current)).id, 'arc233_a');
  assert.equal((await load('codeforces', 'arc233_b', current)).platform, 'codeforces');
  assert.equal(await load('atcoder', 'arc233_b'), current);
  const numeric = { platform: 'nowcoder', id: 123 };
  assert.equal(await load('nowcoder', '123', numeric), numeric);
  assert.deepEqual(requests, [['atcoder', 'arc233_a'], ['codeforces', 'arc233_b']]);
});

test('IDE 私有题只读对应解密数据，未解锁时不发请求', async () => {
  const load = createIdeProblemLoader(() => assert.fail('私有题不应请求单题 API'));
  const first = { platform: 'private', id: 'contest:1' };
  const other = { platform: 'private', id: 'contest:2' };
  assert.equal(await load('private', first.id, first), first);
  await assert.rejects(load('private', other.id, first), /解锁/);
  assert.equal(await load('private', other.id, other), other);
  await assert.rejects(load('private', first.id, other), /解锁/);
  await assert.rejects(load('private', first.id), /解锁/);
});

test('私有题只生成代码路径，解密后的题面、标题、题目 ID 与样例不进入持久化计划', () => {
  const contest = { id: 'mock-2026', title: '不落盘的比赛名', titleZh: '不落盘的中文名' };
  const problem = {
    platform: 'private', id: 'private-problem-id', index: 'A', title: '不落盘的题名',
    statementMd: '![](data:image/png;base64,private-image)', samples: [{ input: 'private-input' }],
  };
  const plan = ideWorkspacePlan({ contest, problem });
  assert.deepEqual(plan, { folder: 'private-mock-2026', base: 'A', codePath: 'private-mock-2026/A.cpp' });
  assert.equal(ideWorkspacePlan({ contest, problem, language: 'python' }).codePath, 'private-mock-2026/A.py');
  assert.equal(privateIdeContestId(plan.codePath), contest.id);
  const payload = { id: contest.id, problems: [problem] };
  assert.equal(privateIdeProblem(plan.codePath, payload), problem);
  assert.equal(privateIdeProblem(plan.codePath, null), null);
  assert.equal(privateIdeProblem('private-other/A.cpp', payload), null);
  assert.equal(privateIdeProblem('private-mock-2026/B.cpp', payload), null);
  assert.equal(privateIdeProblem('public/A.cpp', payload), null);
  const reserved = ideWorkspacePlan({ contest: { id: 'con' }, problem });
  assert.equal(privateIdeContestId(reserved.codePath), 'con');
});

test('私有新文件仅继承同场同题同语言的旧代码，旧文件和明文存档保持原样', () => {
  const workspace = { contest: { id: 'round', titleZh: '比赛' }, problem: { platform: 'private', index: 'B' } };
  const contents = Object.freeze({
    'round-比赛/B.cpp': 'int answer;\n',
    'round-比赛/B.md': '题面',
    'round-比赛/A.py': 'print(1)',
    'other-比赛/B.py': 'print(2)',
  });
  assert.equal(initialIdeCode(workspace, contents, 'template'), 'int answer;\n');
  assert.equal(initialIdeCode({ ...workspace, language: 'python' }, contents, 'template'), 'template');
  assert.equal(initialIdeCode({ ...workspace, problem: { platform: 'atcoder', index: 'B' } }, contents, 'template'), 'template');
});

test('公开题仍能创建 Markdown 及绑定清单', () => {
  const plan = ideWorkspacePlan({ contest: { id: 'arc233', title: 'ARC' }, problem: { platform: 'atcoder', index: 'A' } });
  assert.equal(plan.codePath, 'arc233-ARC/A.cpp');
  assert.equal(plan.mdPath, 'arc233-ARC/A.md');
  assert.equal(plan.bindingsPath, 'arc233-ARC/workspace.json');
});

test('IDE 合并同题在途请求，旧响应不会覆盖随后到达的页面数据', async () => {
  let calls = 0;
  const waiting = Promise.withResolvers();
  const load = createIdeProblemLoader(() => {
    calls++;
    return waiting.promise;
  });
  const first = load('atcoder', 'arc233_a');
  const second = load('atcoder', 'arc233_a');
  const current = { platform: 'atcoder', id: 'arc233_a' };
  assert.equal(await load('atcoder', 'arc233_a', current), current);
  waiting.resolve({ ...current, stale: true });
  await Promise.all([first, second]);
  assert.equal(await load('atcoder', 'arc233_a'), current);
  assert.equal(calls, 1);
});

test('IDE 失败的请求可重试，不清除后到的同题数据', async () => {
  let calls = 0;
  const load = createIdeProblemLoader(async () => {
    if (++calls <= 2) throw new Error('offline');
    return { platform: 'atcoder', id: 'arc233_b' };
  });
  const old = load('atcoder', 'arc233_a');
  const current = { platform: 'atcoder', id: 'arc233_a' };
  await load('atcoder', 'arc233_a', current);
  await assert.rejects(old, /offline/);
  assert.equal(await load('atcoder', 'arc233_a'), current);
  await assert.rejects(load('atcoder', 'arc233_b'), /offline/);
  assert.equal((await load('atcoder', 'arc233_b')).id, 'arc233_b');
});

test('IDE 默认只缓存最近 32 道公开题，命中时更新淘汰顺序', async () => {
  const load = createIdeProblemLoader(async (platform, id) => ({ platform, id }));
  const first = await load('nowcoder', 1);
  const second = await load('nowcoder', 2);
  for (let index = 3; index <= 32; index++) await load('nowcoder', index);
  assert.equal(await load('nowcoder', '1'), first);
  await load('nowcoder', 33);
  assert.equal(await load('nowcoder', 1), first);
  assert.notEqual(await load('nowcoder', 2), second);
});

test('IDE 页面数据遵循容量限制，私有题和在途请求不挤占公开题缓存', async () => {
  const waiting = Promise.withResolvers();
  const requests = [];
  const load = createIdeProblemLoader((platform, id) => {
    requests.push(id);
    return id === 'slow' ? waiting.promise : { platform, id };
  }, { maxEntries: 1 });
  const current = { platform: 'atcoder', id: 'current' };
  await load('atcoder', current.id, current);
  const first = load('atcoder', 'slow');
  await load('private', 'secret', { platform: 'private', id: 'secret' });
  await assert.rejects(load('private', 'secret'), /解锁/);
  assert.equal(await load('atcoder', current.id), current);
  await load('atcoder', 'next');
  const second = load('atcoder', 'slow');
  waiting.resolve({ platform: 'atcoder', id: 'slow' });
  assert.equal(await first, await second);
  assert.notEqual(await load('atcoder', current.id), current);
  assert.deepEqual(requests, ['slow', 'next', 'current']);
});

test('IDE 页面数据被淘汰后，旧请求成功或失败都不影响新请求', async () => {
  for (const failed of [false, true]) {
    const stale = Promise.withResolvers();
    const fresh = Promise.withResolvers();
    let calls = 0;
    const load = createIdeProblemLoader(() => ++calls === 1 ? stale.promise : fresh.promise, { maxEntries: 1 });
    const previous = load('atcoder', 'same');
    await load('atcoder', 'same', { platform: 'atcoder', id: 'same' });
    await load('atcoder', 'other', { platform: 'atcoder', id: 'other' });
    const current = load('atcoder', 'same');
    if (failed) {
      stale.reject(new Error('offline'));
      await assert.rejects(previous, /offline/);
    } else {
      stale.resolve({ platform: 'atcoder', id: 'same', stale: true });
      await previous;
    }
    const duplicate = load('atcoder', 'same');
    const problem = { platform: 'atcoder', id: 'same', fresh: true };
    fresh.resolve(problem);
    assert.equal(await current, problem);
    assert.equal(await duplicate, problem);
    assert.equal(await load('atcoder', 'same'), problem);
    assert.equal(calls, 2);
  }
});

test('IDE 零容量只合并在途请求，非法容量直接报错', async () => {
  const fetchProblem = async (platform, id) => ({ platform, id });
  const load = createIdeProblemLoader(fetchProblem, { maxEntries: 0 });
  const [first, duplicate] = await Promise.all([load('nowcoder', 1), load('nowcoder', '1')]);
  assert.equal(first, duplicate);
  assert.notEqual(await load('nowcoder', 1), first);
  for (const maxEntries of [-1, 1.5, Infinity, NaN]) {
    assert.throws(() => createIdeProblemLoader(fetchProblem, { maxEntries }), RangeError);
  }
});
