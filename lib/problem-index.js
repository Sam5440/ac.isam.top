import path from 'node:path';
import { jsonSnapshot } from './json-snapshot.mjs';

export const getIndexData = jsonSnapshot(path.join(process.cwd(), 'data', 'index.json'));
const readMetadata = jsonSnapshot(path.join(process.cwd(), 'data', 'metadata.json'));

export function getProblemSummaries() {
  const problems = getIndexData()?.problems;
  return Array.isArray(problems) ? problems : [];
}

export function getIndexMetadata() {
  const metadata = readMetadata();
  if (metadata?.schemaVersion === 2 && metadata.stats && metadata.generatedAt) return metadata;
  const index = getIndexData();
  if (!index) return null;
  return {
    schemaVersion: index.schemaVersion ?? 1,
    contentHash: index.contentHash ?? null,
    generatedAt: index.generatedAt ?? null,
    stats: index.stats ?? null,
  };
}
