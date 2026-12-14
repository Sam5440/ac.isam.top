/**
 * AI 补全设置（localStorage 持久化）。
 * 与站点翻译设置（stmt-*）、编译器偏好（ysc-cp-settings-v1）互不干扰。
 *
 * AI 支持多平台配置方案（profiles）：profiles 存所有方案，activeId 指向当前
 * 使用的方案；根部扁平字段始终是「当前方案」的镜像，同时支持不创建任何方案
 * 直接修改根部配置并实时生效。
 *
 * 隔离原则：
 *  - 在线模型连接信息（baseUrl/apiKey/model/thinking/useProxy）来自主设置
 *    stmt-settings-v1 的 aiProviders 与 aiAssign.completion（运行时注入，绝不落盘）；
 *  - 本地 WebGPU 模型选择保存在独立字段 webllmModel，避免在线 ↔ WebGPU 切换
 *    时互相覆盖；
 *  - saveAiSettings 每次写入后派发 AI_SETTINGS_CHANGED_EVENT 通知编辑器与总览同步。
 */

import { WEBLLM_MODELS } from './webllm.js';
import {
  isLocalHost,
  normalizeProviders,
  providerReady,
  resolveProxy,
} from '../ai-providers.js';
import { resolveCompletionEndpoint } from './providers.js';

export const AI_SETTINGS_KEY = 'ysc-ai-settings-v1';
export const AI_SETTINGS_CHANGED_EVENT = 'ysc-ai-settings-changed';
export const DEFAULT_WEBLLM_MODEL = 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC';

export const VALID_API_TYPES = [
  'openai-chat',
  'openai-completion',
  'deepseek-fim',
  'ollama',
  'webllm',
];
export const VALID_DOWNLOAD_SOURCES = ['auto', 'modelscope', 'hfmirror', 'direct'];
export const VALID_TRIGGERS = ['auto', 'manual'];

const VALID_FIM_TEMPLATES = new Set([
  'qwen25',
  'deepseek',
  'starcoder2',
  'codellama',
  'codegemma',
  'yi-coder',
  'none',
  'custom',
]);
const WEBLLM_MODEL_IDS = new Set(WEBLLM_MODELS.map((m) => m.id));

/** 每个方案独立保存的行为字段（绝不持久化 baseUrl / apiKey）。 */
export const PROFILE_FIELDS = [
  'name',
  'apiType',
  'fimTemplate',
  'customTemplate',
  'temperature',
  'maxTokens',
  'downloadSource',
  'webllmModel',
  'stream',
  'stopOverrides',
  'providerId',
  'modelRef',
];

/** 运行时注入字段（只读派生，保存时一律剥离）。 */
const RUNTIME_FIELDS = [
  'baseUrl',
  'apiKey',
  'model',
  'thinking',
  'proxyForced',
  'proxyLocal',
  'useProxy',
  'resolvedProviderId',
  'resolvedProviderName',
  'resolvedProviderReady',
  'resolvedEndpoint',
];

/** 一次性迁移标记（m:2）：存量 providerId/model 迁入主设置 aiAssign.completion。 */
const PROFILE_MIGRATION = 2;

/** AI 补全默认设置。 */
export const DEFAULT_AI = Object.freeze({
  enabled: false,
  // —— 当前生效方案（扁平镜像）——
  name: '',
  apiType: 'openai-chat',
  baseUrl: '',
  apiKey: '',
  model: '',
  webllmModel: DEFAULT_WEBLLM_MODEL,
  fimTemplate: 'qwen25',
  customTemplate: '',
  temperature: 0.2,
  maxTokens: 256,
  downloadSource: 'auto',
  stream: null, // null=自动（DeepSeek FIM 默认流式）| true | false
  stopOverrides: '',
  providerId: '', // 可选：方案关联的服务商 ID，切换方案时同步 aiAssign.completion
  modelRef: '', // 可选：方案关联的在线模型名
  // —— 多方案 ——
  profiles: [],
  activeId: null,
  // —— 全局行为选项 ——
  trigger: 'auto', // auto | manual
  debounceMs: 0,
  useProxy: true,
});

