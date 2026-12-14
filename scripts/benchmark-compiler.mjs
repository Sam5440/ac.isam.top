import { execFileSync } from 'node:child_process';
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';

const { values } = parseArgs({ options: {
  baseline: { type: 'string', default: '54f31479f' },
  rounds: { type: 'string', default: '3' },
  iterations: { type: 'string', default: '5' },
  only: { type: 'string', default: 'all' },
  json: { type: 'boolean' },
  help: { type: 'boolean' },
} });
if (values.help) {
  console.log('node scripts/benchmark-compiler.mjs [--baseline 54f31479f] [--rounds 3] [--iterations 5] [--only all|baseline|current] [--json]');
  process.exit(0);
}
const rounds = Number(values.rounds);
const iterations = Number(values.iterations);
if (![rounds, iterations].every((count) => Number.isSafeInteger(count) && count > 0)) throw new Error('轮数及循环次数必须是正整数');
if (!['all', 'baseline', 'current'].includes(values.only)) throw new Error('--only 可选 all、baseline 或 current');

const root = new URL('../', import.meta.url);
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
const baseline = values.only === 'current' ? null : git('rev-parse', '--verify', '--end-of-options', `${values.baseline}^{commit}`).trim();
const runtime = JSON.parse(readFileSync(new URL('public/compiler/manifest.json', root), 'utf8'));
const assets = new Map(['clang22', 'clang22-noeh', 'lld22', 'lld22-noeh', 'sysroot22.tar', 'memfs', 'manifest.json'].map((name) => {
  const file = new URL(`public/compiler/${name}`, root);
  return [`/compiler/${name}`, { file, size: statSync(file).size }];
}));

function loadScripts(commit) {
  const routes = ['/lib/compiler/cpp-client.js', '/lib/compiler/worker-client.js', '/lib/task-scheduler.mjs',
    '/compiler-js/cpp-worker.js', '/compiler-js/bridge.js', '/compiler-js/shared.js'];
  return new Map(routes.map((route) => {
    const relative = route.startsWith('/compiler-js/') ? `public${route}` : route.slice(1);
    return [route, commit ? git('show', `${commit}:${relative}`) : readFileSync(new URL(relative, root))];
  }));
}

const configurations = [];
if (baseline) configurations.push({ label: 'baseline-O2', scripts: loadScripts(baseline), optimization: 'O2', current: false });
if (values.only !== 'baseline') {
  const scripts = loadScripts();
  for (const optimization of ['O0', 'O2']) configurations.push({ label: `current-${optimization}`, scripts, optimization, current: true });
}

let scripts;
const server = createServer((request, response) => {
  const { pathname } = new URL(request.url, 'http://localhost');
  response.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  response.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
  response.setHeader('Cache-Control', 'no-store');
  if (pathname === '/') return response.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><title>Compiler benchmark</title>');
  if (scripts.has(pathname)) return response.writeHead(200, { 'Content-Type': 'application/javascript' }).end(scripts.get(pathname));
  const asset = assets.get(pathname);
  if (!asset) return response.writeHead(404).end();
  const type = pathname.endsWith('.json') ? 'application/json' : pathname.endsWith('.tar') ? 'application/octet-stream' : 'application/wasm';
  response.writeHead(200, { 'Content-Type': type, 'Content-Length': asset.size });
  createReadStream(asset.file).pipe(response);
});

