/**
 * AI 补全请求构造与响应解析。
 *
 * 支持四类 API：
 *  - openai-completion：OpenAI 兼容 /completions（base/FIM 模型直发 FIM prompt，
 *    Ollama/OpenAI 兼容层、vLLM、llama.cpp server、Tabby 均适用）
 *  - deepseek-fim：DeepSeek FIM Beta /beta/completions（服务端处理 FIM 拼接，
 *    直接传 prompt + suffix 字段）
 *  - openai-chat：OpenAI 兼容 /chat/completions（instruct 模型；FIM 文本作为
 *    user 消息 + 系统提示「只输出光标处代码」）
 *  - ollama：Ollama 原生 /api/generate（raw 模式直发 FIM prompt）
 *
 * 默认经 /api/ai/proxy 转发（vite dev 中间件 / server.mjs 提供），绕开本地
 * 模型服务的 CORS 限制；也可切换浏览器直连（需服务端允许跨域，如
 * Ollama 设 OLLAMA_ORIGINS）。
 */

import { buildFim } from './fimTemplates.js';
import { estimateTokens } from './tokenStats.js';
import { requestWebllmCompletion } from './webllm.js';
import { createLogger } from './logger.js';
import { applyThinking, normalizeBaseUrl } from '../ai-providers.js';

const log = createLogger('ai/provider');

const PROXY_URL = '/api/ai/proxy';

const CHAT_SYSTEM_PROMPT =
  'You are a code completion engine inside an IDE. Output ONLY the raw code that should be inserted at the cursor position (Fill-in-the-Middle). No explanations, no markdown code fences, no repetition of surrounding code.';

/**
 * 快速预设（m:2 起为「API 类型预设」）：只 patch 行为字段（apiType/fimTemplate/
 * temperature 等），连接字段（baseUrl/model）一律在设置 →「AI 服务商」配置；
 * localhost 类预设保留但标注「仅本地可用」（其服务 Vercel 服务端转发不可达）。
 * 兼容旧 UI：patch 内可带 model 供 webllm 本地模型（不走服务商，直接本地推理）。
 */
export const AI_PRESETS = [
  {
    id: 'deepseek',
    label: 'DeepSeek 官方 API（FIM）',
    desc: '原生 FIM 补全接口（/beta/completions）与流式响应，低延迟高精度',
    category: 'online',
    patch: { apiType: 'deepseek-fim', fimTemplate: 'none' },
  },
  {
    id: 'openai',
    label: 'OpenAI 官方 / 兼容对话',
    desc: '适用于 GPT-4o、DeepSeek Chat 等 Instruct 模型',
    category: 'online',
    patch: { apiType: 'openai-chat', fimTemplate: 'none' },
  },
  {
    id: 'siliconflow',
    label: 'SiliconFlow（硅基流动）',
    desc: '通过对话补全端点配合 Qwen2.5-Coder FIM 提示模板',
    category: 'online',
    patch: { apiType: 'openai-chat', fimTemplate: 'qwen25' },
  },
  {
    id: 'ollama-local',
    label: 'Ollama 本地（原生 FIM）',
    desc: '直连本机 Ollama /api/generate，免 API Key，支持 Qwen2.5-Coder',
    category: 'local',
    patch: { apiType: 'ollama', fimTemplate: 'qwen25' },
    localOnly: true,
  },
  {
    id: 'ollama-openai',
    label: 'Ollama · OpenAI 兼容',
    desc: '本机 Ollama OpenAI 兼容端点（/v1/chat/completions）',
    category: 'local',
    patch: { apiType: 'openai-chat', fimTemplate: 'qwen25' },
    localOnly: true,
  },
  {
    id: 'tabby',
    label: 'Tabby / llama.cpp / vLLM',
    desc: '自托管代码模型 FIM 接口（/v1/completions）',
    category: 'local',
    patch: { apiType: 'openai-completion', fimTemplate: 'qwen25' },
    localOnly: true,
  },
  {
    id: 'webllm',
    label: 'WebGPU 本地（WebLLM）',
    desc: '浏览器内 WebGPU 本地推理，首次下载后离线可用、免 API Key',
    category: 'webgpu',
    patch: {
      apiType: 'webllm',
      webllmModel: 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC',
      model: 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC',
      useProxy: false,
      fimTemplate: 'qwen25',
    },
  },
];

