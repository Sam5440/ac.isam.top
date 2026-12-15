import { checkSampleDetailed } from './checker-vm.mjs';

self.onmessage = async ({ data }) => {
  const { source, input, expected, actual, showReasons } = data;
  try {
    const { passed, reason } = await checkSampleDetailed(source, input, expected, actual);
    self.postMessage({ status: passed ? '通过' : '未通过', reason: showReasons ? reason : null });
  } catch (error) {
    self.postMessage({ status: error.message === '检验超时' ? '检验超时' : '检验失败' });
  }
};
