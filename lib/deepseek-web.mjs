/**
 * DeepSeek 网页版（chat.deepseek.com）对话核心：PoW、会话、SSE 流与多轮映射。
 *
 * 与「站内 AI」（OpenAI / Anthropic 兼容接口）共用同一套 chat worker 编排，
 * 这里只负责把 `messages` 翻译成 DeepSeek 网页接口请求：
 *   POST /api/v0/chat/create_pow_challenge → 解 PoW（WASM）
 *   POST /api/v0/chat_session/create       → 新建会话
 *   POST /api/v0/chat/completion           → 流式 SSE（THINK / RESPONSE 增量）
 *   POST /api/v0/chat/stop_stream          → 停止生成
 *
 * 所有网络请求都通过注入的 `request` 发出（浏览器端由扩展代理转发并附带
 * chat.deepseek.com 的登录凭据与 Cookie），因此本模块在 Node 单测中可用
 * 模拟 transport 完整覆盖，不直接触碰 window / localStorage。
 */

import { DeepSeekStreamState, SSEAccumulator } from './deepseek-sse.mjs';

export const DEEPSEEK_ORIGIN = 'https://chat.deepseek.com';

export const DEEPSEEK_MODELS = Object.freeze([
  {
    id: 'deepseek-chat',
    label: 'DeepSeek 快速模式',
    description: '不开启深度思考与联网搜索',
    model_type: 'default',
    thinking: false,
    search: false,
  },
  {
    id: 'deepseek-reasoner',
    label: 'DeepSeek 深度思考',
    description: '返回思考过程，不开启联网搜索',
    model_type: 'default',
    thinking: true,
    search: false,
  },
  {
    id: 'deepseek-search',
    label: 'DeepSeek 联网搜索',
    description: '触发网页搜索并给出引用',
    model_type: 'default',
    thinking: false,
    search: true,
  },
  {
    id: 'deepseek-reasoner-search',
    label: 'DeepSeek 深度思考 + 联网搜索',
    description: '开启深度思考与联网搜索',
    model_type: 'default',
    thinking: true,
    search: true,
  },
]);

export const DEFAULT_DEEPSEEK_MODEL = DEEPSEEK_MODELS[0].id;
export const DEEPSEEK_MODEL_IDS = Object.freeze(DEEPSEEK_MODELS.map((item) => item.id));

const MODEL_BY_ID = new Map(DEEPSEEK_MODELS.map((item) => [item.id, item]));

const MODEL_ALIASES = {
  deepseek: 'deepseek-chat',
  'deepseek-v3': 'deepseek-chat',
  'deepseek-v3.2': 'deepseek-chat',
  'deepseek-chat-v3': 'deepseek-chat',
  'deepseek-default': 'deepseek-chat',
  'deepseek-web': 'deepseek-chat',
  'deepseek-r1': 'deepseek-reasoner',
  'deepseek-deepthink': 'deepseek-reasoner',
  'deepseek-think': 'deepseek-reasoner',
  default: 'deepseek-chat',
};

/** 请求经过网页端 → 扩展代理时的错误（保留上游 biz_code / 登录态标记）。 */
export class DeepSeekWebError extends Error {
  constructor(message, info = {}) {
    super(message);
    this.name = 'DeepSeekWebError';
    this.status = info.status ?? null;
    this.bizCode = info.bizCode ?? null;
    this.bizMsg = info.bizMsg ?? null;
    this.code = info.code ?? null;
    this.needLogin = Boolean(info.needLogin);
    this.raw = info.raw ?? null;
  }
}

function toBool(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase();
    if (['1', 'true', 'yes', 'on', 'enable', 'enabled'].includes(v)) return true;
    if (['0', 'false', 'no', 'off', 'disable', 'disabled', ''].includes(v)) return false;
  }
  return Boolean(value);
}