function joinUrl(base, path) {
  return `${String(base).replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

function numberOr(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}

function completionUrl(ai) {
  const raw = String(ai?.baseUrl || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    const path = url.pathname.replace(/\/+$/, '');
    if (ai?.apiType === 'deepseek-fim') {
      if (url.hostname.toLowerCase() === 'api.deepseek.com') {
        // DeepSeek's FIM API is under /beta. Accept both the documented beta base
        // URL and the historical root (or /v1) value stored by older settings.
        if (!path || path === '/v1') url.pathname = '/beta';
      }
    } else if (ai?.apiType === 'openai-completion') {
      if (!path || path === '/') {
        return joinUrl(normalizeBaseUrl(raw), '/completions');
      }
    }
    const normalized = url.pathname.replace(/\/+$/, '');
    if (normalized.endsWith('/completions')) return url.toString();
    url.pathname = `${normalized}/completions` || '/completions';
    return url.toString();
  } catch {
    return joinUrl(raw, '/completions');
  }
}

/** 计算给定补全配置实际使用的请求端点 URL（webllm 返回空串）。 */
export function resolveCompletionEndpoint(ai) {
  if (!ai || ai.apiType === 'webllm') return '';
  const raw = String(ai.baseUrl || '').trim().replace(/\/+$/, '');
  if (!raw) return '';
  if (ai.apiType === 'ollama') {
    const root = raw.replace(/\/v\d+$/, '').replace(/\/api\/generate$/, '');
    return joinUrl(root, '/api/generate');
  }
  if (ai.apiType === 'openai-completion' || ai.apiType === 'deepseek-fim') {
    return completionUrl(ai);
  }
  if (/\/chat\/completions$/i.test(raw)) return raw;
  return joinUrl(normalizeBaseUrl(raw), '/chat/completions');
}

function modelListUrl(ai) {
  const raw = String(ai?.baseUrl || '').trim().replace(/\/+$/, '');
  if (!raw) return '';
  if (ai?.apiType === 'ollama') {
    const root = raw.replace(/\/v\d+$/, '').replace(/\/api\/tags$/, '');
    return joinUrl(root, '/api/tags');
  }
  if (ai?.apiType === 'deepseek-fim') {
    try {
      const url = new URL(raw);
      if (url.hostname.toLowerCase() === 'api.deepseek.com') {
        const path = url.pathname.replace(/\/+$/, '');
        if (path === '/beta' || path === '/v1') url.pathname = '';
      }
      return joinUrl(url.toString(), '/models');
    } catch {
      return joinUrl(raw, '/models');
    }
  }
  const clean = raw.replace(/\/(chat\/)?completions$/i, '');
  return joinUrl(normalizeBaseUrl(clean), '/models');
}

function wantsStream(ai) {
  if (typeof ai?.stream === 'boolean') return ai.stream;
  // DeepSeek's FIM endpoint is the online provider for which streaming is
  // enabled by default. Existing OpenAI-compatible and chat providers retain
  // their non-streaming behavior unless explicitly opted in.
  return ai?.apiType === 'deepseek-fim';
}

function normalizeStops(value) {
  const values = Array.isArray(value)
    ? value
    : String(value ?? '').split(',');
  return values.map((item) => String(item).trim()).filter(Boolean);
}

/** Return a text-completion stream choice from OpenAI/DeepSeek-compatible data. */
function streamChoiceText(data) {
  const choice = data?.choices?.[0];
  if (typeof choice?.text === 'string') return choice.text;
  if (typeof choice?.delta?.content === 'string') return choice.delta.content;
  if (typeof choice?.message?.content === 'string') return choice.message.content;
  return '';
}

/** 构造一次补全请求的 { url, headers, body }（不含发送）。 */
export function buildCompletionRequest(ai, prefix, suffix) {
  const { prompt, stops } = buildFim(ai, prefix, suffix);
  const headers = { 'Content-Type': 'application/json' };
  if (ai.apiKey) headers.Authorization = `Bearer ${ai.apiKey}`;
  const stream = wantsStream(ai);

  const endpoint = resolveCompletionEndpoint(ai);

  if (ai.apiType === 'ollama') {
    return {
      url: endpoint || joinUrl(ai.baseUrl, '/api/generate'),
      headers,
      body: {
        model: ai.model,
        prompt,
        raw: true,
        stream: false,
        stop: stops,
        options: { temperature: numberOr(ai.temperature, 0.2), num_predict: numberOr(ai.maxTokens, 256) },
      },
    };
  }

  if (ai.apiType === 'openai-completion') {
    return {
      url: endpoint || joinUrl(ai.baseUrl, '/completions'),
      headers,
      body: {
        model: ai.model,
        prompt,
        max_tokens: numberOr(ai.maxTokens, 256),
        temperature: numberOr(ai.temperature, 0.2),
        stop: stops,
        stream,
      },
    };
  }

  // DeepSeek FIM Beta：服务端处理 FIM 拼接，直接传 prompt/suffix（不拼客户端模板、
  // 不传 stop——官方样例即如此；/beta/completions 响应 choices[0].text）
  if (ai.apiType === 'deepseek-fim') {
    return {
      url: endpoint || joinUrl(ai.baseUrl, '/completions'),
      headers,
      body: {
        model: ai.model,
        prompt: prefix,
        suffix: suffix || undefined,
        max_tokens: numberOr(ai.maxTokens, 256),
        temperature: numberOr(ai.temperature, 0.2),
        ...(normalizeStops(ai.stopOverrides).length ? { stop: normalizeStops(ai.stopOverrides) } : {}),
        stream,
      },
    };
  }

  // openai-chat（默认）
  return {
    url: endpoint || joinUrl(ai.baseUrl, '/chat/completions'),
    headers,
    body: {
      model: ai.model,
      messages: [
        { role: 'system', content: CHAT_SYSTEM_PROMPT },
        { role: 'user', content: prompt },
      ],
      max_tokens: numberOr(ai.maxTokens, 256),
      temperature: numberOr(ai.temperature, 0.2),
      stop: stops,
      stream,
    },
  };
}

/** 从响应 JSON 提取补全文本。 */
export function parseCompletionResponse(ai, data) {
  if (ai.apiType === 'ollama') return data?.response ?? '';
  if (ai.apiType === 'openai-completion' || ai.apiType === 'deepseek-fim')
    return data?.choices?.[0]?.text ?? '';
  return data?.choices?.[0]?.message?.content ?? '';
}

/**
 * 从响应 JSON 提取 token 用量（OpenAI 兼容 usage.* / Ollama *eval_count）。
 * 返回 { prompt, completion } 或 null（响应未上报）。
 */
export function parseUsage(ai, data) {
  if (ai.apiType === 'ollama') {
    const prompt = Number(data?.prompt_eval_count) || 0;
    const completion = Number(data?.eval_count) || 0;
    return prompt || completion ? { prompt, completion } : null;
  }
  const usage = data?.usage;
  if (!usage) return null;
  const promptValue = Number(usage.prompt_tokens);
  const completionValue = Number(usage.completion_tokens);
  const prompt = Number.isFinite(promptValue) ? promptValue : 0;
  const completion = Number.isFinite(completionValue) ? completionValue : 0;
  const total = Number(usage.total_tokens);
  const hit = Number(usage.prompt_cache_hit_tokens);
  const miss = Number(usage.prompt_cache_miss_tokens);
  const hasUsage = [promptValue, completionValue, total, hit, miss].some((value) => Number.isFinite(value));
  if (!hasUsage) return null;
  const result = { prompt, completion };
  if (Number.isFinite(total)) result.total = total;
  if (Number.isFinite(hit)) {
    result.prompt_cache_hit_tokens = Number(usage.prompt_cache_hit_tokens);
  }
  if (Number.isFinite(miss)) {
    result.prompt_cache_miss_tokens = Number(usage.prompt_cache_miss_tokens);
  }
  return result;
}

/**
 * Incremental SSE parser for text-completion responses.
 *
 * `push` accepts either a UTF-8 string or Uint8Array. TextDecoder is kept in
 * streaming mode so a multi-byte character split across network chunks is not
 * replaced by U+FFFD. CRLF, LF and a final unterminated event are supported.
 */
export function createCompletionSseParser({ onText, onUsage } = {}) {
  const decoder = new TextDecoder();
  let buffer = '';
  let eventData = [];
  let text = '';
  let usage = null;
  let done = false;
  let finishReason = null;

  const emit = () => {
    if (done || !eventData.length) return;
    const payload = eventData.join('\n');
    eventData = [];
    if (payload.trim() === '[DONE]') {
      done = true;
      return;
    }
    let data;
    try {
      data = JSON.parse(payload);
    } catch {
      return;
    }
    const reason = data?.choices?.[0]?.finish_reason;
    if (typeof reason === 'string' && reason) {
      finishReason = reason;
    }
    const delta = streamChoiceText(data);
    if (delta) {
      text += delta;
      onText?.(text, delta, data);
    }
    const parsed = parseUsage({ apiType: 'deepseek-fim' }, data);
    if (parsed) {
      usage = parsed;
      onUsage?.(parsed, data);
    }
  };

  const line = (raw) => {
    if (done) return;
    const value = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (!value) {
      emit();
      return;
    }
    if (value.startsWith(':')) return;
    if (value.startsWith('data:')) eventData.push(value.slice(5).replace(/^ /, ''));
  };

  const push = (chunk) => {
    if (done) return { text, usage, done, finishReason };
    buffer += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      line(buffer.slice(0, index));
      buffer = buffer.slice(index + 1);
      if (done) {
        buffer = '';
        break;
      }
    }
    return { text, usage, done, finishReason };
  };

  const finish = () => {
    if (done) return { text, usage, done, finishReason };
    buffer += decoder.decode();
    if (buffer) {
      line(buffer);
      buffer = '';
    }
    emit();
    return { text, usage, done, finishReason };
  };

  return {
    push,
    finish,
    get text() { return text; },
    get usage() { return usage; },
    get done() { return done; },
    get finishReason() { return finishReason; },
  };
}

/** Parse an iterable of SSE chunks without performing I/O (handy for tests). */
export function parseCompletionSse(chunks, options = {}) {
  const parser = createCompletionSseParser(options);
  for (const chunk of chunks || []) parser.push(chunk);
  return parser.finish();
}

/** 清洗模型输出：剥 markdown 围栏、思考块（Qwen3/DeepSeek-R1 系）、残留控制 token、首行空白、suffix 重叠。 */
export function cleanCompletion(text, suffix) {
  let out = String(text ?? '');
  // 思考块：<think>…</think> 或被截断的 <think>…（补全场景下思考内容整体丢弃）
  out = out.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<think>[\s\S]*$/i, '');
  // 剥围栏：```lang\n ... ``` 或整段被围栏包裹
  const fence = /^\s*```[A-Za-z0-9+#-]*\n([\s\S]*?)\n?```\s*$/.exec(out);
  if (fence) out = fence[1];
  else out = out.replace(/^\s*```[A-Za-z0-9+#-]*\n/, '').replace(/\n```\s*$/, '');
  // 残留 FIM/结束 token（stop 未命中的兜底）
  out = out.replace(/<\|fim_(begin|end|hole|prefix|suffix|middle)\|>/g, '')
    .replace(/<\|EOT\|>/g, '')
    .replace(/<fim_(prefix|suffix|middle|end)>/g, '')
    .replace(/<\|endoftext\|>/g, '')
    .replace(/<\/?PRE>|<\/?SUF>|<\/?MID>|<\/CODE>/g, '');
  // FIM 模型常见病：输出末尾把 suffix 开头又写了一遍（如 suffix 以 ");" 开头时
  // 输出多带 ");"）——按最长安全重叠修剪（>=2 字符才剪，避免误伤单字符巧合）
  if (suffix) {
    const maxK = Math.min(out.length, String(suffix).length, 200);
    for (let k = maxK; k >= 2; k--) {
      if (String(suffix).startsWith(out.slice(out.length - k))) {
        out = out.slice(0, out.length - k);
        break;
      }
    }
  }
  // 剥一个前导换行：本函数只拿到输出与 suffix、拿不到 prefix,无法按
  // 「prefix 是否以空行收尾」判断（审查 AI-14 指出注释与实现不符）——
  // 现按实际行为如实注释：ghost text 场景下模型常以换行开头,剥掉一个
  // 让补全更紧凑;行首换行被吞是已知取舍,由 suffix 重叠修剪兜底展示
  if (out.startsWith('\n')) out = out.slice(1);
  return out;
}

function readWithTimeout(reader, timeoutMs, signal) {
  if (signal?.aborted) {
    return Promise.reject(signal.reason ?? new DOMException('请求已取消', 'AbortError'));
  }
  if (!(timeoutMs > 0) && !signal) return reader.read();
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      signal?.removeEventListener?.('abort', onAbort);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(signal.reason ?? new DOMException('请求已取消', 'AbortError'));
    };
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new DOMException('补全流式响应超时', 'TimeoutError'));
      }, timeoutMs);
    }
    signal?.addEventListener?.('abort', onAbort, { once: true });
    reader.read().then(
      (value) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      },
      (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      },
    );
  });
}

