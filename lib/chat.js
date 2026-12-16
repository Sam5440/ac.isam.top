'use client';

/**
 * AI 对话：OpenAI 兼容 /chat/completions 与 Anthropic /v1/messages。
 * 默认流式，按模块设置直连或经 /api/ai/proxy 转发。
 */

import { applyThinking, buildProviderRequest, isLocalHost, normalizeBaseUrl, resolveModuleCfg } from './ai-providers.js';
import { DEFAULT_DEEPSEEK_MODEL } from './deepseek-web.mjs';

/** 对话来源：默认 DeepSeek 网页版（经扩展代理），也可在设置中改为站内 AI。 */
export function resolveChatSource(settings) {
  const value = settings?.chat?.source;
  if (value === 'deepseek') return 'deepseek';
  return 'inline';
}

/**
 * 从全局 AI 服务商解析 Chat 实际使用的接口配置（服务商在设置 →「AI 服务商」
 * 统一配置，对话只能挑选服务商与其模型列表中的模型）。模型未挑选时回退
 * 服务商模型列表第一个。direct = !cfg.proxy（混合内容强制转发/用户开关均在此生效）。
 * 对话来源为 DeepSeek 时返回独立的网页对话配置（模型为 DeepSeek 网页模型 ID）。
 */
export function resolveChatCfg(settings) {
  if (resolveChatSource(settings) === 'deepseek') {
    const model = settings?.chat?.deepseekModel || DEFAULT_DEEPSEEK_MODEL;
    return {
      source: 'deepseek',
      model,
      thinking: 'off',
      baseUrl: '',
      apiKey: '',
      apiFormat: 'openai',
      proxy: false,
      proxyForced: false,
      direct: false,
    };
  }
  const cfg = resolveModuleCfg(settings, 'chat');
  if (!cfg.model) {
    const providers = settings?.aiProviders || { list: [], activeId: null };
    const assign = settings?.aiAssign?.chat || {};
    const id = !assign.providerId || assign.providerId === 'auto' ? providers.activeId : assign.providerId;
    const p = (providers.list || []).find((q) => q.id === id);
    cfg.model = p?.models?.[0] || '';
  }
  return { ...cfg, source: 'inline', direct: !cfg.proxy };
}

export function chatReady(cfg) {
  // DeepSeek 网页版不依赖服务商 API Key，实际可用性由扩展连接状态控制。
  if (cfg?.source === 'deepseek') return true;
  return !!(cfg?.baseUrl && (cfg?.apiKey || isLocalHost(cfg.baseUrl)) && cfg?.model);
}

function chatRequest(cfg, messages, stream) {
  if (cfg.apiFormat !== 'anthropic') {
    const headers = { 'Content-Type': 'application/json' };
    if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
    const body = { model: cfg.model, messages, stream };
    applyThinking(body, cfg.thinking, 'openai');
    return { url: `${normalizeBaseUrl(cfg.baseUrl)}/chat/completions`, headers, body };
  }

  const spec = buildProviderRequest(cfg, {
    model: cfg.model,
    messages: messages.filter((message) => message.role !== 'system'),
    maxTokens: 8192,
    stream,
  });
  const { body } = spec;
  delete body.temperature;
  const system = messages.filter((message) => message.role === 'system').map((message) => message.content);
  if (system.length) body.system = system.join('\n\n');
  if (cfg.direct) spec.headers['anthropic-dangerous-direct-browser-access'] = 'true';
  if (cfg.thinking && cfg.thinking !== 'off') {
    const deepseek = /deepseek-/i.test(cfg.model);
    const adaptive = /claude-(?:\w+-(?:4[-.][6-9]|[5-9])\b|mythos-preview)/i.test(cfg.model);
    if (adaptive || deepseek) {
      body.thinking = { type: deepseek ? 'enabled' : 'adaptive' };
      body.output_config = { effort: cfg.thinking };
    } else {
      applyThinking(body, cfg.thinking, 'anthropic');
      body.max_tokens = body.thinking.budget_tokens + 8192;
    }
  }
  return spec;
}

/**
 * 剥离正文中的 <think>…</think>（成对删除；未闭合时丢弃 <think> 起的
 * 全部残余）。与 lib/ai/providers.js cleanCompletion 的 think 规则一致。
 */