/** 解析模型 / 思考 / 搜索开关（模型 ID 优先，未知名称按含 think/r1/reason 推断）。 */
export function resolveDeepSeekSelection(input = {}) {
  const requested = String(input.model || DEFAULT_DEEPSEEK_MODEL).trim();
  const canonical = MODEL_ALIASES[requested] || requested;
  let def = MODEL_BY_ID.get(canonical);
  if (!def) {
    const lower = canonical.toLowerCase();
    def =
      DEEPSEEK_MODELS.find((item) => item.id === lower) ||
      (lower.includes('reason') || lower.includes('r1') || lower.includes('think')
        ? MODEL_BY_ID.get('deepseek-reasoner')
        : MODEL_BY_ID.get('deepseek-chat'));
  }
  // 站内 AI 的 cfg 也带 thinking: 'off'（思考强度），不能覆盖 DeepSeek 模型自带的深度思考开关
  const thinkingInput =
    input.thinking_enabled ??
    (typeof input.thinking === 'boolean' || typeof input.thinking === 'number' ? input.thinking : undefined);
  const searchInput =
    input.search_enabled ??
    (typeof input.search === 'boolean' || typeof input.search === 'number' ? input.search : undefined);
  const thinking = toBool(thinkingInput ?? def.thinking);
  const search = toBool(searchInput ?? def.search);
  const modelType = String(input.model_type || def.model_type || 'default');
  return { requested, modelId: def.id, modelType, thinking, search };
}

function extractText(content) {
  if (content == null) return '';
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (!part || typeof part !== 'object') return '';
        if (part.type === 'text' || part.type === 'input_text' || part.type === 'output_text') {
          return part.text ?? '';
        }
        return '';
      })
      .join('');
  }
  if (typeof content === 'object') {
    if (typeof content.text === 'string') return content.text;
    return JSON.stringify(content);
  }
  return String(content);
}

export function normalizeMessages(messages) {
  const list = Array.isArray(messages) ? messages : [];
  return list.map((m) => ({
    role: String(m?.role || 'user'),
    content: extractText(m?.content),
  }));
}

/**
 * 新建 DeepSeek 会话时，把 system 提示词与更早的对话历史折叠进首条 prompt
 * （网页版 completion 接口只接受单条 prompt）。
 */
export function buildSeedPrompt(prevMessages, lastUserText) {
  const prev = Array.isArray(prevMessages) ? prevMessages : [];
  if (!prev.length) return lastUserText;
  const systemParts = [];
  const rest = [];
  for (const m of prev) {
    if (m.role === 'system' || m.role === 'developer') {
      if (String(m.content || '').trim()) systemParts.push(String(m.content).trim());
    } else {
      rest.push(m);
    }
  }
  if (!rest.length) {
    return `[系统指令]\n${systemParts.join('\n\n')}\n\n[当前用户消息]\n${lastUserText}`;
  }
  const lines = rest.map((m) => {
    const roleLabel = m.role === 'assistant' ? '助手' : m.role === 'user' ? '用户' : m.role;
    return `${roleLabel}: ${m.content}`;
  });
  const sections = [];
  if (systemParts.length) sections.push(`[系统指令]\n${systemParts.join('\n\n')}`);
  sections.push(`[对话历史]\n${lines.join('\n')}`);
  sections.push(`[当前用户消息]\n${lastUserText}`);
  return sections.join('\n\n');
}

function bytesToBase64(bytes) {
  if (typeof btoa === 'function') {
    let text = '';
    for (const byte of bytes) text += String.fromCharCode(byte);
    return btoa(text);
  }
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  throw new Error('当前环境不支持 Base64 编码');
}

async function sha256Hex(text) {
  const data = new TextEncoder().encode(String(text));
  if (globalThis.crypto?.subtle) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  }
  throw new Error('当前环境不支持 SHA-256');
}

export async function deepSeekConversationKey(normalizedPrefix, modelType) {
  return sha256Hex(JSON.stringify([normalizedPrefix, modelType || 'default']));
}

/* ------------------------------------------------------------------ */
/* PoW（工作量证明）：原站 sha3_wasm_bg.wasm 求解                      */
/* ------------------------------------------------------------------ */

let wasmExportsPromise = null;

