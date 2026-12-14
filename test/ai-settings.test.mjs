import assert from 'node:assert/strict';
import test from 'node:test';

import {
  AI_SETTINGS_KEY,
  DEFAULT_AI,
  DEFAULT_WEBLLM_MODEL,
  applyCompletionPreset,
  createCompletionProfile,
  deleteCompletionProfile,
  isCompletionReady,
  loadAiSettings,
  normalizeAi,
  saveAiSettings,
  switchCompletionProfile,
} from '../lib/ai/ai-settings.js';
import {
  buildCompletionRequest,
  resolveCompletionEndpoint,
} from '../lib/ai/providers.js';
import {
  normalizeBaseUrl,
  providerEndpointBase,
  providerReady,
  resolveProxy,
} from '../lib/ai-providers.js';
import { chatReady } from '../lib/chat.js';

function createMemoryStore(initial = {}) {
  const data = new Map(Object.entries(initial).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  return {
    getItem(key) {
      return data.has(key) ? data.get(key) : null;
    },
    setItem(key, val) {
      data.set(key, String(val));
    },
    removeItem(key) {
      data.delete(key);
    },
    dump(key) {
      const raw = data.get(key);
      return raw == null ? null : JSON.parse(raw);
    },
  };
}

test('normalizeAi: 保留 temperature=0、钳制越界参数、回落非法枚举', () => {
  const res = normalizeAi({
    enabled: true,
    apiType: 'invalid-type',
    fimTemplate: 'unknown-tpl',
    temperature: 0,
    maxTokens: 99999,
    debounceMs: -50,
    trigger: 'bogus',
    downloadSource: 'bad-source',
    baseUrl: 'https://secret.example.com',
    apiKey: 'sk-secret',
  });

  assert.equal(res.enabled, true);
  assert.equal(res.apiType, 'openai-chat');
  assert.equal(res.fimTemplate, 'qwen25');
  assert.equal(res.temperature, 0);
  assert.equal(res.maxTokens, 2048);
  assert.equal(res.debounceMs, 0);
  assert.equal(res.trigger, 'auto');
  assert.equal(res.downloadSource, 'auto');
  assert.equal(res.webllmModel, DEFAULT_WEBLLM_MODEL);
  assert.equal('baseUrl' in res, false);
  assert.equal('apiKey' in res, false);
});

test('normalizeAi: webllmModel 与在线模型彻底隔离，并兼容旧版 webllm model 迁移', () => {
  const legacy = normalizeAi({
    apiType: 'webllm',
    model: 'Qwen2.5-Coder-3B-Instruct-q4f16_1-MLC',
  });
  assert.equal(legacy.webllmModel, 'Qwen2.5-Coder-3B-Instruct-q4f16_1-MLC');

  const polluted = normalizeAi({
    apiType: 'webllm',
    model: 'deepseek-chat',
    webllmModel: 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC',
  });
  assert.equal(polluted.webllmModel, 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC');

  const invalidWebllm = normalizeAi({
    apiType: 'webllm',
    model: 'gpt-4o',
  });
  assert.equal(invalidWebllm.webllmModel, DEFAULT_WEBLLM_MODEL);
});

test('loadAiSettings: 全新空存储绝不触碰或覆盖 stmt-settings-v1 中的 aiAssign.completion', () => {
  const globalInit = {
    aiProviders: {
      list: [{ id: 'p1', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com', apiKey: 'sk-123', models: ['deepseek-chat'] }],
      activeId: 'p1',
    },
    aiAssign: {
      completion: { providerId: 'p1', model: 'deepseek-chat', thinking: 'off', proxy: true, proxyOverride: null },
    },
  };
  const store = createMemoryStore({ 'stmt-settings-v1': globalInit });

  const ai = loadAiSettings(store);
  assert.equal(store.getItem(AI_SETTINGS_KEY), null);
  assert.deepEqual(store.dump('stmt-settings-v1'), globalInit);
  assert.equal(ai.baseUrl, 'https://api.deepseek.com');
  assert.equal(ai.apiKey, 'sk-123');
  assert.equal(ai.model, 'deepseek-chat');
  assert.equal(ai.useProxy, true);
  assert.equal(ai.resolvedProviderName, 'DeepSeek');
  assert.equal(ai.resolvedProviderReady, true);
  assert.equal(ai.resolvedEndpoint, 'https://api.deepseek.com/v1/chat/completions');
});

test('loadAiSettings: 存在未迁移的旧版配置时，不覆盖已有主设置非空 aiAssign.completion', () => {
  const store = createMemoryStore({
    'stmt-settings-v1': {
      aiProviders: { list: [{ id: 'p2', name: 'OpenAI', baseUrl: 'https://api.openai.com', apiKey: 'sk-ok', models: ['gpt-4o'] }], activeId: 'p2' },
      aiAssign: { completion: { providerId: 'p2', model: 'gpt-4o', thinking: 'low', proxy: false, proxyOverride: null } },
    },
    [AI_SETTINGS_KEY]: {
      enabled: true,
      apiType: 'openai-chat',
      providerId: 'old_p',
      model: 'old-model',
    },
  });

  const ai = loadAiSettings(store);
  assert.equal(store.dump('stmt-settings-v1').aiAssign.completion.providerId, 'p2');
  assert.equal(store.dump('stmt-settings-v1').aiAssign.completion.model, 'gpt-4o');
  assert.equal(ai.model, 'gpt-4o');
  assert.equal(ai.resolvedEndpoint, 'https://api.openai.com/v1/chat/completions');
});

test('loadAiSettings 与 saveAiSettings: 正确注入 globalOverride 且不把运行时连接字段写入存储', () => {
  const store = createMemoryStore();
  saveAiSettings({ enabled: true, apiType: 'deepseek-fim', temperature: 0 }, store);

  const persisted = store.dump(AI_SETTINGS_KEY);
  assert.equal(persisted.m, 2);
  assert.equal(persisted.temperature, 0);
  assert.equal('baseUrl' in persisted, false);
  assert.equal('apiKey' in persisted, false);
  assert.equal('model' in persisted, false);
  assert.equal('resolvedEndpoint' in persisted, false);

  const liveOverride = {
    aiProviders: {
      list: [{ id: 'ol', name: 'Ollama', baseUrl: 'http://localhost:11434/v1', apiKey: '', models: ['qwen2.5-coder:7b'] }],
      activeId: 'ol',
    },
    aiAssign: {
      completion: { providerId: 'ol', model: 'qwen2.5-coder:7b', proxy: true, proxyOverride: null },
    },
  };
  const loaded = loadAiSettings(store, liveOverride);
  assert.equal(loaded.proxyLocal, true);
  assert.equal(loaded.useProxy, false);
  assert.equal(loaded.resolvedProviderReady, true);
  assert.equal(loaded.resolvedEndpoint, 'http://localhost:11434/v1/completions');
  assert.equal(loaded.model, 'qwen2.5-coder:7b');
});

test('applyCompletionPreset: 原子更新预设字段并重命名占位方案名', () => {
  const base = normalizeAi({
    enabled: true,
    name: '方案 1',
    apiType: 'openai-chat',
    fimTemplate: 'qwen25',
    profiles: [{ id: 'p_1', name: '方案 1', apiType: 'openai-chat', fimTemplate: 'qwen25' }],
    activeId: 'p_1',
  });
  const next = applyCompletionPreset(base, {
    id: 'deepseek',
    label: 'DeepSeek 官方 API（FIM）',
    patch: { apiType: 'deepseek-fim', fimTemplate: 'none' },
  });
  assert.equal(next.apiType, 'deepseek-fim');
  assert.equal(next.fimTemplate, 'none');
  assert.equal(next.name, 'DeepSeek 官方 API');
  assert.equal(next.profiles[0].apiType, 'deepseek-fim');
  assert.equal(next.profiles[0].fimTemplate, 'none');
  assert.equal(next.profiles[0].name, 'DeepSeek 官方 API');

  const webllmNext = applyCompletionPreset(base, {
    id: 'webllm',
    label: 'WebGPU 本地（WebLLM）',
    patch: { apiType: 'webllm', webllmModel: 'Qwen2.5-Coder-0.5B-Instruct-q4f16_1-MLC', fimTemplate: 'qwen25' },
  });
  assert.equal(webllmNext.apiType, 'webllm');
  assert.equal(webllmNext.webllmModel, 'Qwen2.5-Coder-0.5B-Instruct-q4f16_1-MLC');
});

test('switchCompletionProfile 与 deleteCompletionProfile: 切换同步分配，删除最后方案恢复合法默认值', () => {
  const p1 = createCompletionProfile('DeepSeek 方案', {
    apiType: 'deepseek-fim',
    fimTemplate: 'none',
    temperature: 0,
    providerId: 'prov_ds',
    modelRef: 'deepseek-chat',
  });
  const p2 = createCompletionProfile('WebGPU 方案', {
    apiType: 'webllm',
    webllmModel: 'Qwen2.5-Coder-0.5B-Instruct-q4f32_1-MLC',
  });
  const initial = normalizeAi({
    enabled: true,
    ...p2,
    activeId: p2.id,
    profiles: [p1, p2],
  });

  const { nextAi, assignPatch } = switchCompletionProfile(initial, p1.id);
  assert.equal(nextAi.activeId, p1.id);
  assert.equal(nextAi.apiType, 'deepseek-fim');
  assert.equal(nextAi.temperature, 0);
  assert.deepEqual(assignPatch, { providerId: 'prov_ds', model: 'deepseek-chat' });

  const afterDelFirst = deleteCompletionProfile(nextAi, p1.id);
  assert.equal(afterDelFirst.activeId, p2.id);
  assert.equal(afterDelFirst.profiles.length, 1);

  const afterDelLast = deleteCompletionProfile(afterDelFirst, p2.id);
  assert.equal(afterDelLast.activeId, null);
  assert.equal(afterDelLast.profiles.length, 0);
  assert.equal(afterDelLast.apiType, DEFAULT_AI.apiType);
  assert.equal(afterDelLast.temperature, DEFAULT_AI.temperature);
  assert.equal(afterDelLast.maxTokens, DEFAULT_AI.maxTokens);
  assert.equal(afterDelLast.webllmModel, DEFAULT_WEBLLM_MODEL);
});

test('isCompletionReady: 正确校验 WebGPU、远端服务商与本地免 Key 服务', () => {
  assert.equal(isCompletionReady({ apiType: 'webllm', webllmModel: DEFAULT_WEBLLM_MODEL }).ready, true);
  assert.equal(isCompletionReady({ apiType: 'webllm', webllmModel: 'not-a-model' }).ready, false);
  assert.equal(isCompletionReady({ apiType: 'openai-chat', baseUrl: '', apiKey: '', model: '' }).ready, false);
  assert.equal(isCompletionReady({ apiType: 'openai-chat', baseUrl: 'https://api.openai.com', apiKey: '', model: 'gpt-4o' }).ready, false);
  assert.equal(isCompletionReady({ apiType: 'ollama', baseUrl: 'http://localhost:11434', apiKey: '', model: 'qwen2.5-coder:7b' }).ready, true);
  assert.equal(isCompletionReady({ apiType: 'deepseek-fim', baseUrl: 'https://api.deepseek.com', apiKey: 'sk-ok', model: 'deepseek-chat' }).ready, true);
});

test('resolveCompletionEndpoint & normalizeBaseUrl & buildCompletionRequest: 准确补全或剥离路径后缀', () => {
  assert.equal(normalizeBaseUrl('https://api.openai.com'), 'https://api.openai.com/v1');
  assert.equal(normalizeBaseUrl('https://api.deepseek.com/beta'), 'https://api.deepseek.com/beta');
  assert.equal(providerEndpointBase({ baseUrl: 'https://api.anthropic.com/', apiFormat: 'anthropic' }), 'https://api.anthropic.com');

  assert.equal(
    resolveCompletionEndpoint({ apiType: 'openai-chat', baseUrl: 'https://api.openai.com' }),
    'https://api.openai.com/v1/chat/completions',
  );
  assert.equal(
    resolveCompletionEndpoint({ apiType: 'openai-completion', baseUrl: 'https://api.openai.com' }),
    'https://api.openai.com/v1/completions',
  );
  assert.equal(
    resolveCompletionEndpoint({ apiType: 'deepseek-fim', baseUrl: 'https://api.deepseek.com' }),
    'https://api.deepseek.com/beta/completions',
  );
  assert.equal(
    resolveCompletionEndpoint({ apiType: 'ollama', baseUrl: 'http://localhost:11434/v1' }),
    'http://localhost:11434/api/generate',
  );
  assert.equal(resolveCompletionEndpoint({ apiType: 'webllm', baseUrl: 'https://ignored' }), '');

  const autoStreamChat = buildCompletionRequest(
    { apiType: 'openai-chat', baseUrl: 'https://api.openai.com', model: 'gpt-4o-mini', stream: null },
    'int main() {',
    '}',
  );
  assert.equal(autoStreamChat.url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(autoStreamChat.body.stream, false);

  const autoStreamDeepSeek = buildCompletionRequest(
    { apiType: 'deepseek-fim', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', stream: null },
    'int main() {',
    '}',
  );
  assert.equal(autoStreamDeepSeek.body.stream, true);

  const forcedStreamChat = buildCompletionRequest(
    { apiType: 'openai-chat', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', stream: true },
    'int main() {',
    '}',
  );
  assert.equal(forcedStreamChat.body.stream, true);
});

test('providerReady, chatReady 与 resolveProxy: 本地服务免 Key 就绪且默认直连', () => {
  assert.equal(providerReady({ baseUrl: 'http://localhost:11434', apiKey: '' }), true);
  assert.equal(providerReady({ baseUrl: 'http://127.0.0.1:8080/v1', apiKey: '' }), true);
  assert.equal(providerReady({ baseUrl: 'https://api.openai.com/v1', apiKey: '' }), false);
  assert.equal(providerReady({ baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-1' }), true);

  assert.equal(chatReady({ baseUrl: 'http://localhost:11434', apiKey: '', model: 'qwen2.5' }), true);
  assert.equal(chatReady({ baseUrl: 'https://api.openai.com', apiKey: '', model: 'gpt-4o' }), false);

  const localProxyCheck = resolveProxy(
    {
      aiProviders: { list: [{ id: 'ol', baseUrl: 'http://localhost:11434' }], activeId: 'ol' },
      aiAssign: { completion: { providerId: 'ol', proxy: true, proxyOverride: null } },
    },
    'completion',
    'https://ac.yslsy.top',
  );
  assert.equal(localProxyCheck.local, true);
  assert.equal(localProxyCheck.proxy, false);
});
