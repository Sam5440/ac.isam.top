import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { checkBuildTraces } from '../lib/build-trace-check.mjs';

const routes = [
  'app/page.js.nft.json',
  'app/api/home/route.js.nft.json',
  'app/api/simulator/problems/route.js.nft.json',
  'app/api/problems/route.js.nft.json',
];

function createRoot(context, schemaVersion = 2, problemFiles = []) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-trace-check-'));
  context.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'data'), { recursive: true });
  fs.writeFileSync(path.join(root, 'data', 'metadata.json'), JSON.stringify({ schemaVersion }));
  const app = path.join(root, '.next/server/app');
  fs.mkdirSync(app, { recursive: true });
  fs.writeFileSync(path.join(app, 'index.html'), '<main>home</main>');
  fs.writeFileSync(path.join(app, 'offline-manifest.json.body'), '{}');
  for (const route of routes) {
    const file = path.join(root, '.next', 'server', route);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const files = [
      'data/index.json', 'data/metadata.json',
      ...(route === routes[2] ? problemFiles : []),
    ];
    const trace = files.map((entry) => path.relative(path.dirname(file), path.join(root, entry)));
    fs.writeFileSync(file, JSON.stringify({ files: trace }));
  }
  return root;
}

test('索引 v2 的动态题目 API 只追踪摘要，不追踪逐题文件', (context) => {
  const root = createRoot(context, 2, ['data/atcoder/problems/abc1_a.json']);
  assert.deepEqual(checkBuildTraces(root), ['/api/simulator/problems: schema v2 traces 1 problem files']);
});

test('旧索引版本要求模拟赛核验路由保留按题回退文件', (context) => {
  const root = createRoot(context, 1, ['data/atcoder/problems/abc1_a.json']);
  assert.deepEqual(checkBuildTraces(root), []);
  const tracePath = path.join(root, '.next/server', routes[2]);
  fs.writeFileSync(tracePath, JSON.stringify({ files: ['data/index.json', 'data/metadata.json'] }));
  assert.deepEqual(checkBuildTraces(root), [
    '/api/simulator/problems: missing data/index.json',
    '/api/simulator/problems: missing data/metadata.json',
    '/api/simulator/problems: legacy index requires problem-file fallback',
  ]);
});

test('旧索引静态页面允许构建期题面回退依赖', (context) => {
  const root = createRoot(context, 1, ['data/atcoder/problems/abc1_a.json']);
  for (const route of routes.slice(0, 2)) {
    const tracePath = path.join(root, '.next/server', route);
    const files = [
      'data/index.json',
      'data/metadata.json',
      'data/atcoder/problems/abc1_a.json',
    ];
    fs.writeFileSync(tracePath, JSON.stringify({
      files: files.map((entry) => path.relative(path.dirname(tracePath), path.join(root, entry))),
    }));
  }
  assert.deepEqual(checkBuildTraces(root), []);
});

test('首页与首页 API 不追踪逐题文件', (context) => {
  const root = createRoot(context, 2);
  for (const route of routes.slice(0, 2)) {
    const tracePath = path.join(root, '.next/server', route);
    const files = [
      'data/index.json',
      'data/metadata.json',
      'data/atcoder/problems/abc1_a.json',
    ];
    fs.writeFileSync(tracePath, JSON.stringify({
      files: files.map((entry) => path.relative(path.dirname(tracePath), path.join(root, entry))),
    }));
  }
  assert.deepEqual(checkBuildTraces(root), [
    '/: schema v2 traces 1 problem files',
    '/api/home: schema v2 traces 1 problem files',
  ]);
});

test('首页与离线清单必须产出可部署的静态文件', (context) => {
  const root = createRoot(context);
  assert.deepEqual(checkBuildTraces(root), []);
  fs.rmSync(path.join(root, '.next/server/app/index.html'));
  assert.deepEqual(checkBuildTraces(root), ['/: missing prerendered output .next/server/app/index.html']);
});

test('缺少索引或元数据时指出动态路由构建文件追踪断裂', (context) => {
  const root = createRoot(context);
  const route = path.join(root, '.next/server/app/api/problems/route.js.nft.json');
  fs.writeFileSync(route, JSON.stringify({ files: ['data/metadata.json'] }));
  assert.deepEqual(checkBuildTraces(root), ['/api/problems: missing data/index.json', '/api/problems: missing data/metadata.json']);
  fs.rmSync(path.join(root, 'data/metadata.json'));
  assert.deepEqual(checkBuildTraces(root), ['missing or invalid data/metadata.json']);
});
