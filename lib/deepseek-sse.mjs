/**
 * DeepSeek 网页对话（chat.deepseek.com）的 SSE 增量协议解析（纯函数，浏览器 / Node 通用）。
 *
 * 协议格式（逆向自网页前端，与官方网页接口一致）：
 *   event: ready|title|update_session|close|hint|toast|finish|update_chat_status|...
 *   data: {...}
 *   （无事件名）data: {"v":{"response":{...}}}          —— 首帧为完整助手消息快照
 *   （无事件名）data: {"p":"response/fragments/-1/content","o":"APPEND","v":"hi"}
 *   （无事件名）data: {"v":"..."}                       —— 省略 p/o 时沿用上次路径与操作
 *   （无事件名）data: {"p":"response","o":"BATCH","v":[...]}
 *
 * 片段 type：THINK（思考过程）、RESPONSE（正文）、TOOL_SEARCH / TOOL_OPEN（搜索）等。
 */

const INDEX_RE = /^-?\d+$/;

/** 解析单个 SSE 文本块为 { event, data }；空块返回 null。 */
export function parseSSEBlock(block) {
  let event;
  const dataLines = [];
  for (const rawLine of String(block || '').split('\n')) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (!line || line.startsWith(':')) continue;
    if (line.startsWith('event:')) {
      event = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).replace(/^ /, ''));
    }
  }
  if (event === undefined && dataLines.length === 0) return null;
  const rawData = dataLines.join('\n');
  let data = rawData;
  if (rawData) {
    try {
      data = JSON.parse(rawData);
    } catch {
      // 保留原始字符串
    }
  } else {
    data = null;
  }
  return { event, data };
}

/**
 * 有状态增量补丁解析器（对应网页端的 E0 类：默认 op=SET、path=''）。
 */
export class DeltaParser {
  constructor() {
    this.op = 'SET';
    this.path = '';
  }

  parse(data) {
    const op = data.o ?? this.op;
    this.op = op;
    const path = data.p ?? this.path;
    this.path = path;
    if (op !== 'BATCH') {
      return [{ path, op, value: data.v }];
    }
    const child = new DeltaParser();
    const out = [];
    for (const item of Array.isArray(data.v) ? data.v : []) {
      for (const rec of child.parse(item)) {
        out.push({ ...rec, path: path ? `${path}/${rec.path}` : rec.path });
      }
    }
    return out;
  }
}

function normalizeSegment(seg) {
  return seg === 'message_id' ? 'message_id' : seg;
}

/** 对 response 对象应用一条 SET / APPEND 操作。 */
export function applyDeltaOp(root, op, rawPath, value) {
  if (!rawPath) {
    if (op === 'SET' && value && typeof value === 'object' && value.response && typeof value.response === 'object') {
      return value.response;
    }
    return root;
  }
  const allParts = String(rawPath).split('/').filter(Boolean);
  if (allParts[0] === 'response') allParts.shift();
  if (allParts.length === 0) {
    if (op === 'SET' && value && typeof value === 'object' && value.response && typeof value.response === 'object') {
      return value.response;
    }
    return root;
  }
  const parts = allParts.map(normalizeSegment);

  let cur = root;
  for (let i = 0; i < parts.length - 1; i++) {
    const seg = parts[i];
    if (INDEX_RE.test(seg)) {
      if (!Array.isArray(cur)) return root;
      cur = cur.at(Number(seg));
    } else {
      cur = cur == null ? undefined : cur[seg];
    }
    if (cur == null) return root;
  }

  const last = parts[parts.length - 1];
  const isIndex = INDEX_RE.test(last);

  if (op === 'SET') {
    if (Array.isArray(cur) && isIndex) {
      const idx = Number(last);
      const real = idx < 0 ? cur.length + idx : idx;
      if (real < 0 || real > cur.length) return root;
      cur[real] = value;
    } else if (cur && typeof cur === 'object') {
      cur[last] = value;
    }
    return root;
  }

  if (op === 'APPEND') {
    if (Array.isArray(value)) {
      if (isIndex && Array.isArray(cur)) {
        const idx = Number(last);
        const real = idx < 0 ? cur.length + idx : idx;
        cur.splice(real, 0, ...value);
      } else if (cur && typeof cur === 'object') {
        if (Array.isArray(cur[last])) cur[last].push(...value);
        else if (cur[last] == null) cur[last] = value.slice();
      }
      return root;
    }
    if (typeof value === 'string') {
      if (cur && typeof cur === 'object') {
        if (typeof cur[last] === 'string') cur[last] += value;
        else if (cur[last] == null) cur[last] = value;
      }
      return root;
    }
  }
  return root;
}

