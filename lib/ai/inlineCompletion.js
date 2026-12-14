/**
 * AI FIM 内联补全（ghost text）：灰色幽灵文本预览，Tab 接受、Esc 关闭。
 *
 * - 自动模式：沿用 Monaco 自带自适应防抖，配置项只提供可选的额外等待
 * - 手动模式：仅 Alt+\（editor.action.inlineSuggest.trigger，Explicit 触发）时请求
 * - 竞态防护：请求序号 + model 版本号 + Monaco 取消信号三重校验，编辑/取消即时中止旧请求
 * - 流式聚合：等待完整行或短窗口收齐后渲染幽灵文本，避免首字残片截断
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

export const ONLINE_TIMEOUT_MS = 15_000;
export const WEBLLM_TIMEOUT_MS = 45_000;
export const STREAM_FIRST_LINE_GRACE_MS = 180;
export const STREAM_TAIL_CAP_MS = 4_000;

export function hasCompleteLine(text) {
  const s = String(text ?? '');
  const nl = s.indexOf('\n');
  return nl > 0 && s.slice(0, nl).trim().length > 0;
}

export function trimToCompleteLines(text) {
  const s = String(text ?? '');
  const lastNl = s.lastIndexOf('\n');
  if (lastNl <= 0) return '';
  const head = s.slice(0, lastNl);
  return head.trim() ? head : '';
}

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
  return { prefix, suffix, offset };
}

function tokenSignal(token, timeoutMs = 0) {
  const ctrl = new AbortController();
  const dispose = token?.onCancellationRequested?.(() => {
    if (!ctrl.signal.aborted) ctrl.abort(new DOMException('补全请求已取消', 'AbortError'));
  });
  let timer = null;
  if (timeoutMs > 0) {
    timer = setTimeout(() => {
      if (!ctrl.signal.aborted) ctrl.abort(new DOMException('补全请求超时', 'TimeoutError'));
    }, timeoutMs);
  }
  if (token?.isCancellationRequested && !ctrl.signal.aborted) {
    ctrl.abort(new DOMException('补全请求已取消', 'AbortError'));
  }
  return {
    signal: ctrl.signal,
    dispose() {
      dispose?.dispose?.();
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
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
 * @param onStatus (state) => void，state: 'idle' | 'thinking' | {error, timeout?}
 */
