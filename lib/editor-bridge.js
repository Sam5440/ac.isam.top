import { emit } from './ide-bus.js';

let source = null;

/** 注册当前编辑器取值函数（可选同时提供当前语言）；返回注销函数。后注册者覆盖前者（同屏只有一实例）。 */
export function registerEditorSource(getCode, getLang = null, getProblemKey = null) {
  const current = { getCode, getLang, getProblemKey };
  source = current;
  emit('editor-changed');
  return () => {
    if (source !== current) return;
    source = null;
    emit('editor-changed');
  };
}

/** 当前编辑器代码（无编辑器/异常时返回空串）。 */
export function getCurrentCode(problemKey = null, { requireMatch = false } = {}) {
  try {
    const activeKey = source?.getProblemKey?.();
    if (activeKey?.startsWith('private:')) return '';
    if (requireMatch && (!problemKey || activeKey !== problemKey)) return '';
    if (problemKey && activeKey && problemKey !== activeKey) return '';
    if (problemKey && source?.getLang?.() === 'markdown') return '';
    return source?.getCode?.() ?? '';
  } catch {
    return '';
  }
}

/** 当前编辑器语言（'cpp' | 'python' | null）。 */
export function getCurrentEditorLang(problemKey = null) {
  try {
    if (problemKey && source?.getProblemKey?.() !== problemKey) return null;
    const language = source?.getLang?.();
    return language === 'cpp' || language === 'python' ? language : null;
  } catch {
    return null;
  }
}
