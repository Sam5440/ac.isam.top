import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { CLANGD_BASE } from '../lib/compiler/clangd-engine.mjs';

const target = new URL(`../public${CLANGD_BASE}`, import.meta.url);
const assets = new URL('../assets/', import.meta.resolve('@algoproclub/clangd-wasm'));
const glue = await readFile(new URL('clangd-runtime.mjs', assets), 'utf8');
const checksum = createHash('sha256').update(glue).digest('hex');
const start = glue.indexOf('if(!Module["expectedDataFileDownloads"])');
const end = glue.indexOf('var thisProgram=');
if (checksum !== '07e2acff61ac7ef1b45cca5840446024a0eaaae9ddf7a223796edbf6d21ceda5' || start < 0 || end <= start) {
  throw new Error('clangd 运行时已变更，需重新核对 Emscripten GNU 头文件预加载段并更新资源版本');
}
const notice = '/*! AC 题库 modified @algoproclub/clangd-wasm 0.2.0 to remove the GNU header preload. See THIRD-PARTY-NOTICES.txt. */';
const withoutGnuHeaders = `${notice}\n${glue.slice(0, start)}${glue.slice(end)}`;
await mkdir(target, { recursive: true });
await Promise.all([
  copyFile(new URL('clangd.wasm', assets), new URL('clangd.wasm', target)),
  copyFile(new URL('../public/licenses/clangd-wasm.txt', import.meta.url), new URL('THIRD-PARTY-NOTICES.txt', target)),
  writeFile(new URL('clangd-runtime.mjs', target), withoutGnuHeaders),
  copyFile(new URL('../lib/compiler/clangd-worker.mjs', import.meta.url), new URL('worker.mjs', target)),
]);
console.log(`已准备 ${CLANGD_BASE}，复用本地 WASI sysroot`);