async function benchmark({ phase, current, optimization, iterations }) {
  const { CppClient } = await import('/lib/compiler/cpp-client.js');
  const program = (delta) => `#include <bits/stdc++.h>
using namespace std;
int runs;
int main() {
    ios::sync_with_stdio(false); cin.tie(nullptr);
    int count; cin >> count;
    vector<int> data(count);
    for (int &value : data) cin >> value;
    sort(data.begin(), data.end());
#ifdef __OPTIMIZE__
    cout << "opt ";
#else
    cout << "debug ";
#endif
    cout << data.back() + ${delta} << ' ' << ++runs << '\\n';
}`;
  const options = (delta) => ({ std: 'c++20', optimization, source: program(delta) });
  const measurements = [];
  const terminal = new CppClient();
  const samples = new CppClient();
  async function measure(scenario, client, delta, inputs, expectedHit = false, backgroundMs = 0) {
    const request = options(delta);
    const stdins = inputs.map((value) => `4\n-5 1 ${value} 0\n`);
    const start = performance.now();
    const output = inputs.length === 1 ? await client.run({ ...request, stdin: stdins[0] }) : await client.runCases({ ...request, stdins });
    const totalMs = performance.now() - start;
    const results = output.results ?? [output];
    if (results.length !== inputs.length) throw new Error(`${scenario} 样例数量不匹配`);
    for (const [index, item] of results.entries()) {
      const expected = `${optimization === 'O0' ? 'debug' : 'opt'} ${inputs[index] + delta} 1`;
      if (item.stdout.trim() !== expected || item.trap || item.exitCode !== 0 || item.overtime) {
        throw new Error(`${scenario} 期望 ${expected}，实际 ${JSON.stringify(item)}`);
      }
    }
    const { compileMs, linkMs, moduleMs, runMs, pch, cacheHit = false } = output.timings;
    if (cacheHit !== (current && expectedHit)) throw new Error(`${scenario} 编译缓存状态异常 ${JSON.stringify(output.timings)}`);
    if (current && phase === 'reopen' && !pch?.restored) throw new Error(`重启未恢复 PCH ${JSON.stringify(output.timings)}`);
    const pchMs = pch?.builtNow ? pch.buildMs : pch?.restored ? pch.restoreMs : 0;
    measurements.push({ scenario, totalMs, pchMs, compileMs, linkMs, moduleMs, runMs, backgroundMs, cacheHit, pch });
  }
  try {
    if (phase === 'reopen') {
      await measure('reopen', terminal, iterations + 5, [19]);
    } else if (phase === 'prepare') {
      for (const predict of [false, true]) {
        const delta = predict ? 2 : 1;
        const start = performance.now();
        await terminal.prepare({ ...options(delta), predict });
        await measure(predict ? 'predicted' : 'prewarmed', terminal, delta, [17], predict, performance.now() - start);
      }
    } else {
      await measure('cold', terminal, 0, [11]);
      for (let index = 0; index < iterations; index++) {
        await measure('continuousEdit', terminal, index + 1, [21]);
      }
      for (let index = 0; index < iterations; index++) {
        const previous = iterations + index;
        await measure('newInput', terminal, previous, [12 + index], true);
        await measure('edit', terminal, previous + 1, [21]);
        await measure('batch', terminal, previous + 1, [5, 9, 13], true);
      }
      await measure('crossWorker', samples, iterations * 2, [7, 8, 15], true);
    }
    return measurements;
  } finally {
    terminal.dispose();
    samples.dispose();
  }
}

const browser = await chromium.launch();
const records = [];
try {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  for (let round = 0; round < rounds; round++) {
    for (let offset = 0; offset < configurations.length; offset++) {
      const config = configurations[(round + offset) % configurations.length];
      scripts = config.scripts;
      for (const phases of config.current ? [['main', 'reopen'], ['prepare']] : [['main', 'reopen']]) {
        const context = await browser.newContext({ serviceWorkers: 'block' });
        try {
          for (const phase of phases) {
            const page = await context.newPage();
            await page.goto(`http://127.0.0.1:${server.address().port}`);
            const runs = await page.evaluate(benchmark, { phase, current: config.current, optimization: config.optimization, iterations });
            for (const run of runs) records.push({ config: config.label, round: round + 1, ...run });
            await page.close();
          }
        } finally {
          await context.close();
        }
      }
      console.error(`完成 ${round + 1}/${rounds} ${config.label}`);
    }
  }
} finally {
  await browser.close();
  server.close();
}

function median(numbers) {
  numbers.sort((left, right) => left - right);
  return Number(((numbers[Math.floor((numbers.length - 1) / 2)] + numbers[Math.floor(numbers.length / 2)]) / 2).toFixed(2));
}

const summary = [];
for (const { label } of configurations) {
  const groups = Map.groupBy(records.filter((record) => record.config === label), (record) => record.scenario);
  for (const [scenario, group] of groups) {
    const row = { config: label, scenario, count: group.length };
    for (const key of ['totalMs', 'pchMs', 'compileMs', 'linkMs', 'moduleMs', 'runMs', 'backgroundMs']) row[key] = median(group.map((entry) => entry[key]));
    row.hits = group.filter((entry) => entry.cacheHit).length;
    row.restored = group.filter((entry) => entry.pch?.restored).length;
    summary.push(row);
  }
}
const environment = { baseline, chromium: browser.version(), revision: chromium.executablePath().match(/chromium-\d+/)?.[0], clang: runtime.clangVersion, rounds, iterations };
if (values.json) console.log(JSON.stringify({ environment, summary, records }, null, 2));
else {
  console.log(environment);
  console.table(summary);
  console.log('单位 ms，中位数。totalMs 从 CppClient 发起请求到收到结果，包含 Worker 初始化和执行，不含 UI。backgroundMs 为点击前的预热或预测耗时，预测使用已预热的 Worker。');
}
