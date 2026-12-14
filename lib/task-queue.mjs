export function createTaskQueue(concurrency) {
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) {
    throw new RangeError('concurrency must be a positive safe integer');
  }

  let active = 0;
  let head = null;
  let tail = null;

  async function drain() {
    active++;
    while (head) {
      const { task, resolve, reject } = head;
      head = head.next;
      if (!head) tail = null;
      try {
        resolve(await task());
      } catch (error) {
        reject(error);
      }
    }
    active--;
  }

  return (task) => {
    if (typeof task !== 'function') return Promise.reject(new TypeError('task must be a function'));
    return new Promise((resolve, reject) => {
      const entry = { task, resolve, reject, next: null };
      if (tail) tail.next = entry;
      else head = entry;
      tail = entry;
      if (active < concurrency) void drain();
    });
  };
}
