import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  DEFAULT_FLOOR,
  HISTORY_STATE_PATH,
  mergeRefetchedProblem,
  mergeState,
  normalizeState,
  planContest,
  readHistoryState,
  writeHistoryState,
} from '../scripts/lib/nowcoder-state.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'nc-state-'));

test('normalizeState: 空/脏输入都归成完整结构（缺失走默认值）', () => {
  const s = normalizeState(null);
  assert.equal(s.listNextPage, 1);
  assert.equal(s.lastPage, null);
  assert.equal(s.nextId, null);
  assert.equal(s.floor, DEFAULT_FLOOR);
  assert.equal(s.stats.scannedPages, 0);
  assert.equal(s.stats.savedStatements, 0);

  const dirty = normalizeState({
    listNextPage: '0',
    lastPage: 'abc',
    nextId: '143000',
    floor: 'oops',
    idScanned: -5,
    stats: { scannedPages: '7', contests: 1424, savedStatements: null },
  });
  assert.equal(dirty.listNextPage, 1, '页码小于 1 收敛到 1');
  assert.equal(dirty.lastPage, null, '非法页数不瞎写');
  assert.equal(dirty.nextId, 143000);
  assert.equal(dirty.floor, DEFAULT_FLOOR);
  assert.equal(dirty.idScanned, 0, '负计数收敛到 0');
  assert.equal(dirty.stats.scannedPages, 7);
  assert.equal(dirty.stats.contests, 1424);
  assert.equal(dirty.stats.savedStatements, 0);
  // 旧字段名 lastSavedContest 读进来时映射到 lastListOkContest（只读兼容，不再回写）
  const legacy = normalizeState({ stats: { lastSavedContest: '145137' } });
  assert.equal(legacy.stats.lastListOkContest, '145137');
  assert.equal('lastSavedContest' in legacy.stats, false);
});

test('mergeState: 普通字段覆盖、null 不动、stats 逐字段合并', () => {
  const prev = normalizeState({ listNextPage: 3, lastPage: 46, stats: { scannedPages: 10, savedStatements: 500 } });
  const next = mergeState(prev, {
    listNextPage: 4,
    lastPage: null,
    stats: { savedStatements: 600, lastListOkContest: '143199' },
  });
  assert.equal(next.listNextPage, 4);
  assert.equal(next.lastPage, 46, 'null 视为不动');
  assert.equal(next.stats.savedStatements, 600);
  assert.equal(next.stats.scannedPages, 10, '未提及的统计保留');
  assert.equal(next.stats.lastListOkContest, '143199');
});

test('readHistoryState: 优先仓库文件，缺失时迁移一次 .cache/scan.json', () => {
  const dir = tmp();
  const statePath = path.join(dir, 'history-state.json');
  const legacyPath = path.join(dir, 'scan.json');

  // 1) 两者都没有 → 默认值，不写盘
  const none = readHistoryState({ statePath, legacyPath });
  assert.equal(none.source, 'default');
  assert.equal(none.migrated, false);
  assert.equal(fs.existsSync(statePath), false);

  // 2) 只有旧 .cache/scan.json → 迁移并落盘，source=legacy-cache
  fs.writeFileSync(legacyPath, JSON.stringify({ listNextPage: 12, lastPage: 46, nextId: 140000 }));
  const migrated = readHistoryState({ statePath, legacyPath });
  assert.equal(migrated.source, 'legacy-cache');
  assert.equal(migrated.migrated, true);
  assert.equal(migrated.state.listNextPage, 12);
  assert.equal(migrated.state.nextId, 140000);
  assert.ok(fs.existsSync(statePath), '迁移后仓库文件必须存在');

  // 3) 之后以仓库文件为准（旧文件不再影响，哪怕它更「新」）
  fs.writeFileSync(legacyPath, JSON.stringify({ listNextPage: 1 }));
  const fromData = readHistoryState({ statePath, legacyPath });
  assert.equal(fromData.source, 'data');
  assert.equal(fromData.state.listNextPage, 12);
});

