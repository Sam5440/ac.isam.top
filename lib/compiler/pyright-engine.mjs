import { createLspRpc } from './lsp-rpc.mjs';
import { pythonVersion } from './runtimes.js';

export const PYRIGHT_WORKER_URL = '/language-services/pyright-1.40.2/pyright.worker.js';

const rootUri = 'file:///workspace';
const uri = `${rootUri}/main.py`;

function initializeParams(version) {
  const runtime = /^3\.\d+(?:\.\d+)?$/.test(version) ? version : pythonVersion(version).label;
  const config = {
    pythonVersion: runtime.match(/3\.\d+/)[0],
    typeCheckingMode: 'standard',
    include: ['main.py'],
  };
  return {
    processId: null,
    locale: 'zh-cn',
    rootUri,
    workspaceFolders: [{ name: 'ac', uri: rootUri }],
    capabilities: {
      workspace: { workspaceFolders: true },
      textDocument: {
        publishDiagnostics: { versionSupport: true },
        completion: { completionItem: { snippetSupport: true } },
        hover: { contentFormat: ['markdown', 'plaintext'] },
        signatureHelp: { signatureInformation: { parameterInformation: { labelOffsetSupport: true } } },
      },
    },
    initializationOptions: {
      files: { '/workspace/main.py': '', '/workspace/pyrightconfig.json': JSON.stringify(config) },
    },
  };
}

export async function createPyright({ version, onDiagnostics, onError, signal }) {
  signal?.throwIfAborted();
  const worker = new Worker(PYRIGHT_WORKER_URL, { name: 'pyright' });
  const background = new Set();
  let currentRevision = null;
  let disposed = false;
  const rpc = createLspRpc(worker, {
    signal,
    onError(error) {
      dispose();
      onError?.(error);
    },
    onNotification(method, params) {
      if (disposed || method !== 'textDocument/publishDiagnostics' || params.uri !== uri) return;
      if (currentRevision !== null && params.version === currentRevision) {
        onDiagnostics(currentRevision, params.diagnostics);
      }
    },
  });

  function startBackground({ data }) {
    if (disposed || data?.type !== 'browser/newWorker') return;
    try {
      const child = new Worker(PYRIGHT_WORKER_URL, { name: 'pyright-analysis' });
      background.add(child);
      child.onerror = (event) => rpc.fail(new Error(event.message || 'Pyright 后台分析启动失败'));
      child.onmessageerror = () => rpc.fail(new Error('无法读取 Pyright 后台分析消息'));
      child.postMessage({
        type: 'browser/boot', mode: 'background', initialData: data.initialData, port: data.port,
      }, [data.port]);
    } catch (error) {
      rpc.fail(error);
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    signal?.removeEventListener('abort', dispose);
    worker.removeEventListener('message', startBackground);
    rpc.dispose();
    for (const child of background) child.terminate();
    background.clear();
  }

  signal?.addEventListener('abort', dispose, { once: true });
  worker.addEventListener('message', startBackground);
  try {
    worker.postMessage({ type: 'browser/boot', mode: 'foreground' });
    await rpc.request('initialize', initializeParams(version), signal, 60_000);
    rpc.notify('initialized', {});
  } catch (error) {
    dispose();
    throw error;
  }

  return {
    update({ code, revision }) {
      if (disposed || (currentRevision !== null && revision <= currentRevision)) return;
      const opened = currentRevision !== null;
      currentRevision = revision;
      const textDocument = { uri, version: revision };
      if (opened) {
        rpc.notify('textDocument/didChange', { textDocument, contentChanges: [{ text: code }] });
      } else {
        rpc.notify('textDocument/didOpen', { textDocument: { ...textDocument, languageId: 'python', text: code } });
      }
    },
    request(method, position, requestSignal) {
      return rpc.request(method, { textDocument: { uri }, position }, requestSignal);
    },
    dispose,
  };
}
