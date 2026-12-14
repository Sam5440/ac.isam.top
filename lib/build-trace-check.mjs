import fs from 'node:fs';
import path from 'node:path';

const ROUTES = [
  { route: '/', trace: 'app/page.js.nft.json' },
  { route: '/api/home', trace: 'app/api/home/route.js.nft.json' },
  { route: '/api/simulator/problems', trace: 'app/api/simulator/problems/route.js.nft.json' },
  { route: '/api/problems', trace: 'app/api/problems/route.js.nft.json' },
];
const PROBLEM_FILE = /^data\/[^/]+\/problems\/.+\.json$/;

export function checkBuildTraces(root = process.cwd()) {
  const traceRoot = path.join(root, '.next', 'server');
  const metadataPath = path.join(root, 'data', 'metadata.json');
  let metadata;
  try {
    metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf8'));
  } catch {
    return [`missing or invalid ${path.relative(root, metadataPath)}`];
  }
  const legacyIndex = (metadata.schemaVersion ?? 1) < 2;
  const findings = [];

  for (const { route, file } of [
    { route: '/', file: path.join(traceRoot, 'app', 'index.html') },
    { route: '/offline-manifest.json', file: path.join(traceRoot, 'app', 'offline-manifest.json.body') },
  ]) {
    if (!fs.existsSync(file)) findings.push(`${route}: missing prerendered output ${path.relative(root, file)}`);
  }

  for (const { route, trace } of ROUTES) {
    const tracePath = path.join(traceRoot, trace);
    let files;
    try {
      files = JSON.parse(fs.readFileSync(tracePath, 'utf8')).files.map((file) =>
        path.relative(root, path.resolve(path.dirname(tracePath), file)).replaceAll('\\', '/'),
      );
    } catch {
      findings.push(`${route}: missing or invalid ${path.relative(root, tracePath)}`);
      continue;
    }
    const problemFiles = files.filter((file) => PROBLEM_FILE.test(file));
    if (!files.includes('data/index.json')) findings.push(`${route}: missing data/index.json`);
    if (!files.includes('data/metadata.json')) findings.push(`${route}: missing data/metadata.json`);
    if (legacyIndex && route === '/api/simulator/problems') {
      if (!problemFiles.length) findings.push(`${route}: legacy index requires problem-file fallback`);
    } else if (!legacyIndex && problemFiles.length) {
      findings.push(`${route}: schema v2 traces ${problemFiles.length} problem files`);
    }
  }
  return findings;
}

export function printBuildTraceCheck(root = process.cwd()) {
  const findings = checkBuildTraces(root);
  if (findings.length) {
    console.error(`[check-build-traces] failed:\n- ${findings.join('\n- ')}`);
    return false;
  }
  console.log(`[check-build-traces] ${ROUTES.length} route traces verified`);
  return true;
}