export function registerAiInlineCompletions(monaco, getAi, onStatus, options = {}) {
  const {
    onlineTimeoutMs = ONLINE_TIMEOUT_MS,
    webllmTimeoutMs = WEBLLM_TIMEOUT_MS,
    streamFirstLineGraceMs = STREAM_FIRST_LINE_GRACE_MS,
    streamTailCapMs = STREAM_TAIL_CAP_MS,
    streamIdleTimeoutMs,
    finishGraceMs,
  } = options;

  const states = new WeakMap();
  const cache = new Map();
  const inFlight = new Map();

  const abortOperation = (targetState, op, reason = '补全请求已取消') => {
    if (!op) return;
    if (op.state.previewTimer) {
      clearTimeout(op.state.previewTimer);
      op.state.previewTimer = null;
    }
    if (op.state.tailTimer) {
      clearTimeout(op.state.tailTimer);
      op.state.tailTimer = null;
    }
    if (op.state.timer) {
      clearTimeout(op.state.timer);
      op.state.timer = null;
    }
    if (!op.controller.signal.aborted) {
      op.controller.abort(
        typeof reason === 'string' ? new DOMException(reason, 'AbortError') : reason,
      );
    }
    if (inFlight.get(op.key) === op) {
      inFlight.delete(op.key);
    }
    if (targetState && targetState.operation === op) {
      targetState.operation = null;
    }
  };

  return monaco.languages.registerInlineCompletionsProvider(['cpp', 'python'], {
    provideInlineCompletions: async (model, position, context, token) => {
      const ai = getAi();
      const Explicit = (monaco.languages.InlineCompletionTriggerKind ?? {}).Explicit ?? 1;
      const existingState = states.get(model);
      const setStatusFor = (targetState, next) => {
        if (targetState) {
          targetState.thinking = next === 'thinking';
          targetState.hasError = Boolean(next && typeof next === 'object' && next.error);
        }
        onStatus?.(next);
      };

      if (!ai?.enabled) {
        if (existingState?.operation) abortOperation(existingState, existingState.operation, 'AI 补全已关闭');
        if (existingState?.thinking) setStatusFor(existingState, 'idle');
        return { items: [] };
      }
      // 手动模式只响应显式触发（Alt+\）；自动模式 Automatic/Explicit 都响应。
      // 注意 monaco 0.52 里枚举为 Automatic=0 / Explicit=1（旧名 Invoke 已废弃）
      if (ai.trigger === 'manual' && context.triggerKind !== Explicit) return { items: [] };
      if (ai.apiType !== 'webllm' && (!ai.baseUrl || !ai.model)) {
        if (context.triggerKind === Explicit) {
          setStatusFor(existingState, {
            error: '未配置补全服务商或模型，请前往「设置 → AI 助手」完成配置',
            timeout: false,
          });
        }
        return { items: [] };
      }

      let state = existingState;
      if (!state) {
        state = {
          seq: 0,
          operation: null,
          thinking: false,
          hasError: false,
          contentDisp: null,
          disposeDisp: null,
        };
        state.contentDisp = model.onDidChangeContent?.(() => {
          if (state.operation && model.getVersionId?.() !== state.operation.version) {
            abortOperation(state, state.operation, '编辑内容已更新');
          }
        }) ?? null;
        state.disposeDisp = model.onWillDispose?.(() => {
          if (state.operation) {
            abortOperation(state, state.operation, '编辑器模型已销毁');
          }
          state.contentDisp?.dispose?.();
          state.disposeDisp?.dispose?.();
          state.contentDisp = null;
          state.disposeDisp = null;
        }) ?? null;
        states.set(model, state);
      }

      const setStatus = (next) => setStatusFor(state, next);
      const mySeq = ++state.seq;
      const version = model.getVersionId();
      const cursorOffset = model.getOffsetAt(position);
      const trigger = context.triggerKind === Explicit ? '手动/显式' : '自动';
      const debounceMs = context.triggerKind === Explicit
        ? 0
        : Math.max(0, Math.min(Number(ai.debounceMs) || 0, 3000));
      log.debug(`触发 #${mySeq}`, { 触发类型: trigger, 方案: ai.name, 模型: ai.model, 防抖ms: debounceMs });

      // 进入防抖前先立即中止过期的旧请求，避免在防抖等待期内继续挂起产生孤儿超时
      if (state.operation && (state.operation.version !== version || state.operation.offset !== cursorOffset)) {
        abortOperation(state, state.operation, '编辑内容已更新');
      }

      // 防抖仅响应取消信号，不消耗请求超时配额（显式触发不防抖）
      if (context.triggerKind !== Explicit && debounceMs > 0) {
        const debounceControl = tokenSignal(token, 0);
        try {
          await waitFor(debounceMs, debounceControl.signal);
        } catch {
          debounceControl.dispose();
          if (mySeq === state.seq && state.thinking) setStatus('idle');
          return { items: [] };
        }
        debounceControl.dispose();
        if (token.isCancellationRequested || model.getVersionId() !== version || mySeq !== state.seq) {
          log.debug(`#${mySeq} 防抖期间作废（新键入/取消）`);
          if (mySeq === state.seq && state.thinking) setStatus('idle');
          return { items: [] };
        }
      } else if (token.isCancellationRequested || model.getVersionId() !== version || mySeq !== state.seq) {
        if (mySeq === state.seq && state.thinking) setStatus('idle');
        return { items: [] };
      }

      const { prefix, suffix } = getContextText(model, position);
      if (!prefix.trim()) {
        if (mySeq === state.seq && state.thinking) setStatus('idle');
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
        if (mySeq === state.seq && (state.thinking || state.hasError)) setStatus('idle');
        return {
          items: [{
            insertText: cached,
            range: {
              startLineNumber: position.lineNumber,
              startColumn: position.column,
              endLineNumber: position.lineNumber,
              endColumn: position.column,
            },
          }],
        };
      }

      if (state.operation && state.operation.key !== cacheKey) {
        abortOperation(state, state.operation, '编辑内容已更新');
      }

      const timeoutMs = ai.apiType === 'webllm' ? webllmTimeoutMs : onlineTimeoutMs;
      const requestControl = tokenSignal(token, timeoutMs);
      setStatus('thinking');
      const startedAt = Date.now();
      let usage = null;
      let reportedError = false;
      try {
        let operation = inFlight.get(cacheKey);
        if (!operation) {
          const operationControl = new AbortController();
          let resolvePreview;
          let rejectPreview;
          const previewPromise = new Promise((resolve, reject) => {
            resolvePreview = resolve;
            rejectPreview = reject;
          });
          previewPromise.catch(() => {});

          const operationState = {
            usage: null,
            recorded: false,
            failed: false,
            timer: null,
            previewTimer: null,
            tailTimer: null,
            previewSettled: false,
            previewReturned: false,
            latestProgress: '',
            startedAt,
          };

          const settlePreview = (text, error = null) => {
            if (operationState.previewTimer) {
              clearTimeout(operationState.previewTimer);
              operationState.previewTimer = null;
            }
            if (operationState.previewSettled) return;
            operationState.previewSettled = true;
            if (error) rejectPreview(error);
            else resolvePreview(text);
          };

          const promise = requestAiCompletion(ai, {
            prefix,
            suffix,
            signal: operationControl.signal,
            streamIdleTimeoutMs,
            finishGraceMs,
            onUsage: (u) => { operationState.usage = u; },
            onProgress: (text) => {
              const cleaned = String(text || '');
              operationState.latestProgress = cleaned;
              if (!operationState.previewSettled && !operationState.previewTimer && hasCompleteLine(cleaned)) {
                operationState.previewTimer = setTimeout(() => {
                  operationState.previewTimer = null;
                  if (operationState.previewSettled) return;
                  const preview = trimToCompleteLines(operationState.latestProgress);
                  if (!preview) return;
                  operationState.previewReturned = true;
                  if (operationState.timer) {
                    clearTimeout(operationState.timer);
                    operationState.timer = null;
                  }
                  if (streamTailCapMs > 0 && !operationState.tailTimer) {
                    operationState.tailTimer = setTimeout(() => {
                      operationState.tailTimer = null;
                      if (!operationControl.signal.aborted) {
                        operationControl.abort(new DOMException('流式尾部缓存已达上限', 'AbortError'));
                      }
                    }, streamTailCapMs);
                  }
                  settlePreview(preview);
                }, streamFirstLineGraceMs);
              }
            },
          }).then((text) => {
            settlePreview(text);
            cacheSet(cache, cacheKey, text);
            return text;
          }).catch((error) => {
            operationState.failed = true;
            settlePreview(null, error);
            if (operationState.previewReturned) return undefined;
            throw error;
          }).finally(() => {
            if (operationState.timer) {
              clearTimeout(operationState.timer);
              operationState.timer = null;
            }
            if (operationState.previewTimer) {
              clearTimeout(operationState.previewTimer);
              operationState.previewTimer = null;
            }
            if (operationState.tailTimer) {
              clearTimeout(operationState.tailTimer);
              operationState.tailTimer = null;
            }
            if (inFlight.get(cacheKey)?.promise === promise) inFlight.delete(cacheKey);
            if (state.operation?.promise === promise) state.operation = null;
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
          promise.catch(() => {});

          if (timeoutMs > 0) {
            operationState.timer = setTimeout(() => {
              operationState.timer = null;
              if (!operationControl.signal.aborted) {
                operationControl.abort(new DOMException('补全请求超时', 'TimeoutError'));
              }
            }, timeoutMs);
          }

          operation = {
            key: cacheKey,
            version,
            offset: cursorOffset,
            promise,
            previewPromise,
            controller: operationControl,
            state: operationState,
            waiters: new Set(),
          };
          inFlight.set(cacheKey, operation);
          state.operation = operation;
        }

        const waiter = { id: mySeq };
        operation.waiters.add(waiter);
        const text = await new Promise((resolve, reject) => {
          let settled = false;
          const cleanupWaiter = () => {
            operation.waiters.delete(waiter);
            requestControl.signal.removeEventListener('abort', onAbort);
          };
          const onAbort = () => {
            if (settled) return;
            settled = true;
            cleanupWaiter();
            const reason = requestControl.signal.reason ?? new DOMException('补全请求已取消', 'AbortError');
            if (operation.waiters.size === 0 && !operation.state.previewReturned) {
              abortOperation(state, operation, reason);
            }
            reject(reason);
          };
          if (requestControl.signal.aborted) {
            onAbort();
            return;
          }
          requestControl.signal.addEventListener('abort', onAbort, { once: true });
          Promise.race([operation.previewPromise, operation.promise]).then(
            (val) => {
              if (settled) return;
              settled = true;
              cleanupWaiter();
              resolve(val);
            },
            (err) => {
              if (settled) return;
              settled = true;
              cleanupWaiter();
              reject(err);
            },
          );
        });

        usage = operation.state?.usage ?? usage;
        log.debug(`#${mySeq} 返回`, { 耗时ms: Date.now() - startedAt, 文本长度: text?.length ?? 0, usage });
        requestControl.dispose();
        if (token.isCancellationRequested || mySeq !== state.seq) return { items: [] };
        if (!text || !text.trim()) return { items: [] };
        return {
          items: [{
            insertText: text,
            range: {
              startLineNumber: position.lineNumber,
              startColumn: position.column,
              endLineNumber: position.lineNumber,
              endColumn: position.column,
            },
          }],
        };
      } catch (exn) {
        requestControl.dispose();
        const isAbort = token.isCancellationRequested || exn?.name === 'AbortError';
        const isTimeout = !isAbort && exn?.name === 'TimeoutError';
        if (mySeq === state.seq && !isAbort) {
          reportedError = true;
          const message = exn?.message || (isTimeout ? '补全请求超时' : String(exn));
          if (isTimeout) {
            log.warn(`#${mySeq} 补全超时`, { 耗时ms: Date.now() - startedAt, message });
          } else {
            log.error(`#${mySeq} 补全失败`, exn);
          }
          setStatus({ error: message, timeout: isTimeout });
          recordUsage({
            profileId: ai.activeId, profileName: ai.name, model: ai.model,
            prompt: usage?.prompt ?? 0, completion: 0, estimated: !!usage?.estimated,
            latencyMs: Date.now() - startedAt, error: true,
          });
        }
        return { items: [] };
      } finally {
        if (mySeq === state.seq && !reportedError) setStatus('idle');
      }
    },
    // Monaco 0.57 接口：disposeInlineCompletions 为必选（0.52 旧名 freeInlineCompletions
    // 已移除，缺这个方法会让每次 ghost 会话销毁都抛异常并打断后续自动补全请求）；
    // 旧名一并保留，兼容可能回退的版本
    disposeInlineCompletions() {},
    freeInlineCompletions() {},
    handleItemDidShow() {},
  });
}
