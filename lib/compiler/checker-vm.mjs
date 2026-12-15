import variant from '@jitl/quickjs-wasmfile-release-sync';
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core';

let engine;

export async function checkSample(source, input, expected, actual, budget = 3000) {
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
        if (context.typeof(result.value) !== 'boolean') throw new Error('检验结果格式错误');
        return context.dump(result.value);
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