test('writeHistoryState: 读-合并-原子写，断点续跑读回一致', () => {
  const dir = tmp();
  const statePath = path.join(dir, 'history-state.json');

  writeHistoryState({ listNextPage: 2, lastPage: 46, stats: { scannedPages: 2 } }, { statePath });
  writeHistoryState({ listNextPage: 3, stats: { scannedPages: 4, savedStatements: 100 } }, { statePath });

  const a = readHistoryState({ statePath }).state;
  assert.equal(a.listNextPage, 3);
  assert.equal(a.stats.scannedPages, 4);
  assert.equal(a.stats.savedStatements, 100);
  assert.ok(a.updatedAt, '每次写入都刷新 updatedAt');

  // 幂等：同样的补丁再写一次，游标不漂移
  writeHistoryState({ listNextPage: 3 }, { statePath });
  const b = readHistoryState({ statePath }).state;
  assert.equal(b.listNextPage, a.listNextPage);
  assert.equal(b.stats.scannedPages, a.stats.scannedPages);

  // 文件本身是合法 JSON 且体积很小（要求「小体积状态」）
  const raw = fs.readFileSync(statePath, 'utf8');
  assert.doesNotThrow(() => JSON.parse(raw));
  assert.ok(Buffer.byteLength(raw) < 1024, `状态文件应 < 1KB，实际 ${Buffer.byteLength(raw)}B`);
});

test('HISTORY_STATE_PATH 指向仓库内 data/nowcoder/history-state.json', () => {
  assert.equal(
    path.relative(process.cwd(), HISTORY_STATE_PATH),
    path.join('data', 'nowcoder', 'history-state.json'),
  );
});

test('planContest: 整场已完整时 0 请求（不依懒 lists.json 缓存）', () => {
  const done = new Set(['a', 'b']);
  const isComplete = (pid) => done.has(pid);

  // 题单里的题全部入库：无论有没有题单缓存，都不该再发请求
  assert.equal(planContest({ problems: ['a', 'b'], isComplete, hasFreshList: false }), 'complete');
  assert.equal(planContest({ problems: ['a', 'b'], isComplete, hasFreshList: true }), 'complete');

  // 有缺题：缓存新鲜就直接用，否则先取题单
  assert.equal(planContest({ problems: ['a', 'c'], isComplete, hasFreshList: true }), 'use-list');
  assert.equal(planContest({ problems: ['a', 'c'], isComplete, hasFreshList: false }), 'fetch-list');

  // 空题单（课程习题集）不请求
  assert.equal(planContest({ problems: [], isComplete, hasFreshList: false }), 'empty');
  assert.equal(planContest({ problems: null, isComplete, hasFreshList: true }), 'empty');
});

test('mergeRefetchedProblem: 重抓只换题面，已有机器译文原样保留', () => {
  const prev = {
    id: 'nc140734pa',
    platform: 'nowcoder',
    statementMd: 'old',
    statementZhMd: '旧的中文译文',
    titleZh: '跨越鸿沟 2',
    translateModel: 'auto/gpt-6.1-sol',
    translatedAt: '2026-12-06T18:07:09.649Z',
  };
  const next = {
    id: 'nc140734pa',
    platform: 'nowcoder',
    statementMd: 'new',
    statementZhMd: null,
    titleZh: null,
  };
  const merged = mergeRefetchedProblem(prev, next);
  assert.equal(merged.statementMd, 'new', '题面用新抓的');
  assert.equal(merged.statementZhMd, '旧的中文译文');
  assert.equal(merged.titleZh, '跨越鸿沟 2');
  assert.equal(merged.translateModel, 'auto/gpt-6.1-sol');
  assert.equal(merged.translatedAt, '2026-12-06T18:07:09.649Z');

  // 旧记录没译文 → 原样返回新结果（英文题交给翻译队列）
  assert.deepEqual(mergeRefetchedProblem({ statementZhMd: null }, next), next);
  // 新结果自带译文（中文题 原文=译文）→ 不覆盖
  const zhNext = { ...next, statementZhMd: '新原文' };
  assert.equal(mergeRefetchedProblem(prev, zhNext).statementZhMd, '新原文');
  // 没有任何旧记录
  assert.deepEqual(mergeRefetchedProblem(null, next), next);
});
