/**
 * AI FIM 内联补全（ghost text）：灰色幽灵文本预览，Tab 接受、Esc 关闭。
 *
 * - 自动模式：沿用 Monaco 自带自适应防抖，配置项只提供可选的额外等待
 * - 手动模式：仅 Alt+\（editor.action.inlineSuggest.trigger，Explicit 触发）时请求
 * - 竞态防护：请求序号 + model 版本号 + Monaco 取消信号三重校验，只采纳最新
 * - prefix 截尾 6000 字符 / suffix 截头 3000 字符，控制上下文体积
 */

import { requestAiCompletion } from './providers.js';
import { recordUsage } from './tokenStats.js';
import { createLogger } from './logger.js';

const log = createLogger('ai/inline');

const PREFIX_CAP = 6000;
const SUFFIX_CAP = 3000;
const CACHE_TTL_MS = 15_000;
const CACHE_LIMIT = 24;
const REQUEST_TIMEOUT_MS = 12_000;

function getContextText(model, position) {
  const offset = model.getOffsetAt(position);
  const total = model.getValueLength();
  const prefixStart = Math.max(0, offset - PREFIX_CAP);
  const suffixEnd = Math.min(total, offset + SUFFIX_CAP);
  const prefix = model.getValueInRange({
    startLineNumber: model.getPositionAt(prefixStart).lineNumber,
    startColumn: model.getPositionAt(prefixStart).column,
    endLineNumber: position.lineNumber,
    endColumn: position.column,
  });
  const suffixPosition = model.getPositionAt(suffixEnd);
  const suffix = model.getValueInRange({
    startLineNumber: position.lineNumber,
    startColumn: position.column,
    endLineNumber: suffixPosition.lineNumber,
    endColumn: suffixPosition.column,
  });
  return { prefix, suffix };
}

function tokenSignal(token, timeoutMs = 0) {
  const ctrl = new AbortController();
  const dispose = token?.onCancellationRequested?.(() => ctrl.abort());
  let timer = null;
  if (timeoutMs > 0) timer = setTimeout(() => ctrl.abort(new DOMException('补全请求超时', 'TimeoutError')), timeoutMs);
  if (token?.isCancellationRequested) ctrl.abort();
  return {
    signal: ctrl.signal,
    dispose() {
      dispose?.dispose?.();
      if (timer) clearTimeout(timer);
    },
  };
}

function waitFor(ms, signal) {
  if (!ms) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(done, ms);
    const onAbort = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      reject(signal.reason ?? new DOMException('补全请求已取消', 'AbortError'));
    };
    function done() {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  });
}

function cacheSet(cache, key, value) {
  cache.set(key, { value, at: Date.now() });
  while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
}

function cacheGet(cache, key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.at > CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  cache.delete(key);
  cache.set(key, entry);
  return entry.value;
}

/**
 * 注册 AI 内联补全。
 * @param getAi () => settings.ai（实时读取，改设置即时生效）
 * @param onStatus (state) => void，state: 'idle' | 'thinking' | {error}
 */
