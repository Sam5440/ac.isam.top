export function editorDiagnostics(items, source) {
  const diagnostics = [];
  for (const item of items ?? []) {
    const { start, end } = item.range ?? {};
    if (!start || !end || !item.message) continue;
    const line = start.line + 1;
    const col = start.character;
    const endCol = end.line === start.line ? Math.max(col + 1, end.character) : end.character;
    diagnostics.push({
      line, col, endLine: end.line + 1, endCol, source,
      severity: item.severity === 2 ? 'warning' : item.severity >= 3 ? 'info' : 'error',
      message: item.message,
    });
  }
  return diagnostics;
}

export function createLagDetector() {
  const stalls = [];
  return (time, delay) => {
    if (delay < 180 || delay > 3000) return false;
    while (stalls.length && time - stalls[0] > 20000) stalls.shift();
    if (stalls.length && time - stalls.at(-1) < 350) return false;
    stalls.push(time);
    return stalls.length === 3;
  };
}

export function createLanguageService({ create, version, source, onDiagnostics, onState, idleMs = 300000 }) {
  let current = null;
  let session = null;
  let revision = 0;
  let debounce;
  let idle;
  let suspended = false;
  const pending = new Set();

  function stopRequests() {
    for (const controller of pending) controller.abort();
    pending.clear();
  }

  function release() {
    clearTimeout(debounce);
    clearTimeout(idle);
    stopRequests();
    const old = session;
    session = null;
    if (!old) return;
    clearTimeout(old.timeout);
    old.controller.abort();
    old.engine?.dispose();
  }

  function fail(owner) {
    if (owner !== session) return;
    release();
    onState('unavailable');
  }

  function touch() {
    clearTimeout(idle);
    idle = setTimeout(() => {
      release();
      onState('idle');
    }, idleMs);
  }

  function sync(owner) {
    if (owner !== session || !current || suspended || !owner.engine || owner.sent === revision) return;
    owner.sent = revision;
    clearTimeout(owner.timeout);
    owner.timeout = setTimeout(() => fail(owner), 30000);
    try {
      Promise.resolve(owner.engine.update({ code: current.code, revision })).catch(() => fail(owner));
    } catch {
      fail(owner);
    }
  }

  function start() {
    touch();
    if (session) {
      sync(session);
      return session;
    }
    const owner = { controller: new AbortController(), sent: 0 };
    session = owner;
    onState('loading');
    owner.timeout = setTimeout(() => fail(owner), 45000);
    owner.ready = Promise.resolve().then(() => create({
      version,
      signal: owner.controller.signal,
      onError: () => fail(owner),
      onDiagnostics: (received, items) => {
        if (owner !== session || suspended || received !== revision || owner.sent !== revision) return;
        clearTimeout(owner.timeout);
        onDiagnostics(current, editorDiagnostics(items, source));
      },
    })).then((engine) => {
      if (owner !== session) return engine.dispose();
      clearTimeout(owner.timeout);
      owner.engine = engine;
      onState('ready');
      sync(owner);
    }).catch(() => fail(owner));
    return owner;
  }

  function edit(snapshot, paused = false, delay = 400) {
    clearTimeout(debounce);
    if (snapshot !== current || paused !== suspended) {
      stopRequests();
      revision++;
      current = snapshot;
      suspended = paused;
      if (session?.engine) clearTimeout(session.timeout);
    }
    if (!suspended && current) debounce = setTimeout(start, delay);
  }

  async function request(method, code, position, token) {
    if (!current || suspended || current.code !== code || token?.isCancellationRequested) return null;
    clearTimeout(debounce);
    const wanted = revision;
    const owner = start();
    if (!owner) return null;
    const controller = new AbortController();
    pending.add(controller);
    const { signal } = controller;
    const subscription = token?.onCancellationRequested?.(() => controller.abort());
    let timeout;
    const limit = () => setTimeout(() => controller.abort(), 2500);
    if (method !== 'textDocument/completion') timeout = limit();
    const cancelled = new Promise((resolve) => signal.addEventListener('abort', () => resolve(null), { once: true }));
    const valid = () => owner === session && wanted === revision && !suspended && !signal.aborted;
    try {
      await Promise.race([owner.ready, cancelled]);
      if (!valid() || !owner.engine) return null;
      timeout ??= limit();
      const cursor = { line: position.lineNumber - 1, character: position.column - 1 };
      const response = await Promise.race([owner.engine.request(method, cursor, signal), cancelled]);
      return valid() ? response : null;
    } catch {
      return null;
    } finally {
      pending.delete(controller);
      clearTimeout(timeout);
      subscription?.dispose();
    }
  }

  function dispose() {
    release();
    current = null;
    revision++;
  }

  return { edit, request, dispose };
}