export async function loadDeepSeekPowWasm(url = '/deepseek/sha3_wasm_bg.wasm') {
  if (!wasmExportsPromise) {
    wasmExportsPromise = fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`加载 PoW 求解器失败（HTTP ${res.status}）`);
        return res.arrayBuffer();
      })
      .then((buf) => WebAssembly.instantiate(buf, {}))
      .then((result) => result.instance.exports)
      .catch((err) => {
        wasmExportsPromise = null;
        throw err;
      });
  }
  return wasmExportsPromise;
}

function writeWasmString(exports, text, encoder) {
  const bytes = encoder.encode(text);
  const ptr = exports.__wbindgen_export_0(bytes.length, 1) >>> 0;
  new Uint8Array(exports.memory.buffer).subarray(ptr, ptr + bytes.length).set(bytes);
  return { ptr, len: bytes.length };
}

/** 用原站 WASM 求解 create_pow_challenge 返回的 challenge。 */
export async function solveDeepSeekPow(challenge, loader = loadDeepSeekPowWasm) {
  if (!challenge || typeof challenge.challenge !== 'string' || typeof challenge.salt !== 'string') {
    throw new DeepSeekWebError('DeepSeek 返回了无效的 PoW 挑战');
  }
  const exports = await loader();
  const encoder = new TextEncoder();
  const challengeStr = writeWasmString(exports, challenge.challenge, encoder);
  const prefixStr = writeWasmString(exports, `${challenge.salt}_${challenge.expire_at}_`, encoder);
  const retptr = exports.__wbindgen_add_to_stack_pointer(-16);
  try {
    exports.wasm_solve(
      retptr,
      challengeStr.ptr,
      challengeStr.len,
      prefixStr.ptr,
      prefixStr.len,
      challenge.difficulty,
    );
    const view = new DataView(exports.memory.buffer);
    const ok = view.getInt32(retptr, true);
    const answer = view.getFloat64(retptr + 8, true);
    if (!ok || !Number.isFinite(answer)) throw new DeepSeekWebError('PoW 求解失败');
    return answer;
  } finally {
    exports.__wbindgen_add_to_stack_pointer(16);
  }
}

/** 生成 X-DS-PoW-Response 请求头（base64(JSON)）。 */
export function buildDeepSeekPowHeader(challenge, answer, targetPath) {
  const payload = {
    algorithm: challenge.algorithm,
    challenge: challenge.challenge,
    salt: challenge.salt,
    answer,
    signature: challenge.signature,
    target_path: targetPath,
  };
  return bytesToBase64(new TextEncoder().encode(JSON.stringify(payload)));
}

/* ------------------------------------------------------------------ */
/* 会话映射存储（localStorage，设备本地数据）                          */
/* ------------------------------------------------------------------ */

export const DEEPSEEK_STORE_KEY = 'ac-deepseek-conv-v1';
const MAX_CONVERSATIONS = 200;

export function createDeepSeekStore(storage) {
  const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  let cache = null;

  function read() {
    if (cache) return cache;
    cache = { conversations: {} };
    try {
      const raw = store?.getItem?.(DEEPSEEK_STORE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && parsed.conversations && typeof parsed.conversations === 'object') {
          cache = { conversations: parsed.conversations };
        }
      }
    } catch {}
    return cache;
  }

  function write() {
    try {
      store?.setItem?.(DEEPSEEK_STORE_KEY, JSON.stringify(cache));
    } catch {}
  }

  return {
    get(key) {
      const entry = read().conversations[key];
      return entry && typeof entry.sessionId === 'string' ? entry : null;
    },
    set(key, entry) {
      const data = read();
      data.conversations[key] = { ...entry, updatedAt: entry.updatedAt || Date.now() };
      const keys = Object.keys(data.conversations);
      if (keys.length > MAX_CONVERSATIONS) {
        keys
          .sort((a, b) => (data.conversations[a].updatedAt || 0) - (data.conversations[b].updatedAt || 0))
          .slice(0, keys.length - MAX_CONVERSATIONS)
          .forEach((k) => delete data.conversations[k]);
      }
      write();
    },
    clear() {
      cache = { conversations: {} };
      try {
        store?.removeItem?.(DEEPSEEK_STORE_KEY);
      } catch {}
    },
  };
}

