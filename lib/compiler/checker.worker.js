import { checkSample } from './checker-vm.mjs';

self.onmessage = async ({ data }) => {
  const { source, input, expected, actual } = data;
  try {
    self.postMessage(await checkSample(source, input, expected, actual) ? '通过' : '未通过');
  } catch (error) {
    self.postMessage(error.message === '检验超时' ? '检验超时' : '检验失败');
  }
};