async function send(spec, {
  useProxy,
  signal,
  suffix,
  onProgress,
  streamIdleTimeoutMs = 8_000,
  finishGraceMs = 1_500,
}) {
  const t0 = performance.now();
  let phase = 'connecting';
  let headersMs = null;
  let firstChunkMs = null;
  let firstTokenMs = null;
  let chunkCount = 0;
  log.info('HTTP 补全请求', { 经代理: useProxy, url: spec.url, method: spec.method ?? 'POST', body长度: JSON.stringify(spec.body ?? '').length });
  try {
    let res;
    if (useProxy) {
      res = await fetch(PROXY_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(spec),
        signal,
      });
      headersMs = Math.round(performance.now() - t0);
      phase = 'headers';
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        log.error('代理返回错误', { status: res.status, error: data?.error, 响应头ms: headersMs });
        throw new Error(data?.error || `代理请求失败（HTTP ${res.status}）`);
      }
    } else {
      res = await fetch(spec.url, {
        method: 'POST',
        headers: spec.headers,
        body: JSON.stringify(spec.body),
        signal,
      });
      headersMs = Math.round(performance.now() - t0);
      phase = 'headers';
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        log.error('上游返回错误', { status: res.status, error: data?.error?.message, 响应头ms: headersMs });
        throw new Error(data?.error?.message || `请求失败（HTTP ${res.status}）`);
      }
    }
    const contentType = res.headers.get('content-type') || '';
    if (spec.body?.stream && contentType.toLowerCase().includes('text/event-stream') && res.body) {
      phase = 'streaming';
      const parser = createCompletionSseParser({
        onText: (full) => {
          if (firstTokenMs === null) firstTokenMs = Math.round(performance.now() - t0);
          onProgress?.(cleanCompletion(full, suffix));
        },
      });
      const reader = res.body.getReader();
      let partial = false;
      try {
        for (;;) {
          const waitMs = parser.finishReason ? finishGraceMs : streamIdleTimeoutMs;
          let chunk;
          try {
            chunk = await readWithTimeout(reader, waitMs, signal);
          } catch (err) {
            if (err?.name === 'TimeoutError' && !signal?.aborted) {
              if (parser.finishReason) {
                await reader.cancel().catch(() => {});
                break;
              }
              if (parser.text.trim().length > 0) {
                partial = true;
                log.warn('流式补全中途停顿，使用已收到片段', {
                  耗时ms: Math.round(performance.now() - t0),
                  响应头ms: headersMs,
                  首字ms: firstTokenMs,
                  分块数: chunkCount,
                  已收字节: parser.text.length,
                });
                await reader.cancel().catch(() => {});
                break;
              }
              await reader.cancel().catch(() => {});
              throw new DOMException(
                '补全流式响应超时（已建立连接但长时间未收到模型输出）',
                'TimeoutError',
              );
            }
            await reader.cancel().catch(() => {});
            throw err;
          }
          if (chunk.done) break;
          chunkCount += 1;
          if (firstChunkMs === null) firstChunkMs = Math.round(performance.now() - t0);
          const state = parser.push(chunk.value);
          if (state.done) {
            await reader.cancel().catch(() => {});
            break;
          }
        }
      } finally {
        parser.finish();
        reader.releaseLock?.();
      }
      phase = 'done';
      const result = parser.finish();
      log.info('HTTP 补全完成（流式）', {
        耗时ms: Math.round(performance.now() - t0),
        响应头ms: headersMs,
        首字ms: firstTokenMs,
        分块数: chunkCount,
        响应字节: result.text.length,
        ...(partial ? { 截断恢复: true } : {}),
      });
      return {
        streamed: true,
        text: result.text,
        usage: result.usage,
        ...(partial ? { partial: true } : {}),
      };
    }
    phase = 'done';
    const data = await res.json().catch(() => ({}));
    log.info('HTTP 补全完成', {
      耗时ms: Math.round(performance.now() - t0),
      响应头ms: headersMs,
      响应字节: JSON.stringify(data).length,
    });
    return { streamed: false, data };
  } catch (exn) {
    if (exn?.name === 'AbortError') {
      log.info('请求被取消（AbortError）', {
        阶段: phase,
        耗时ms: Math.round(performance.now() - t0),
        响应头ms: headersMs,
      });
    } else if (exn?.name === 'TimeoutError') {
      log.warn('请求超时（TimeoutError）', {
        message: exn?.message,
        阶段: phase,
        耗时ms: Math.round(performance.now() - t0),
        响应头ms: headersMs,
        首字ms: firstTokenMs,
        分块数: chunkCount,
        经代理: useProxy,
        url: spec.url,
      });
    } else {
      log.error('请求异常', {
        name: exn?.name,
        message: exn?.message,
        阶段: phase,
        耗时ms: Math.round(performance.now() - t0),
        响应头ms: headersMs,
        首字ms: firstTokenMs,
        分块数: chunkCount,
        经代理: useProxy,
        url: spec.url,
      });
    }
    throw exn;
  }
}