const PROFILE_DEFAULTS = {
  name: '',
  apiType: 'openai-chat',
  fimTemplate: 'qwen25',
  customTemplate: '',
  temperature: 0.2,
  maxTokens: 256,
  downloadSource: 'auto',
  webllmModel: DEFAULT_WEBLLM_MODEL,
  stream: null,
  stopOverrides: '',
  providerId: '',
  modelRef: '',
};

export function makeProfileId() {
  return `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

/** 从 baseUrl 推导方案名（如 https://api.siliconflow.cn/v1 → api.siliconflow.cn）。 */
export function deriveProfileName(baseUrl) {
  try {
    return new URL(baseUrl).hostname;
  } catch {
    return '';
  }
}

function storage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function clampNumber(val, min, max, fallback, { integer = false, precision = 2 } = {}) {
  if (val === '' || val === null || val === undefined) return fallback;
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  const clamped = Math.min(max, Math.max(min, n));
  if (integer) return Math.round(clamped);
  const factor = 10 ** precision;
  return Math.round(clamped * factor) / factor;
}

function normalizeWebllmModelId(raw, legacyModel = '', apiType = '') {
  const direct = String(raw || '').trim();
  if (WEBLLM_MODEL_IDS.has(direct)) return direct;
  if (apiType === 'webllm') {
    const leg = String(legacyModel || '').trim();
    if (WEBLLM_MODEL_IDS.has(leg)) return leg;
  }
  return DEFAULT_WEBLLM_MODEL;
}

function normalizeStopOverrides(raw) {
  if (Array.isArray(raw)) {
    return raw.map((s) => String(s ?? '').trim()).filter(Boolean).join(', ');
  }
  return String(raw ?? '').trim();
}

/** 归一化单个方案或根部扁平行为字段。 */
export function normalizeProfileFields(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const apiType = VALID_API_TYPES.includes(r.apiType) ? r.apiType : PROFILE_DEFAULTS.apiType;
  const fimTemplate = VALID_FIM_TEMPLATES.has(r.fimTemplate)
    ? r.fimTemplate
    : PROFILE_DEFAULTS.fimTemplate;
  const downloadSource = VALID_DOWNLOAD_SOURCES.includes(r.downloadSource)
    ? r.downloadSource
    : PROFILE_DEFAULTS.downloadSource;
  return {
    name: typeof r.name === 'string' ? r.name : '',
    apiType,
    fimTemplate,
    customTemplate: typeof r.customTemplate === 'string' ? r.customTemplate : '',
    temperature: clampNumber(r.temperature, 0, 2, PROFILE_DEFAULTS.temperature),
    maxTokens: clampNumber(r.maxTokens, 16, 2048, PROFILE_DEFAULTS.maxTokens, { integer: true }),
    downloadSource,
    webllmModel: normalizeWebllmModelId(r.webllmModel, r.model, apiType),
    stream: typeof r.stream === 'boolean' ? r.stream : null,
    stopOverrides: normalizeStopOverrides(r.stopOverrides),
    providerId: typeof r.providerId === 'string' ? r.providerId.trim() : '',
    modelRef: typeof r.modelRef === 'string' ? r.modelRef.trim() : '',
  };
}

function pickProfile(p) {
  return normalizeProfileFields(p);
}

function fillProfile(p) {
  const id = typeof p?.id === 'string' && p.id ? p.id : makeProfileId();
  return { id, ...pickProfile(p) };
}

/**
 * 归一化 ai：保证 profiles/activeId 与所有行为字段合法，剥离泄露的 baseUrl/apiKey，
 * 并兼容旧版单配置迁移与镜像治愈。
 */
export function normalizeAi(ai) {
  const src = ai && typeof ai === 'object' ? ai : {};
  const normalizedRoot = normalizeProfileFields(src);
  let profiles = Array.isArray(src.profiles) ? src.profiles.map(fillProfile) : [];
  let activeId = typeof src.activeId === 'string' && src.activeId ? src.activeId : null;

  if (!profiles.length && src.baseUrl) {
    const name = normalizedRoot.name || deriveProfileName(src.baseUrl) || '默认配置';
    profiles = [fillProfile({ id: makeProfileId(), ...normalizedRoot, name })];
    activeId = profiles[0].id;
    normalizedRoot.name = name;
  }

  if (activeId && !profiles.some((p) => p.id === activeId)) activeId = null;
  if (!activeId && profiles.length) activeId = profiles[0].id;

  const next = {
    enabled: !!src.enabled,
    ...normalizedRoot,
    profiles,
    activeId,
    trigger: VALID_TRIGGERS.includes(src.trigger) ? src.trigger : DEFAULT_AI.trigger,
    debounceMs: clampNumber(src.debounceMs, 0, 3000, DEFAULT_AI.debounceMs, { integer: true }),
    m: PROFILE_MIGRATION,
  };

  if (activeId) {
    const ap = next.profiles.find((p) => p.id === activeId);
    if (ap) {
      if (next.name && ap.name !== next.name) ap.name = next.name;
      if (!next.name && ap.name) next.name = ap.name;
    }
  }
  return next;
}

/** 把根部的方案字段写回当前方案（保持方案与生效配置一致）。 */
export function upsertActiveProfile(ai) {
  const normalized = normalizeAi(ai);
  const { profiles, activeId } = normalized;
  if (!activeId) return normalized;
  const idx = profiles.findIndex((p) => p.id === activeId);
  if (idx < 0) return normalized;
  const nextProfiles = profiles.slice();
  nextProfiles[idx] = { id: profiles[idx].id, ...pickProfile(normalized) };
  return { ...normalized, profiles: nextProfiles };
}

/**
 * 存量 DeepSeek 配置迁移（2026-11-05）。
 */
function migrateDeepSeekFim(ai) {
  const migrate = (p) =>
    p &&
    typeof p.baseUrl === 'string' &&
    /^https?:\/\/api\.deepseek\.com\/?$/.test(p.baseUrl) &&
    p.apiType === 'openai-chat' &&
    p.model === 'deepseek-chat'
      ? {
          ...p,
          apiType: 'deepseek-fim',
          baseUrl: 'https://api.deepseek.com/beta',
          model: 'deepseek-flash',
          fimTemplate: 'none',
        }
      : p;
  return {
    ...ai,
    profiles: Array.isArray(ai.profiles) ? ai.profiles.map(migrate) : ai.profiles,
    ...(migrate({
      apiType: ai.apiType,
      baseUrl: ai.baseUrl,
      model: ai.model,
      fimTemplate: ai.fimTemplate,
    }) ?? {}),
  };
}

/**
 * 一次性迁移（m:2）：仅对真实存在的旧版 ysc-ai-settings-v1 执行；
 * 若主设置 aiAssign.completion 已配置非空模型或非 auto 服务商，绝不覆盖！
 */
function migrateConnToAssign(ai, store) {
  const targetStore =
    store && typeof store.getItem === 'function' ? store : storage();
  const globalKey = 'stmt-settings-v1';
  let global = null;
  try {
    global = JSON.parse(targetStore?.getItem(globalKey) || 'null');
  } catch {}
  global = global && typeof global === 'object' ? global : {};

  const active =
    (Array.isArray(ai.profiles) ? ai.profiles.find((p) => p.id === ai.activeId) : null) || ai;
  const isWebllm = (active?.apiType || ai.apiType) === 'webllm';
  const legacyProviderId = typeof active?.providerId === 'string' ? active.providerId.trim() : '';
  const legacyModel = !isWebllm ? String(active?.model || '').trim() : '';

  const existing = global.aiAssign?.completion;
  const hasExistingAssign = !!(
    existing &&
    ((existing.providerId && existing.providerId !== 'auto') || String(existing.model || '').trim())
  );

  if (!hasExistingAssign && (legacyProviderId || legacyModel)) {
    global.aiAssign = {
      ...(global.aiAssign || {}),
      completion: {
        providerId: legacyProviderId || 'auto',
        model: legacyModel,
        thinking: existing?.thinking || 'off',
        proxy: !!existing?.proxy,
        proxyOverride: existing?.proxyOverride ?? null,
      },
    };
    try {
      targetStore?.setItem(globalKey, JSON.stringify(global));
    } catch {}
  }

  const migrated = normalizeAi({
    ...ai,
    webllmModel: normalizeWebllmModelId(ai.webllmModel, active?.model || ai.model, ai.apiType),
    profiles: Array.isArray(ai.profiles)
      ? ai.profiles.map((p) => ({
          ...p,
          webllmModel: normalizeWebllmModelId(p.webllmModel, p.model, p.apiType),
          modelRef: p.apiType === 'webllm' ? '' : p.modelRef || p.model || '',
        }))
      : [],
    m: PROFILE_MIGRATION,
  });

  try {
    targetStore?.setItem(AI_SETTINGS_KEY, JSON.stringify(migrated));
  } catch {}
  return migrated;
}

function readGlobalSettings(store, globalOverride) {
  if (globalOverride && typeof globalOverride === 'object') return globalOverride;
  const targetStore =
    store && typeof store.getItem === 'function' ? store : storage();
  if (!targetStore) return null;
  try {
    const raw = JSON.parse(targetStore.getItem('stmt-settings-v1') || 'null');
    return raw && typeof raw === 'object' ? raw : null;
  } catch {
    return null;
  }
}

/**
 * 按全局服务商解析补全方案的连接信息：providerId 空 = 跟随默认服务商。
 */
export function resolveProviderConn(profile, providers) {
  const id = profile?.providerId || providers?.activeId;
  const p = (providers?.list || []).find((q) => q.id === id) || null;
  return { baseUrl: p?.baseUrl || '', apiKey: p?.apiKey || '' };
}

/**
 * 把全局服务商与 aiAssign.completion 连接信息注入扁平镜像（只读运行时字段）。
 */
function injectProviderConn(ai, store, globalOverride) {
  const global = readGlobalSettings(store, globalOverride);
  const providers = normalizeProviders(global?.aiProviders);
  const completion = global?.aiAssign?.completion || {};
  const assignModel = String(completion?.model || '').trim();
  const targetId =
    completion?.providerId && completion.providerId !== 'auto'
      ? completion.providerId
      : providers.activeId;
  const provider = providers.list.find((q) => q.id === targetId) || null;
  const conn = { baseUrl: provider?.baseUrl || '', apiKey: provider?.apiKey || '' };

  const { proxy, forced, local } = resolveProxy(
    { aiProviders: providers, aiAssign: { completion } },
    'completion',
  );
  const model =
    ai.apiType === 'webllm' ? ai.webllmModel : assignModel || provider?.models?.[0] || '';
  const resolvedEndpoint =
    ai.apiType === 'webllm'
      ? ''
      : resolveCompletionEndpoint({ ...ai, baseUrl: conn.baseUrl });
  const resolvedProviderReady =
    ai.apiType === 'webllm' ? true : providerReady(provider);

  return {
    ...ai,
    baseUrl: conn.baseUrl,
    apiKey: conn.apiKey,
    model,
    thinking: completion?.thinking || 'off',
    proxyForced: forced,
    proxyLocal: local,
    useProxy: proxy,
    resolvedProviderId: provider?.id || null,
    resolvedProviderName: provider?.name || '',
    resolvedProviderReady,
    resolvedEndpoint,
  };
}

/** 读取 AI 补全设置（支持注入 mock store 与实时 globalOverride）。 */
export function loadAiSettings(store = storage(), globalOverride = null) {
  let rawStr = null;
  try {
    rawStr = store?.getItem(AI_SETTINGS_KEY) ?? null;
  } catch {}
  const hasSaved = typeof rawStr === 'string' && rawStr.trim().length > 0;
  let saved = {};
  if (hasSaved) {
    try {
      const parsed = JSON.parse(rawStr);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) saved = parsed;
    } catch {}
  }

  let ai = migrateDeepSeekFim({ ...DEFAULT_AI, ...saved });
  if (hasSaved && saved.m !== PROFILE_MIGRATION) {
    ai = migrateConnToAssign(ai, store);
  }
  return injectProviderConn(normalizeAi(ai), store, globalOverride);
}

/** 剥离运行时只读字段。 */
function stripRuntimeFields(obj) {
  const out = { ...obj };
  for (const k of RUNTIME_FIELDS) delete out[k];
  return out;
}

export function saveAiSettings(patch, store = storage()) {
  try {
    const cur = loadAiSettings(store);
    const cleanCur = stripRuntimeFields(cur);
    const cleanPatch = stripRuntimeFields(patch && typeof patch === 'object' ? patch : {});

    // 兼容旧式传入 webllm model 字段：同步进 webllmModel
    const nextApiType = cleanPatch.apiType ?? cleanCur.apiType;
    if (
      nextApiType === 'webllm' &&
      patch?.model &&
      !cleanPatch.webllmModel &&
      WEBLLM_MODEL_IDS.has(String(patch.model).trim())
    ) {
      cleanPatch.webllmModel = String(patch.model).trim();
    }

    if (Array.isArray(cleanPatch.profiles)) {
      cleanPatch.profiles = cleanPatch.profiles.map((p) => fillProfile(stripRuntimeFields(p)));
    }

    const persisted = upsertActiveProfile({ ...cleanCur, ...cleanPatch });
    store?.setItem(AI_SETTINGS_KEY, JSON.stringify(persisted));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(AI_SETTINGS_CHANGED_EVENT));
    }
  } catch {}
}

/** 创建新的行为配置方案。 */
export function createCompletionProfile(name = '', overrides = {}) {
  return fillProfile({
    id: makeProfileId(),
    ...PROFILE_DEFAULTS,
    ...overrides,
    name: name || overrides.name || '新补全方案',
  });
}

/** 原子套用预设到当前配置，避免连续多次 patch 覆盖闭包状态。 */
export function applyCompletionPreset(ai, preset) {
  const patch = preset?.patch || {};
  const currentName = String(ai?.name || '').trim();
  const isPlaceholder = !currentName || /^(平台|方案)\s*\d+$/.test(currentName);
  const presetName = String(preset?.label || '')
    .replace(/（.*?）/g, '')
    .trim();
  const nextName = isPlaceholder && presetName ? presetName : ai?.name || '';
  const merged = {
    ...stripRuntimeFields(ai),
    ...stripRuntimeFields(patch),
    name: nextName,
  };
  if (patch.apiType === 'webllm') {
    merged.webllmModel = normalizeWebllmModelId(
      patch.webllmModel || patch.model || ai?.webllmModel,
    );
  }
  return upsertActiveProfile(merged);
}

/** 切换到指定方案，返回 { nextAi, assignPatch }。 */
export function switchCompletionProfile(ai, profileId) {
  const normalized = normalizeAi(ai);
  const target = normalized.profiles.find((p) => p.id === profileId);
  if (!target) return { nextAi: normalized, assignPatch: null };

  const nextAi = normalizeAi({
    ...normalized,
    ...pickProfile(target),
    activeId: target.id,
  });

  let assignPatch = null;
  if (target.apiType !== 'webllm' && (target.providerId || target.modelRef)) {
    assignPatch = {};
    if (target.providerId) {
      assignPatch.providerId = target.providerId;
      assignPatch.model = target.modelRef || '';
    } else if (target.modelRef) {
      assignPatch.model = target.modelRef;
    }
  }
  return { nextAi, assignPatch };
}

/** 删除指定方案；删除最后一个时将根部行为字段干净复位为有效默认值。 */
export function deleteCompletionProfile(ai, profileId) {
  const normalized = normalizeAi(ai);
  const rest = normalized.profiles.filter((p) => p.id !== profileId);
  if (profileId !== normalized.activeId) {
    return normalizeAi({ ...normalized, profiles: rest });
  }
  const next = rest[0];
  if (next) {
    return normalizeAi({
      ...normalized,
      ...pickProfile(next),
      activeId: next.id,
      profiles: rest,
    });
  }
  return normalizeAi({
    ...normalized,
    ...PROFILE_DEFAULTS,
    activeId: null,
    profiles: [],
  });
}

/** 检查当前补全配置是否就绪，返回 { ready, reason }。 */
export function isCompletionReady(ai) {
  if (!ai) return { ready: false, reason: '配置尚未加载' };
  if (ai.apiType === 'webllm') {
    if (!ai.webllmModel || !WEBLLM_MODEL_IDS.has(ai.webllmModel)) {
      return { ready: false, reason: '请选择有效的本地 WebGPU 模型' };
    }
    return { ready: true, reason: 'WebGPU 本地推理配置就绪（首次补全或点「加载模型」将下载权重）' };
  }
  if (!ai.baseUrl) {
    return { ready: false, reason: '尚未配置服务商或 Base URL，请在上方选择或添加服务商' };
  }
  if (!ai.apiKey && !isLocalHost(ai.baseUrl)) {
    return { ready: false, reason: '所选服务商缺少 API Key' };
  }
  if (!ai.model) {
    return { ready: false, reason: '尚未指定代码补全模型' };
  }
  return { ready: true, reason: '在线补全配置就绪' };
}
