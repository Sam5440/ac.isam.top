import createRuntime from './clangd-runtime.mjs';

const messages = [];
let waiting;
self.onmessage = ({ data }) => {
  const serialized = JSON.stringify(data);
  if (waiting) {
    waiting(serialized);
    waiting = null;
  } else {
    messages.push(serialized);
  }
};
self.__algoproClangdReceiveMessage = () => messages.length
  ? messages.shift()
  : new Promise((resolve) => { waiting = resolve; });
self.__algoproClangdPostMessage = (message) => self.postMessage(JSON.parse(message));
self.__algoproClangdWakeMessageLoop = () => waiting?.(null);

async function loadSysroot() {
  const url = '/compiler/sysroot22.tar';
  const cached = await self.caches?.match(url).catch(() => null);
  const response = cached ?? await fetch(url);
  if (!response.ok) throw new Error(`加载 WASI 头文件失败，HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

function mountHeaders(filesystem, bytes) {
  const decoder = new TextDecoder();
  const field = (start, length) => decoder.decode(bytes.subarray(start, start + length)).split('\0', 1)[0];
  for (let offset = 0; offset + 512 <= bytes.length && bytes[offset];) {
    const path = field(offset, 100);
    const size = Number.parseInt(field(offset + 124, 12), 8);
    const start = offset + 512;
    if (!Number.isFinite(size) || size < 0 || start + size > bytes.length) throw new Error('WASI 头文件包损坏');
    if (/^(include|lib\/clang\/22\/include)\//.test(path) && !path.includes('..') && bytes[offset + 156] === 48) {
      filesystem.mkdirTree('/' + path.slice(0, path.lastIndexOf('/')));
      filesystem.writeFile('/' + path, bytes.subarray(start, start + size));
    }
    offset = start + Math.ceil(size / 512) * 512;
  }
  if (!filesystem.analyzePath('/include/wasm32-wasip1/noeh/c++/v1/bits/stdc++.h').exists) {
    throw new Error('WASI 头文件包缺少 bits/stdc++.h');
  }
}

async function loadRuntime() {
  const [runtime, sysroot] = await Promise.all([
    createRuntime({ locateFile: () => new URL('./clangd.wasm', import.meta.url).href, printErr() {} }),
    loadSysroot(),
  ]);
  mountHeaders(runtime.FS, sysroot);
  runtime.FS.symlink('/lib/clang/22', '/lib/clang/23');
  runtime.FS.mkdirTree('/workspace');
  runtime.FS.mkdirTree('/assets');
  runtime.FS.writeFile('/assets/system.index', '');
  return runtime;
}

async function start() {
  const runtime = await loadRuntime();
  const status = await runtime.ccall('clangd_wasm_run', 'number', [], [], { async: true });
  throw new Error(`clangd 已退出，状态码 ${status}`);
}

start().catch((error) => {
  self.postMessage({ jsonrpc: '2.0', method: 'clangd/failure', params: { message: String(error) } });
});