/** 请求一次 FIM 补全，返回清洗后的文本。onUsage({prompt, completion, estimated}) 上报 token 用量。 */
export async function requestAiCompletion(
  ai,
  { prefix, suffix, signal, onUsage, onProgress, streamIdleTimeoutMs, finishGraceMs } = {},
) {
  // WebGPU 本地模型（WebLLM）：不经 HTTP，浏览器内推理；usage 为真实 token 数
  if (ai.apiType === 'webllm') {
    const { text, usage } = await requestWebllmCompletion(ai, { prefix, suffix, signal });
    const cleaned = cleanCompletion(text, suffix);
    onProgress?.(cleaned);
    if (onUsage) {
      onUsage(usage
        ? { prompt: usage.prompt_tokens, completion: usage.completion_tokens, estimated: false }
        : { prompt: 0, completion: estimateTokens(cleaned), estimated: true });
    }
    return cleaned;
  }
  const spec = buildCompletionRequest(ai, prefix, suffix);
  // 思考深度（m:2 起由 aiAssign.completion 下发）：仅 openai-chat 类 body 生效，
  // 其余类型/格式存储但忽略（FIM 补全不需要 reasoning 字段）
  applyThinking(spec.body, ai.thinking, ai.apiType === 'openai-chat' ? 'openai' : undefined);
  const response = await send(spec, {
    useProxy: ai.useProxy,
    signal,
    suffix,
    onProgress,
    streamIdleTimeoutMs,
    finishGraceMs,
  });
  const rawText = response.streamed
    ? response.text
    : parseCompletionResponse(ai, response.data);
  const text = cleanCompletion(rawText, suffix);
  // A stream can finish without a text delta (or a server can return JSON
  // despite stream:true). Always expose the final cleaned cumulative value.
  if (onProgress && !response.streamed) onProgress(text);
  if (onUsage) {
    const used = response.streamed ? response.usage : parseUsage(ai, response.data);
    if (used) {
      onUsage({ ...used, estimated: false });
    } else {
      // 响应未带 usage：按完整请求文本 + 输出估算（含系统提示/模板开销）
      const reqText = ai.apiType === 'openai-chat'
        ? `${CHAT_SYSTEM_PROMPT}\n${spec.body.messages.map((m) => m.content).join('\n')}`
        : String(spec.body.prompt ?? '');
      onUsage({ prompt: estimateTokens(reqText), completion: estimateTokens(text), estimated: true });
    }
  }
  return text;
}

