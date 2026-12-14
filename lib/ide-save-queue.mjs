export function createSaveQueue(write) {
  const pending = new Map();

  function save(path, content) {
    const previous = pending.get(path);
    if (previous?.content === content) return previous.task;
    const ready = previous ? previous.task.catch(() => {}) : Promise.resolve();
    const task = ready.then(() => write(path, content)).finally(() => {
      if (pending.get(path)?.task === task) pending.delete(path);
    });
    pending.set(path, { content, task });
    return task;
  }

  function flush(path, content, saved) {
    if (!pending.has(path) && saved === content) return;
    return save(path, content);
  }

  return { save, flush, pendingFor: (path) => pending.get(path)?.task };
}