function clone(value) {
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

/**
 * 累积一次 DeepSeek 流式响应。`applyEvent(evt)` 返回归一化事件：
 *   { type: 'delta', reasoning, content }
 *   { type: 'ready' ... } / { type: 'title' ... } / { type: 'hint' ... } ...
 */
export class DeepSeekStreamState {
  constructor() {
    this.deltaParser = new DeltaParser();
    this.response = null;
    this.prevReasoning = '';
    this.prevContent = '';
    this.ready = null;
    this.title = null;
    this.close = null;
    this.finish = null;
    this.hint = null;
    this.toast = null;
    this.chatStatus = null;
    this.updatedAt = null;
    this.updatedParentMessage = null;
    this.updatedFiles = [];
    this.unknownEvents = [];
    this.done = false;
  }

  /** 当前片段里的 THINK / 正文文本。 */
  texts() {
    let reasoning = '';
    let content = '';
    const fragments = this.response && Array.isArray(this.response.fragments) ? this.response.fragments : [];
    for (const f of fragments) {
      if (!f || typeof f !== 'object') continue;
      if (f.type === 'THINK') reasoning += typeof f.content === 'string' ? f.content : '';
      else if (f.type === 'RESPONSE' || f.type === 'TEMPLATE_RESPONSE') {
        content += typeof f.content === 'string' ? f.content : '';
      }
    }
    return { reasoning, content };
  }

  get content() {
    return this.texts().content;
  }

  get reasoning() {
    return this.texts().reasoning;
  }

  get titleText() {
    return this.title && typeof this.title.content === 'string' ? this.title.content : null;
  }

  get isFinished() {
    return Boolean(
      this.done ||
        this.response?.quasi_status === 'FINISHED' ||
        this.response?.status === 'FINISHED' ||
        this.close ||
        this.finish,
    );
  }

  applyEvent(evt) {
    const { event, data } = evt || {};
    if (!event) {
      return this.applyDelta(data);
    }
    switch (event) {
      case 'ready':
        this.ready = {
          requestMessageId: data?.request_message_id ?? null,
          responseMessageId: data?.response_message_id ?? null,
          modelType: data?.model_type ?? null,
        };
        return { type: 'ready', ...this.ready };
      case 'title':
        this.title = data;
        return { type: 'title', title: this.titleText };
      case 'update_session':
        this.updatedAt = data?.updated_at ?? null;
        return { type: 'session', updatedAt: this.updatedAt };
      case 'update_chat_status':
        this.chatStatus = data;
        return { type: 'chat_status', data };
      case 'hint':
        this.hint = data;
        return { type: 'hint', data };
      case 'toast':
        this.toast = data;
        return { type: 'toast', data };
      case 'update_parent_message':
        this.updatedParentMessage = data?.chat_message ?? null;
        return { type: 'update_parent_message', data };
      case 'update_file':
        this.updatedFiles.push(data);
        return { type: 'update_file', data };
      case 'finish':
        this.finish = data;
        this.done = true;
        return { type: 'finish', data };
      case 'close':
        this.close = data;
        this.done = true;
        return { type: 'close', data };
      case 'debug':
        return { type: 'debug', data };
      default:
        this.unknownEvents.push(evt);
        return { type: 'unknown', event, data };
    }
  }

  applyDelta(data) {
    // 首帧是完整助手消息快照：{"v":{"response":{...}}}
    if (!this.response && data && typeof data === 'object' && !data.p && !data.o) {
      const candidate = data.v;
      if (candidate && typeof candidate === 'object' && candidate.response && typeof candidate.response === 'object') {
        this.response = clone(candidate.response);
        return this.diffTexts();
      }
    }

    if (!this.response) this.response = {};
    const ops = this.deltaParser.parse(data || {});
    for (const op of ops) {
      const res = applyDeltaOp(this.response, op.op, op.path, op.value);
      if (res && res !== this.response) this.response = res;
    }
    return this.diffTexts();
  }

  diffTexts() {
    const { reasoning, content } = this.texts();
    let reasoningDelta = '';
    let contentDelta = '';
    if (reasoning !== this.prevReasoning) {
      if (reasoning.startsWith(this.prevReasoning)) reasoningDelta = reasoning.slice(this.prevReasoning.length);
      this.prevReasoning = reasoning;
    }
    if (content !== this.prevContent) {
      if (content.startsWith(this.prevContent)) contentDelta = content.slice(this.prevContent.length);
      this.prevContent = content;
    }
    const out = { type: 'delta', reasoning: reasoningDelta, content: contentDelta };
    if (reasoningDelta || contentDelta) return out;
    return { type: 'noop' };
  }

  /** 搜索 / 打开网页的工具片段（可选展示）。 */
  toolFragments() {
    const fragments = this.response && Array.isArray(this.response.fragments) ? this.response.fragments : [];
    return fragments.filter((f) => f && typeof f.type === 'string' && f.type.startsWith('TOOL_'));
  }

  summary() {
    const { reasoning, content } = this.texts();
    return {
      messageId: this.response?.message_id ?? null,
      parentId: this.response?.parent_id ?? null,
      status: this.response?.status ?? null,
      quasiStatus: this.response?.quasi_status ?? null,
      conversationMode: this.response?.conversation_mode ?? null,
      reasoning,
      content,
      title: this.titleText,
      hint: this.hint,
      toast: this.toast,
      tokens: this.response?.accumulated_token_usage ?? null,
      usageBreakdown: this.response?.usage_breakdown ?? null,
      fragments: this.response?.fragments ?? [],
    };
  }
}

/**
 * 增量 SSE 文本缓冲区：吃「截至目前累计全文」快照，吐出完整事件。
 * 扩展代理按节流推送累计文本，结束时传最终全文；重复/部分块都不会丢失或重复解析。
 */
export class SSEAccumulator {
  constructor() {
    this.processed = 0;
    this.pending = '';
  }

  push(fullText) {
    if (typeof fullText !== 'string' || fullText.length <= this.processed) return [];
    const chunk = fullText.slice(this.processed);
    this.processed = fullText.length;
    this.pending = (this.pending + chunk).replace(/\r\n/g, '\n');
    const events = [];
    let idx;
    while ((idx = this.pending.indexOf('\n\n')) >= 0) {
      const block = this.pending.slice(0, idx);
      this.pending = this.pending.slice(idx + 2);
      const evt = parseSSEBlock(block);
      if (evt) events.push(evt);
    }
    return events;
  }

  finish(fullText) {
    const events = this.push(fullText);
    if (this.pending.trim()) {
      const evt = parseSSEBlock(this.pending);
      this.pending = '';
      if (evt) events.push(evt);
    }
    return events;
  }
}
