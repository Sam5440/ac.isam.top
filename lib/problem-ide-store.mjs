/**
 * 题目页常驻 IDE 注册表（纯 JS，可单测）。
 *
 * 切题时（如 /problems/atcoder/arc234_c -> arc234_d），旧页面卸载与新页面挂载
 * 之间存在极短间隔；若卸载瞬间立刻关闭右侧栏，IDE 会收回再重新滑出并重建 Monaco。
 * 通过短宽限期接管机制：切题时新页立即接管注册表，Host 不卸载、open 状态与
 * body.compiler-open 保持常驻；只有真正离开题目页且宽限期满无接管者时才释放。
 */

export function createProblemIdeStore({ releaseDelayMs = 180 } = {}) {
  let active = null; // { token, contest, problem, problemData }
  let timer = null;
  const listeners = new Set();

  const notify = () => {
    for (const fn of listeners) fn(active);
  };

  return {
    get() {
      return active;
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    register(token, payload) {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      active = { token, ...payload };
      notify();
    },
    release(token) {
      if (!active || active.token !== token) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        if (active && active.token === token) {
          active = null;
          notify();
        }
      }, releaseDelayMs);
    },
    reset() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      active = null;
      notify();
    },
  };
}

export const problemIdeStore = createProblemIdeStore();
