import { createLspRpc } from './lsp-rpc.mjs';

export const CLANGD_BASE = '/language-services/clangd-0.2.0-r1/';
export const CLANGD_WORKER_URL = `${CLANGD_BASE}worker.mjs`;
export const CLANGD_ASSETS = [
  CLANGD_WORKER_URL,
  `${CLANGD_BASE}clangd-runtime.mjs`,
  `${CLANGD_BASE}clangd.wasm`,
  '/compiler/sysroot22.tar',
];

const path = '/workspace/main.cpp';
const uri = `file://${path}`;
const capabilities = {
  general: { positionEncodings: ['utf-16'] },
  textDocument: {
    publishDiagnostics: { versionSupport: true, relatedInformation: true },
    completion: { completionItem: { snippetSupport: true } },
    hover: { contentFormat: ['markdown', 'plaintext'] },
    signatureHelp: {
      signatureInformation: {
        activeParameterSupport: true,
        documentationFormat: ['markdown', 'plaintext'],
        parameterInformation: { labelOffsetSupport: true },
      },
    },
  },
};

function compilerSettings(version, optimization) {
  const standard = /^c\+\+(11|14|17|20|23|26)$/.test(version) ? version : 'c++20';
  const level = optimization === 'O1' || optimization === 'O2' ? optimization : 'O0';
  const compilationCommand = [
    'clang++', '--target=wasm32-wasip1', '--sysroot=/', '-nostdinc',
    '-isystem', '/include/wasm32-wasip1/noeh/c++/v1',
    '-isystem', '/include/wasm32-wasip1', '-isystem', '/include',
    '-isystem', '/lib/clang/22/include', '-fno-exceptions', `-${level}`,
    `-std=${standard}`, '-ferror-limit=100', path,
  ];
  return { compilationDatabaseChanges: { [path]: { workingDirectory: '/workspace', compilationCommand } } };
}

export async function createClangd({ version, optimization, onDiagnostics, onError, signal }) {
  signal?.throwIfAborted();
  if (typeof globalThis.WebAssembly?.Suspending !== 'function' || typeof globalThis.WebAssembly?.promising !== 'function') {
    throw new Error('当前浏览器不支持 clangd 所需的 WebAssembly JSPI');
  }
  const worker = new Worker(CLANGD_WORKER_URL, { type: 'module', name: 'clangd' });
  let current = null;
  const rpc = createLspRpc(worker, {
    signal,
    onError,
    onNotification(method, params) {
      if (method === 'clangd/failure') rpc.fail(new Error(params.message));
      if (method !== 'textDocument/publishDiagnostics' || params.uri !== uri) return;
      if (current && params.version === current.sent) {
        current.diagnostics = params.diagnostics;
        onDiagnostics(current.revision, current.diagnostics);
      }
    },
  });
  try {
    await rpc.request('initialize', { processId: null, rootUri: 'file:///workspace', capabilities }, signal, 45000);
    rpc.notify('initialized', {});
    rpc.notify('workspace/didChangeConfiguration', { settings: compilerSettings(version, optimization) });
  } catch (error) {
    rpc.dispose();
    throw error;
  }

  return {
    update({ code, revision }) {
      if (current && revision <= current.revision) return;
      if (current && current.code === code) {
        current.revision = revision;
        if (current.diagnostics) onDiagnostics(revision, current.diagnostics);
        return;
      }
      const opening = current === null;
      current = { code, revision, sent: revision };
      const textDocument = { uri, version: revision };
      if (opening) {
        rpc.notify('textDocument/didOpen', { textDocument: { ...textDocument, languageId: 'cpp', text: code } });
      } else {
        rpc.notify('textDocument/didChange', { textDocument, contentChanges: [{ text: code }], wantDiagnostics: true });
      }
    },
    request(method, position, requestSignal) {
      return rpc.request(method, { textDocument: { uri }, position }, requestSignal);
    },
    dispose() {
      current = null;
      rpc.dispose();
    },
  };
}
