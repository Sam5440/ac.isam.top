import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PYRIGHT_WORKER_URL } from '../lib/compiler/pyright-engine.mjs';

const manifest = createRequire(import.meta.url).resolve('browser-basedpyright/package.json');
const { version } = JSON.parse(await readFile(manifest, 'utf8'));
const source = dirname(manifest);
if (PYRIGHT_WORKER_URL !== `/language-services/pyright-${version}/pyright.worker.js`) {
  throw new Error(`BasedPyright ${version} 与客户端资源路径不匹配，请更新 PYRIGHT_WORKER_URL`);
}
const target = fileURLToPath(new URL(`../public/language-services/pyright-${version}/`, import.meta.url));

await mkdir(target, { recursive: true });
await Promise.all([
  copyFile(join(source, 'dist', 'pyright.worker.js'), join(target, 'pyright.worker.js')),
  copyFile(join(source, 'LICENSE.txt'), join(target, 'LICENSE.txt')),
]);
console.log(`已准备 BasedPyright ${version} 和内置 typeshed`);