export function registerAiInlineCompletions(monaco, getAi, onStatus) {
  const states = new WeakMap();
  const cache = new Map();
  const inFlight = new Map();

  return monaco.languages.registerInlineCompletionsProvider(['cpp', 'python'], {
    provideInlineCompletions: async (model, position, context, token) => {
      const ai = getAi();
      if (!ai?.enabled) return { items: [] };
      // 手动模式只响应显式触发（Alt+\）；自动模式 Automatic/Explicit 都响应。
      // 注意 monaco 0.52 里枚举为 Automatic=0 / Explicit=1（旧名 Invoke 已废弃）
      const Explicit = (monaco.languages.InlineCompletionTriggerKind ?? {}).Explicit ?? 1;
      if (ai.trigger === 'manual' && context.triggerKind !== Explicit) return { items: [] };
      if (ai.apiType !== 'webllm' && (!ai.baseUrl || !ai.model)) {
        if (context.triggerKind === Explicit) {
          onStatus?.({ error: '未配置补全服务商或模型，请前往「设置 → AI 助手」完成配置' });
        }
        return { items: [] };
      }

      const state = states.get(model) ?? { seq: 0 };
      states.set(model, state);
      const mySeq = ++state.seq;
      const version = model.getVersionId();
      const trigger = context.triggerKind === Explicit ? '手动/显式' : '自动';
      const debounceMs = context.triggerKind === Explicit
        ? 0
        : Math.max(0, Math.min(Number(ai.debounceMs) || 0, 3000));
      log.debug(`触发 #${mySeq}`, { 触发类型: trigger, 方案: ai.name, 模型: ai.model, 防抖ms: debounceMs });

      // 防抖（显式触发不防抖）
      const requestControl = tokenSignal(token, REQUEST_TIMEOUT_MS);
      if (context.triggerKind !== Explicit && debounceMs > 0) {
        try {
          await waitFor(debounceMs, requestControl.signal);
        } catch {
          requestControl.dispose();
          return { items: [] };
        }
        if (token.isCancellationRequested || model.getVersionId() !== version || mySeq !== state.seq) {
          requestControl.dispose();
          log.debug(`#${mySeq} 防抖期间作废（新键入/取消）`);
          return { items: [] };
        }
      }

      const { prefix, suffix } = getContextText(model, position);
      if (!prefix.trim()) {
        requestControl.dispose();
        return { items: [] };
      }
      const cacheKey = [
        ai.activeId ?? ai.name ?? '', ai.apiType ?? '', ai.baseUrl ?? '', ai.model ?? '', ai.fimTemplate ?? '',
        ai.customTemplate ?? '', ai.temperature ?? '', ai.maxTokens ?? '', ai.thinking ?? '',
        Array.isArray(ai.stopOverrides) ? ai.stopOverrides.join(',') : String(ai.stopOverrides ?? ''),
        prefix, suffix,
      ].join('\u0000');
      const cached = cacheGet(cache, cacheKey);
      if (cached) {
        requestControl.dispose();
        return { items: [{ insertText: cached, range: { startLineNumber: position.lineNumber, startColumn: position.column, endLineNumber: position.lineNumber, endColumn: position.column } }] };
      }

      if (state.operation && state.operation.key !== cacheKey) {
        state.operation.controller.abort(new DOMException('编辑内容已更新', 'AbortError'));
        state.operation = null;
      }

      onStatus?.('thinking');
      const startedAt = Date.now();
      let usage = null;
      try {
        let operation = inFlight.get(cacheKey);
        if (!operation) {
          const operationControl = new AbortController();
          let resolveFirst;
          let rejectFirst;
          const firstText = new Promise((resolve, reject) => {
            resolveFirst = resolve;
            rejectFirst = reject;
          });
          const operationState = {
            usage: null,
            recorded: false,
            failed: false,
            timer: null,
            firstSettled: false,
            startedAt,
          };
          const settleFirst = (text, error = null) => {
            if (operationState.firstSettled) return;
            operationState.firstSettled = true;
            if (error) rejectFirst(error);
            else resolveFirst(text);
          };
          const promise = requestAiCompletion(ai, {
            prefix,
            suffix,
            signal: operationControl.signal,
            onUsage: (u) => { operationState.usage = u; },
            onProgress: (text) => {
              const cleaned = String(text || '');
              if (cleaned.trim()) settleFirst(cleaned);
            },
          }).then((text) => {
            settleFirst(text);
            cacheSet(cache, cacheKey, text);
            return text;
          }).catch((error) => {
            operationState.failed = true;
            settleFirst(null, error);
            throw error;
          }).finally(() => {
            if (operationState.timer) clearTimeout(operationState.timer);
            if (inFlight.get(cacheKey)?.promise === promise) inFlight.delete(cacheKey);
            if (!operationState.recorded && !operationState.failed && !operationControl.signal.aborted) {
              operationState.recorded = true;
              recordUsage({
                profileId: ai.activeId, profileName: ai.name, model: ai.model,
                prompt: operationState.usage?.prompt ?? 0,
                completion: operationState.usage?.completion ?? 0,
                promptCacheHit: operationState.usage?.prompt_cache_hit_tokens ?? 0,
                promptCacheMiss: operationState.usage?.prompt_cache_miss_tokens ?? 0,
                estimated: !!operationState.usage?.estimated,
                latencyMs: Date.now() - operationState.startedAt,
              });
            }
          });
          operationState.timer = setTimeout(() => operationControl.abort(new DOMException('补全请求超时', 'TimeoutError')), REQUEST_TIMEOUT_MS);
          operation = { key: cacheKey, promise, firstText, controller: operationControl, state: operationState };
          inFlight.set(cacheKey, operation);
          state.operation = operation;
        }
        const text = await new Promise((resolve, reject) => {
          const onAbort = () => reject(requestControl.signal.reason ?? new DOMException('补全请求已取消', 'AbortError'));
          if (requestControl.signal.aborted) return onAbort();
          requestControl.signal.addEventListener('abort', onAbort, { once: true });
          Promise.race([operation.firstText, operation.promise])
            .then(resolve, reject)
            .finally(() => requestControl.signal.removeEventListener('abort', onAbort));
        });
        usage = operation.state?.usage ?? usage;
        log.debug(`#${mySeq} 返回`, { 耗时ms: Date.now() - startedAt, 文本长度: text.length, usage });
        requestControl.dispose();
        if (token.isCancellationRequested || mySeq !== state.seq) return { items: [] };
        if (!text.trim()) return { items: [] };
        return { items: [{ insertText: text, range: { startLineNumber: position.lineNumber, startColumn: position.column, endLineNumber: position.lineNumber, endColumn: position.column } }] };
      } catch (exn) {
        requestControl.dispose();
        if (mySeq === state.seq && !token.isCancellationRequested && exn?.name !== 'AbortError' && exn?.name !== 'TimeoutError') {
          log.error(`#${mySeq} 补全失败`, exn);
          onStatus?.({ error: exn?.message ?? String(exn) });
        }
        // 网络失败/主动取消（abort）不计失败次数；服务端报错才计
        if (!token.isCancellationRequested && mySeq === state.seq && exn?.name !== 'AbortError' && exn?.name !== 'TimeoutError') {
          recordUsage({
            profileId: ai.activeId, profileName: ai.name, model: ai.model,
            prompt: usage?.prompt ?? 0, completion: 0, estimated: !!usage?.estimated,
            latencyMs: Date.now() - startedAt, error: true,
          });
        }
        return { items: [] };
      } finally {
        if (mySeq === state.seq) onStatus?.('idle');
      }
    },
    // Monaco 0.57 接口：disposeInlineCompletions 为必选（0.52 旧名 freeInlineCompletions
    // 已移除，缺这个方法会让每次 ghost 会话销毁都抛异常并打断后续自动补全请求）；
    // 旧名一并保留，兼容可能回退的版本
    disposeInlineCompletions() {},
    freeInlineCompletions() {},
    handleItemDidShow() {},
    debounceDelayMs: 0,
  });
}