export function stripThink(text) {
  const s = String(text || '');
  return s.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<think>[\s\S]*$/i, '');
}

/**
 * SSE delta 行解析（纯函数，供 streamContent 与单测复用）。
 * state 跨行维护：{ content, reasoning, inThink, pending }。
 * - delta.reasoning_content / delta.reasoning → 累加 reasoning；
 * - 正文 <think>…</think>（含未闭合流式中间态）内的增量进 reasoning
 *   而非 content；标签可能被 chunk 边界切断，尾部的疑似标签前缀暂存
 *   pending，留到下一 delta 或流结束时判定。
 * 返回新 state；调用方据 state.content / state.reasoning 回调。
 */
export function parseSseDelta(payload, state) {
  const st = {
    content: state?.content || '',
    reasoning: state?.reasoning || '',
    inThink: Boolean(state?.inThink),
    pending: state?.pending || '',
  };
  let event;
  try {
    // 兼容整行（'data: {...}'）与已剥前缀的 payload 两种入参
    const raw = payload.startsWith('data:') ? payload.slice(5).trim() : payload;
    if (raw === '[DONE]') return { ...st, done: true };
    event = JSON.parse(raw);
  } catch {
    return st;
  }
  if (event?.error) throw new Error(errorText(event));
  if (event?.type === 'message_stop') return { ...st, done: true };
  if (event?.type === 'content_block_delta' || event?.type === 'content_block_start') {
    const block = event.delta || event.content_block;
    if (typeof block?.thinking === 'string') st.reasoning += block.thinking;
    if (typeof block?.text === 'string') st.content += block.text;
    return st;
  }
  return applyChatDelta(st, event?.choices?.[0]?.delta);
}

function applyChatDelta(st, delta) {
  if (!delta) return st;

  const rDelta =
    typeof delta.reasoning_content === 'string'
      ? delta.reasoning_content
      : typeof delta.reasoning === 'string'
        ? delta.reasoning
        : '';
  if (rDelta) st.reasoning += rDelta;

  const cDelta = typeof delta.content === 'string' ? delta.content : '';
  if (!cDelta) return st;

  const OPEN = '<think>';
  const CLOSE = '</think>';
  /** 尾部是否为 tag 的前缀（可能被下一 chunk 补全），返回需暂存的长度。 */
  const tagPrefixLen = (low, tag) => {
    for (let k = Math.min(tag.length - 1, low.length); k >= 1; k--) {
      if (low.endsWith(tag.slice(0, k))) return k;
    }
    return 0;
  };

  let buf = st.pending + cDelta;
  for (;;) {
    const low = buf.toLowerCase();
    if (!st.inThink) {
      const open = low.indexOf(OPEN);
      if (open >= 0) {
        st.content += buf.slice(0, open);
        st.inThink = true;
        buf = buf.slice(open + OPEN.length);
        continue;
      }
      const hold = tagPrefixLen(low, OPEN);
      st.content += hold ? buf.slice(0, buf.length - hold) : buf;
      buf = hold ? buf.slice(buf.length - hold) : '';
      break;
    }
    const close = low.indexOf(CLOSE);
    if (close >= 0) {
      st.reasoning += buf.slice(0, close);
      st.inThink = false;
      buf = buf.slice(close + CLOSE.length);
      continue;
    }
    const hold = tagPrefixLen(low, CLOSE);
    st.reasoning += hold ? buf.slice(0, buf.length - hold) : buf;
    buf = hold ? buf.slice(buf.length - hold) : '';
    break;
  }
  st.pending = buf;
  return st;
}

function errorText(data) {
  return (typeof data?.error === 'string' ? data.error : data?.error?.message) || '服务商返回错误';
}

async function readError(res) {
  let msg = `HTTP ${res.status}`;
  try {
    // 代理自产错误形如 {error: "string"}（route.js）,上游错误形如
    // {error: {message}} —— 两种形态都取到（AI-15:旧实现只认后者,
    // 用户看到裸 "HTTP 502" 而不是 "upstream timeout"）
    const body = await res.json();
    if (body?.error) msg = errorText(body);
  } catch {}
  return new Error(msg);
}

