import fs from 'node:fs';

export function jsonSnapshot(file) {
  let cached;
  return () => {
    try {
      const { mtimeMs, size } = fs.statSync(file);
      if (cached && cached.mtimeMs === mtimeMs && cached.size === size) return cached.value;
      const value = JSON.parse(fs.readFileSync(file, 'utf8'));
      cached = { mtimeMs, size, value };
      return value;
    } catch {
      cached = undefined;
      return null;
    }
  };
}
