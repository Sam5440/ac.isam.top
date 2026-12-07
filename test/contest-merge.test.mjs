import test from 'node:test';
import assert from 'node:assert/strict';

import { mergeContestLists } from '../scripts/lib/contest-merge.mjs';

test('mergeContestLists: 内存里的空 problems 不会抹掉磁盘上已发现的题号', () => {
  // 事故复现：长跑进程内存快照里 104633 还是 problems: []（启动时读到的旧值），
  // 附件模式分片已把 14 题写进磁盘。直接整表覆盖会让这 14 题从索引里消失。
  const memory = [{ id: 104633, problems: [], gymStatus: 'ok' }];
  const disk = [{ id: 104633, problems: ['104633a', '104633b', '104633c'], gymStatus: 'finished' }];
  const merged = mergeContestLists(memory, disk);
  assert.deepEqual(merged[0].problems, ['104633a', '104633b', '104633c']);
  assert.equal(merged[0].gymStatus, 'ok', '其余字段以内存为准');
});

test('mergeContestLists: 题号取并集并做数字感知排序', () => {
  const memory = [{ id: 1, problems: ['1b', '1aa', '1a'] }];
  const disk = [{ id: 1, problems: ['1a', '1c', '1a10', '1a9'] }];
  const merged = mergeContestLists(memory, disk);
  assert.deepEqual(merged[0].problems, ['1a', '1a9', '1a10', '1aa', '1b', '1c']);
});

test('mergeContestLists: 磁盘独有的场次原样保留（别的进程新发现）', () => {
  const memory = [{ id: 1, problems: ['1a'] }];
  const disk = [
    { id: 1, problems: ['1a'] },
    { id: 2, problems: ['2a', '2b'], title: '新发现' },
  ];
  const merged = mergeContestLists(memory, disk);
  assert.equal(merged.length, 2);
  const two = merged.find((c) => c.id === 2);
  assert.deepEqual(two.problems, ['2a', '2b']);
  assert.equal(two.title, '新发现');
});

test('mergeContestLists: 内存独有的场次保留，不因磁盘没读到而丢', () => {
  const memory = [{ id: 9, problems: ['9a'] }];
  const disk = [{ id: 1, problems: ['1a'] }];
  const merged = mergeContestLists(memory, disk);
  assert.deepEqual(
    merged.map((c) => c.id).sort((a, b) => a - b),
    [1, 9],
  );
});

test('mergeContestLists: 两侧都空 problems 时保持空（不凭空造题）', () => {
  const merged = mergeContestLists([{ id: 3, problems: [] }], [{ id: 3, problems: [] }]);
  assert.deepEqual(merged[0].problems, []);
});

test('mergeContestLists: problems 缺失（undefined）按空处理', () => {
  const merged = mergeContestLists([{ id: 4 }], [{ id: 4, problems: ['4a'] }]);
  assert.deepEqual(merged[0].problems, ['4a']);
});

test('mergeContestLists: 不修改入参', () => {
  const memory = [{ id: 1, problems: ['1b'] }];
  const disk = [{ id: 1, problems: ['1a'] }];
  mergeContestLists(memory, disk);
  assert.deepEqual(memory[0].problems, ['1b']);
  assert.deepEqual(disk[0].problems, ['1a']);
});

test('mergeContestLists: 非数组输入安全返回', () => {
  assert.deepEqual(mergeContestLists(null, null), []);
  assert.deepEqual(mergeContestLists(undefined, [{ id: 1, problems: ['1a'] }]).length, 1);
});