/**
 * 流式 SSE 解析：data: {...} 行 → choices[0].delta。正文与思考增量分别
 * 累加（reasoning_content 字段或 <think>…</think> 标签两种来源），
 * 结束后剥掉残余 think 标签。onDelta(contentDelta, contentFull, reasoningFull)。
 */
async function streamContent(res, onDelta) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let done = false;
  let state = { content: '', reasoning: '', inThink: false };
  const handleLine = (line) => {
    if (!line.startsWith('data:')) return false;
    const prevContent = state.content;
    const prevReasoning = state.reasoning;
    state = parseSseDelta(line, state);
    if (state.content !== prevContent || state.reasoning !== prevReasoning) {
      onDelta?.(state.content.slice(prevContent.length), state.content, state.reasoning);
    }
    return state.done;
  };
  for (;;) {
    const r = await reader.read();
    if (r.done) {
      done = true;
      break;
    }
    buf += decoder.decode(r.value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (handleLine(line)) {
        // [DONE]：显式断开,不拖到上游自然关闭（AI-16）
        reader.cancel().catch(() => {});
        return finish(state, onDelta);
      }
    }
  }
  if (done && buf.trim()) {
    // 末尾无换行的最后一条 data 事件不丢（AI-16:旧实现丢弃残留 buf）
    handleLine(buf.trim());
  }
  return finish(state, onDelta);
}

/** 流结束：冲刷 pending 残尾，剥 think 标签后回调最终全文。 */
function finish(state, onDelta) {
  // 未闭合 <think> 的 pending 残尾归属思考；思考态外的 pending 是普通正文
  const tail = state.pending || '';
  const content = stripThink(state.content + (state.inThink ? '' : tail));
  const reasoning = state.reasoning + (state.inThink ? tail : '');
  if (content !== state.content || reasoning !== state.reasoning) {
    onDelta?.(content, content, reasoning);
  }
  return content;
}

/**
 * 发起一轮对话。messages: [{role, content}]；
 * onDelta(contentDelta, contentFull, reasoningFull) 流式回调（reasoningFull
 * 为思考过程累计文本，无思考模型恒为空串，旧两参调用方天然兼容）。
 * 返回完整回复文本（已剥 <think> 标签）。
 */
export async function sendChat({ messages, cfg, onDelta, signal }) {
  const request = (stream) => {
    const spec = chatRequest(cfg, messages, stream);
    return fetch(cfg.direct ? spec.url : '/api/ai/proxy', {
      method: 'POST',
      headers: cfg.direct ? spec.headers : { 'Content-Type': 'application/json' },
      body: JSON.stringify(cfg.direct ? spec.body : spec),
      signal,
    });
  };

  let res = await request(true);
  if (!res.ok) {
    const firstErr = await readError(res);
    if (cfg.thinking && cfg.thinking !== 'off' && /reasoning[_ ]?effort|thinking|budget_tokens|output_config|思考强度/i.test(firstErr.message)) {
      throw new Error(`请将思考强度切换为「自动」后重试。${firstErr.message}`);
    }
    if (signal?.aborted || [401, 403, 404, 413, 429].includes(res.status)) throw firstErr;
    try {
      res = await request(false);
    } catch (e) {
      // 降级失败抛第一次的错;两者都留(AI-15:第二次真实原因不再被丢弃)
      throw firstErr?.message && e?.message && e.message !== firstErr.message
        ? new Error(`${firstErr.message}（流式降级亦失败：${e.message}）`)
        : firstErr;
    }
    if (!res.ok) throw firstErr;
  }

  const ct = res.headers.get('content-type') || '';
  let out;
  if (ct.includes('text/event-stream') && res.body) {
    out = await streamContent(res, onDelta);
  } else {
    const data = await res.json();
    if (data?.error) throw new Error(errorText(data));
    const choice = data?.choices?.[0];
    const blocks = Array.isArray(data?.content) ? data.content : [];
    const delta = choice?.message || {
      content: choice?.text ?? blocks.map((block) => block.text || '').join(''),
      reasoning: blocks.map((block) => block.thinking || '').join(''),
    };
    const state = applyChatDelta({ content: '', reasoning: '', pending: '', inThink: false }, delta);
    out = finish(state);
    onDelta?.(out, out, state.reasoning + (state.inThink ? state.pending : ''));
  }
  if (!out.trim()) throw new Error('空响应');
  return out;
}