/* ------------------------------------------------------------------ */
/* 网页接口客户端                                                      */
/* ------------------------------------------------------------------ */

function headerValue(headers, name) {
  if (!headers) return '';
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return String(v ?? '');
  }
  return '';
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function envelopeError(json, status) {
  const top = json?.data;
  const bizCode = top?.biz_code ?? json?.code ?? null;
  const bizMsg = top?.biz_msg || json?.msg || 'DeepSeek 请求失败';
  const rateLimit = /rate.?limit|too.?many|频繁/i.test(String(bizMsg));
  return new DeepSeekWebError(
    `${bizMsg}（biz_code=${bizCode ?? '?'}）`,
    { status, code: json?.code ?? null, bizCode, bizMsg, needLogin: status === 401, raw: json, rateLimit },
  );
}

function throwEnvelope(json, status) {
  if (status === 401) {
    throw new DeepSeekWebError('DeepSeek 登录已失效（HTTP 401），请在已登录的 chat.deepseek.com 页面同步登录态后重试', {
      status,
      needLogin: true,
      raw: json,
    });
  }
  const top = json?.data;
  if (json?.code === 0 && top && top.biz_code === 0) return;
  throw envelopeError(json, status);
}

function isInvalidSessionError(err) {
  if (!(err instanceof DeepSeekWebError)) return false;
  // COMPLETION_ERROR_CODE: INVALID_SESSION_ID=1, PARENT_ROLE_NOT_ASSISTANT=2, PARENT_NOT_FOUND=5
  return err.bizCode === 1 || err.bizCode === 2 || err.bizCode === 5;
}

/**
 * 网页版 DeepSeek 客户端。`request({path, method, body, headers, signal, onText})`
 * 返回 `{ status, headers, text }`；流式响应期间会多次调用 `onText(累计全文)`。
 */
export class DeepSeekWebClient {
  constructor({ request, solvePow = solveDeepSeekPow } = {}) {
    if (typeof request !== 'function') throw new Error('DeepSeekWebClient: 缺少 request 传输函数');
    this.request = request;
    this.solvePow = solvePow;
  }

  async apiJson(path, { method = 'GET', body, headers = {}, signal } = {}) {
    const finalHeaders = { accept: '*/*', ...headers };
    let payload;
    if (body !== undefined) {
      payload = JSON.stringify(body);
      if (!finalHeaders['content-type'] && !finalHeaders['Content-Type']) {
        finalHeaders['content-type'] = 'application/json';
      }
    }
    const res = await this.request({ path, method, body: payload, headers: finalHeaders, signal });
    const json = safeJson(res.text);
    if (!json) {
      const snippet = String(res.text || '').replace(/\s+/g, ' ').slice(0, 200);
      throw new DeepSeekWebError(`DeepSeek 返回了非 JSON 响应（HTTP ${res.status}）：${snippet}`, {
        status: res.status,
        needLogin: res.status === 401,
        raw: String(res.text || '').slice(0, 2000),
      });
    }
    throwEnvelope(json, res.status);
    return json?.data?.biz_data ?? null;
  }

  async getPowHeader(targetPath, { signal } = {}) {
    const data = await this.apiJson('/api/v0/chat/create_pow_challenge', {
      method: 'POST',
      body: { target_path: targetPath },
      signal,
    });
    const challenge = data?.challenge;
    if (!challenge) throw new DeepSeekWebError('create_pow_challenge 未返回 challenge');
    const answer = await this.solvePow(challenge);
    return buildDeepSeekPowHeader(challenge, answer, targetPath);
  }

