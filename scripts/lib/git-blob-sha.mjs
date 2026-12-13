import { createHash } from 'node:crypto';
import { createReadStream, statSync } from 'node:fs';

export async function gitBlobSha(file) {
  const size = statSync(file).size;
  const hash = createHash('sha1').update(`blob ${size}\0`);
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