/** 拉取模型列表（Ollama /api/tags 或 OpenAI 兼容 /models）。
 *  15s 硬超时（审查 2026-11-09 AI-6）：旧实现无超时,端点挂起时「测试连接」
 *  永远卡在 testing,按钮保持禁用只能刷新页面。 */
export async function fetchModelList(ai) {
  const base = String(ai?.baseUrl || '').trim();
  if (!base) {
    throw new Error('尚未配置接口地址（Base URL），请先在上方添加并选择服务商');
  }
  const headers = {};
  if (ai.apiKey) headers.Authorization = `Bearer ${ai.apiKey}`;
  const isOllama = ai.apiType === 'ollama';
  const url = modelListUrl(ai);
  const spec = { url, method: 'GET', headers };
  const signal = AbortSignal.timeout(15000);

  const parseModels = (d) => {
    if (isOllama && Array.isArray(d?.models)) {
      return d.models.map((m) => m.name).filter(Boolean);
    }
    const arr = Array.isArray(d) ? d : Array.isArray(d?.data) ? d.data : Array.isArray(d?.models) ? d.models : [];
    return arr.map((m) => (typeof m === 'string' ? m : m?.id || m?.name)).filter(Boolean);
  };

  let data;
  if (ai.useProxy && !ai.proxyLocal) {
    const res = await fetch(PROXY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(spec),
      signal,
    });
    data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 403) {
        const directRes = await fetch(url, { headers, signal });
        const directData = await directRes.json().catch(() => ({}));
        if (!directRes.ok) {
          throw new Error(directData?.error?.message || `HTTP ${directRes.status}`);
        }
        return parseModels(directData);
      }
      throw new Error(data?.error || `HTTP ${res.status}`);
    }
  } else {
    const res = await fetch(url, { headers, signal });
    data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error?.message || `HTTP ${res.status}`);
    }
  }
  return parseModels(data);
}