  /**
   * 发起 completion 类流式请求。非 SSE 响应（通常是 JSON 错误或 PoW 过期）
   * 会用新的 PoW 重试一次；返回最终原始响应。
   */
  async chatStreamRaw(path, body, { powTarget = '/api/v0/chat/completion', signal, onEvent } = {}) {
    const attempt = async () => {
      const powHeader = powTarget ? await this.getPowHeader(powTarget, { signal }) : null;
      const headers = { accept: '*/*', 'content-type': 'application/json' };
      if (powHeader) headers['x-ds-pow-response'] = powHeader;
      let acc = null;
      const emit = (events) => {
        if (!onEvent) return;
        for (const evt of events) onEvent(evt);
      };
      const res = await this.request({
        path,
        method: 'POST',
        body: JSON.stringify(body),
        headers,
        signal,
        onText: (fullText) => {
          if (!acc) acc = new SSEAccumulator();
          emit(acc.push(fullText));
        },
      });
      if (acc) emit(acc.finish(res.text || ''));
      return res;
    };

    const res = await attempt();
    const contentType = headerValue(res.headers, 'content-type');
    if (contentType.includes('event-stream')) return res;

    const json = safeJson(res.text);
    if (!json || res.status === 401) return res;
    const top = json?.data;
    const bizCode = top?.biz_code ?? json?.code ?? null;
    if (bizCode === 7) return res; // 上游限流，重试只会继续撞限流
    if (/rate.?limit|too.?many|频繁/i.test(String(top?.biz_msg || json?.msg || ''))) return res;
    // PoW 只能用一次 / 挑战过期：换新挑战重试一次
    return attempt();
  }

  async createSession({ signal } = {}) {
    const data = await this.apiJson('/api/v0/chat_session/create', { method: 'POST', body: {}, signal });
    const session = data?.chat_session;
    if (!session?.id) throw new DeepSeekWebError('DeepSeek 新建会话失败');
    return session;
  }

  async stopStream(sessionId, messageId) {
    return this.apiJson('/api/v0/chat/stop_stream', {
      method: 'POST',
      body: { chat_session_id: sessionId, message_id: messageId },
    });
  }

  async historyMessages(sessionId, { signal } = {}) {
    const query = `chat_session_id=${encodeURIComponent(sessionId)}`;
    return this.apiJson(`/api/v0/chat/history_messages?${query}`, { signal });
  }

  async currentUser({ signal } = {}) {
    return this.apiJson('/api/v0/users/current', { signal });
  }
}

/**
 * 执行一轮 DeepSeek 网页对话（由 chat worker 的 sendChat 接口调用）。
 *
 * @param {object} args
 * @param {{role:string,content:any}[]} args.messages  与站内 AI 相同的消息数组
 * @param {{model?:string}} args.cfg
 * @param {(delta:string, content:string, reasoning:string)=>void} [args.onDelta]
 * @param {AbortSignal} [args.signal]
 * @param {DeepSeekWebClient} args.client
 * @param {ReturnType<typeof createDeepSeekStore>} [args.store]
 * @returns {Promise<string>} 最终正文（已剥离思考片段，与站内 AI 返回口径一致）
 */
