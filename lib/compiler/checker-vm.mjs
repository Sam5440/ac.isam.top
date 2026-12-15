import variant from '@jitl/quickjs-wasmfile-release-sync';
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core';

let engine;

export async function checkSampleDetailed(source, input, expected, actual, budget = 3000) {
  if (typeof source !== 'string' || source.length > 32768 || !/^function check\s*\(\s*input\s*,\s*expected\s*,\s*actual\s*\)\s*\{[\s\S]+\}$/.test(source)) {
    throw new Error('检验程序格式错误');
  }
  const parameters = [input, expected, actual];
  if (parameters.some(text => typeof text !== 'string' || text.length > 1048576)) throw new Error('样例过大或格式错误');
  engine ??= newQuickJSWASMModuleFromVariant(variant);
  const runtime = (await engine).newRuntime();
  runtime.setMemoryLimit(32 * 1024 * 1024);
  runtime.setMaxStackSize(512 * 1024);
  const deadline = Date.now() + budget;
  runtime.setInterruptHandler(() => Date.now() >= deadline);
  try {
    const context = runtime.newContext();
    try {
      const args = parameters.map(text => JSON.stringify(text)).join(',');
      const result = context.evalCode(`"use strict"; (${source})(${args})`, 'checker.js', { type: 'global' });
      if (result.error) {
        result.error.dispose();
        throw new Error(Date.now() >= deadline ? '检验超时' : '检验程序运行失败');
      }
      try {
        const type = context.typeof(result.value);
        if (type === 'boolean' && context.dump(result.value) === true) return { passed: true, reason: null };
        if (type !== 'string') throw new Error('检验结果格式错误，未通过时必须说明原因');
        const reason = context.getString(result.value).trim();
        if (!reason || reason.length > 300) throw new Error('检验结果格式错误，原因需在 1 到 300 字之间');
        return { passed: false, reason };
      } finally {
        result.value.dispose();
      }
    } finally {
      context.dispose();
    }
  } finally {
    runtime.dispose();
  }
}

export async function checkSample(...parameters) {
  return (await checkSampleDetailed(...parameters)).passed;
}