export async function runDeepSeekChat({ messages, cfg, onDelta, signal, client, store }) {
  if (!client) throw new DeepSeekWebError('DeepSeek 客户端未初始化');
  const normalized = normalizeMessages(messages);
  let lastUserIndex = -1;
  for (let i = normalized.length - 1; i >= 0; i -= 1) {
    if (normalized[i].role === 'user') {
      lastUserIndex = i;
      break;
    }
  }
  if (lastUserIndex < 0) throw new DeepSeekWebError('缺少用户消息');
  const upToLastUser = normalized.slice(0, lastUserIndex + 1);
  const prevMessages = upToLastUser.slice(0, -1);
  const lastMessage = upToLastUser[upToLastUser.length - 1];
  if (!String(lastMessage.content || '').trim()) throw new DeepSeekWebError('用户消息为空');

  const sel = resolveDeepSeekSelection(cfg || {});
  const conv = store || null;

  const baseKey = await deepSeekConversationKey(prevMessages, sel.modelType);
  let binding = conv?.get?.(baseKey) || null;
  let sessionId = binding?.sessionId || null;
  let parentMessageId = binding?.parentMessageId ?? null;
  let createdNewSession = false;
  let prompt = lastMessage.content;
  if (!sessionId) {
    const session = await client.createSession({ signal });
    sessionId = session.id;
    parentMessageId = null;
    createdNewSession = true;
    prompt = buildSeedPrompt(prevMessages, lastMessage.content);
  }

  let latestState = null;

  const execute = async (promptText, parentId) => {
    const state = new DeepSeekStreamState();
    latestState = state;
    const body = {
      chat_session_id: sessionId,
      parent_message_id: parentId ?? null,
      model_type: sel.modelType,
      prompt: promptText,
      ref_file_ids: [],
      thinking_enabled: Boolean(sel.thinking),
      search_enabled: Boolean(sel.search),
      action: null,
      preempt: false,
    };
    const res = await client.chatStreamRaw('/api/v0/chat/completion', body, {
      powTarget: '/api/v0/chat/completion',
      signal,
      onEvent: (evt) => {
        const out = state.applyEvent(evt);
        if (out?.type === 'delta' && (out.content || out.reasoning)) {
          onDelta?.(out.content || '', state.content, state.reasoning);
        }
      },
    });
    if (res.status === 401) {
      throw new DeepSeekWebError('DeepSeek 登录已失效（HTTP 401），请在已登录的 chat.deepseek.com 页面同步登录态后重试', {
        status: 401,
        needLogin: true,
      });
    }
    const contentType = headerValue(res.headers, 'content-type');
    if (!contentType.includes('event-stream')) {
      const json = safeJson(res.text);
      if (json) throwEnvelope(json, res.status);
      const snippet = String(res.text || '').replace(/\s+/g, ' ').slice(0, 200);
      throw new DeepSeekWebError(`DeepSeek 返回了无法识别的内容（HTTP ${res.status}）：${snippet}`, {
        status: res.status,
        raw: String(res.text || '').slice(0, 2000),
      });
    }
    return state;
  };

  let state;
  try {
    try {
      state = await execute(prompt, parentMessageId);
    } catch (err) {
      if (signal?.aborted) throw err;
      if (!createdNewSession && binding && isInvalidSessionError(err)) {
        // 会话或父消息失效：新建 DeepSeek 会话并折叠本地历史后重试一次
        const session = await client.createSession({ signal });
        sessionId = session.id;
        parentMessageId = null;
        createdNewSession = true;
        binding = null;
        prompt = buildSeedPrompt(prevMessages, lastMessage.content);
        state = await execute(prompt, null);
      } else {
        throw err;
      }
    }
  } catch (err) {
    if (signal?.aborted) {
      const responseMessageId = latestState?.ready?.responseMessageId ?? latestState?.response?.message_id ?? null;
      void stopDeepSeekStream(client, sessionId, responseMessageId);
    }
    throw err;
  }

  const hintError = state.hint && state.hint.type === 'error' && !state.content.trim();
  const responseMessageId = state.ready?.responseMessageId ?? state.response?.message_id ?? null;
  if (hintError) {
    const text = [state.hint.content, state.hint.finish_reason].filter(Boolean).join(' ');
    throw new DeepSeekWebError(text || 'DeepSeek 返回错误提示', {
      bizCode: state.hint.finish_reason || null,
      bizMsg: state.hint.content || null,
      needLogin: /login|登录|token/i.test(text),
      raw: state.hint,
    });
  }

  const finalContent = state.content;
  if (responseMessageId != null && !signal?.aborted) {
    const nextMessages = [...upToLastUser, { role: 'assistant', content: finalContent }];
    const nextKey = await deepSeekConversationKey(nextMessages, sel.modelType);
    conv?.set?.(nextKey, {
      sessionId,
      parentMessageId: responseMessageId,
      modelType: sel.modelType,
      updatedAt: Date.now(),
    });
  }
  if (!finalContent.trim() && !state.reasoning.trim()) {
    throw new DeepSeekWebError('DeepSeek 返回了空响应');
  }
  return finalContent;
}

/** 停止生成（尽力而为）：读取流中已拿到的 response_message_id 调 stop_stream。 */
export async function stopDeepSeekStream(client, sessionId, responseMessageId) {
  if (!client || !sessionId || responseMessageId == null) return;
  try {
    await client.stopStream(sessionId, responseMessageId);
  } catch {}
}
