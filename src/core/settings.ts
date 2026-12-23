/**
 * Settings: one schema, one storage key, and a lossless migration from every
 * v2.x location. API keys live in a separate record that content scripts can
 * never read (see background/index.ts, which locks chrome.storage to trusted
 * contexts).
 */

import { DEVICE_PROVIDER, modelName } from '../device/models';

export type ProviderKind = 'anthropic' | 'openai' | 'gemini' | 'device';

export type TaskKind =
  | 'classify'
  | 'summarize'
  | 'explain'
  | 'chat'
  | 'reason'
  | 'vision'
  | 'research'
  | 'embed';

export const TASK_KINDS: { id: TaskKind; label: string; hint: string }[] = [
  { id: 'classify', label: 'Classification', hint: 'Short labels and relation checks. A fast, low-cost model is enough.' },
  { id: 'summarize', label: 'Summaries', hint: 'Page digests. Fast or balanced.' },
  { id: 'explain', label: 'Explanations', hint: 'Passages, terms and overlooked sections. Balanced.' },
  { id: 'chat', label: 'Conversation', hint: 'Questions about pages and memory. Balanced.' },
  { id: 'reason', label: 'Complex reasoning', hint: 'Outlines, contradictions, drafting. Your strongest model.' },
  { id: 'research', label: 'Research synthesis', hint: 'Multi-source reports. Strong model with a large context window.' },
  { id: 'vision', label: 'Images and diagrams', hint: 'Must be a model that accepts images.' },
  { id: 'embed', label: 'Memory retrieval', hint: 'An embedding model. Leave empty to use the on-device model.' }
];

export interface ModelInfo {
  id: string;
  name?: string;
  contextWindow?: number;
  maxOutput?: number;
  vision?: boolean;
  embedding?: boolean;
  effort?: boolean;
  inputPrice?: number;
  outputPrice?: number;
}

export interface ProviderConfig {
  id: string;
  kind: ProviderKind;
  label: string;
  baseUrl: string;
  models: ModelInfo[];
  headers: { key: string; value: string }[];
  azureApiVersion?: string;
  /** Endpoint works without a key (local servers, keyless gateways). */
  keyOptional?: boolean;
}

export interface ModelRef {
  providerId: string;
  model: string;
}

export type PerformanceMode = 'auto' | 'low' | 'balanced' | 'high';
export type MotionMode = 'system' | 'full' | 'reduced';

export interface GazeSettings {
  dwellMs: number;
  minConfidence: number;
  showCursor: boolean;
  autoScroll: boolean;
  autoScrollSpeed: number;
  resumeDelayMs: number;
  overlookedAnalysis: boolean;
}

export interface Settings {
  schema: 3;
  providers: ProviderConfig[];
  routes: Record<TaskKind, ModelRef[]>;
  ai: {
    temperature: number | null;
    maxOutputTokens: number;
    effort: 'low' | 'medium' | 'high' | null;
    streaming: boolean;
    timeoutMs: number;
    maxRetries: number;
    dailyTokenLimit: number;
  };
  spider: { enabled: boolean; speed: number; motion: MotionMode; sleepAfterMs: number };
  performance: PerformanceMode;
  proactive: { enabled: boolean; maxPerPage: number };
  memory: { saveOnRead: boolean };
  gaze: GazeSettings;
  pausedSites: string[];
}

/** What a content script is allowed to know. No provider, header or key data. */
export interface PublicSettings {
  spider: Settings['spider'];
  performance: PerformanceMode;
  proactive: Settings['proactive'];
  gaze: GazeSettings;
  memory: Settings['memory'];
  pausedSites: string[];
  modelLabel: string;
  /** Answers come from a model on this computer; nothing is sent out. */
  aiOnDevice: boolean;
  aiConfigured: boolean;
  visionConfigured: boolean;
}

export type Secrets = Record<string, string>;

const emptyRoutes = (): Record<TaskKind, ModelRef[]> => ({
  classify: [], summarize: [], explain: [], chat: [], reason: [], vision: [], research: [], embed: []
});

export const PROVIDER_PRESETS: Omit<ProviderConfig, 'models'>[] = [
  { id: 'anthropic', kind: 'anthropic', label: 'Anthropic', baseUrl: 'https://api.anthropic.com/v1', headers: [] },
  { id: 'openai', kind: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', headers: [] },
  { id: 'gemini', kind: 'gemini', label: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', headers: [] },
  { id: 'openrouter', kind: 'openai', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', headers: [] },
  { id: 'qwen-local', kind: 'openai', label: 'Local server (Ollama, LM Studio)', baseUrl: 'http://localhost:11434/v1', headers: [], keyOptional: true },
  { id: 'qwen-free', kind: 'openai', label: 'Pollinations (keyless, third party)', baseUrl: 'https://text.pollinations.ai/openai', headers: [], keyOptional: true },
  { id: 'openai-compatible', kind: 'openai', label: 'Custom OpenAI-compatible', baseUrl: '', headers: [], keyOptional: true }
];

export function defaultSettings(): Settings {
  return {
    schema: 3,
    providers: [],
    routes: emptyRoutes(),
    ai: {
      temperature: null,
      maxOutputTokens: 4096,
      effort: null,
      streaming: true,
      timeoutMs: 90_000,
      maxRetries: 2,
      dailyTokenLimit: 0
    },
    spider: { enabled: true, speed: 1, motion: 'system', sleepAfterMs: 90_000 },
    performance: 'auto',
    proactive: { enabled: true, maxPerPage: 3 },
    memory: { saveOnRead: true },
    gaze: {
      dwellMs: 350,
      minConfidence: 0.45,
      showCursor: false,
      autoScroll: false,
      autoScrollSpeed: 40,
      resumeDelayMs: 2500,
      overlookedAnalysis: true
    },
    pausedSites: []
  };
}

const num = (v: unknown, lo: number, hi: number, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;

const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(v as T) ? (v as T) : fallback;

/** Accepts anything, returns a complete valid Settings. Never throws. */
export function normalizeSettings(raw: any): Settings {
  const d = defaultSettings();
  if (!raw || typeof raw !== 'object') return d;
  const providers: ProviderConfig[] = [];
  for (const p of Array.isArray(raw.providers) ? raw.providers : []) {
    if (!p?.id || providers.some((x) => x.id === p.id)) continue;
    providers.push({
      id: String(p.id),
      kind: oneOf(p.kind, ['anthropic', 'openai', 'gemini', 'device'] as const, 'openai'),
      label: String(p.label || p.id),
      baseUrl: String(p.baseUrl || '').trim().replace(/\/+$/, ''),
      models: (Array.isArray(p.models) ? p.models : [])
        .map((m: any) => (typeof m === 'string' ? { id: m } : m))
        .filter((m: any) => m?.id),
      headers: (Array.isArray(p.headers) ? p.headers : []).filter((h: any) => h?.key),
      azureApiVersion: p.azureApiVersion || undefined,
      keyOptional: Boolean(p.keyOptional)
    });
  }
  const routes = emptyRoutes();
  for (const task of Object.keys(routes) as TaskKind[]) {
    const list = Array.isArray(raw.routes?.[task]) ? raw.routes[task] : [];
    routes[task] = list
      .filter((r: any) => r?.model && providers.some((p) => p.id === r.providerId))
      .map((r: any) => ({ providerId: r.providerId, model: String(r.model) }));
  }
  const ai = raw.ai || {}, sp = raw.spider || {}, gz = raw.gaze || {};
  return {
    schema: 3,
    providers,
    routes,
    ai: {
      temperature: typeof ai.temperature === 'number' ? num(ai.temperature, 0, 2, 0.4) : null,
      maxOutputTokens: Math.round(num(ai.maxOutputTokens, 256, 128_000, d.ai.maxOutputTokens)),
      effort: ['low', 'medium', 'high'].includes(ai.effort) ? ai.effort : null,
      streaming: ai.streaming !== false,
      timeoutMs: num(ai.timeoutMs, 5_000, 600_000, d.ai.timeoutMs),
      maxRetries: Math.round(num(ai.maxRetries, 0, 5, d.ai.maxRetries)),
      dailyTokenLimit: Math.round(num(ai.dailyTokenLimit, 0, 1e9, 0))
    },
    spider: {
      enabled: sp.enabled !== false,
      speed: num(sp.speed, 0.4, 3, 1),
      motion: oneOf(sp.motion, ['system', 'full', 'reduced'] as const, 'system'),
      sleepAfterMs: num(sp.sleepAfterMs, 15_000, 3_600_000, d.spider.sleepAfterMs)
    },
    performance: oneOf(raw.performance, ['auto', 'low', 'balanced', 'high'] as const, 'auto'),
    proactive: {
      enabled: raw.proactive?.enabled !== false,
      maxPerPage: Math.round(num(raw.proactive?.maxPerPage, 0, 10, 3))
    },
    memory: { saveOnRead: raw.memory?.saveOnRead !== false },
    gaze: {
      dwellMs: num(gz.dwellMs, 100, 3000, d.gaze.dwellMs),
      minConfidence: num(gz.minConfidence, 0.1, 0.95, d.gaze.minConfidence),
      showCursor: gz.showCursor === true,
      autoScroll: gz.autoScroll === true,
      autoScrollSpeed: num(gz.autoScrollSpeed, 10, 200, d.gaze.autoScrollSpeed),
      resumeDelayMs: num(gz.resumeDelayMs, 500, 15_000, d.gaze.resumeDelayMs),
      overlookedAnalysis: gz.overlookedAnalysis !== false
    },
    pausedSites: (Array.isArray(raw.pausedSites) ? raw.pausedSites : []).map(String).filter(Boolean)
  };
}

export const LEGACY_CONFIG_KEYS = [
  'activeProvider',
  'providerProfiles',
  'spidar_provider_configs_v2_7',
  'spidar_provider_profiles_v2_7',
  'spidar_api_config_v2_5'
] as const;

/** Model ids v2.7 shipped as defaults but which no provider ever served. */
const isInventedLegacyModel = (id: string) => /-free$/.test(id) && !id.includes('/');

/**
 * Builds v3 settings from whatever v2.x left behind. Later sources win, so the
 * active config (what the user last saved) overrides stored profiles.
 */
export function migrateLegacyConfig(legacy: Record<string, any>): { settings: Settings; secrets: Secrets } | null {
  const active = legacy['spidar_api_config_v2_5'];
  const profiles: Record<string, any> = {
    ...(legacy['providerProfiles'] || {}),
    ...(legacy['spidar_provider_profiles_v2_7'] || {}),
    ...(legacy['spidar_provider_configs_v2_7'] || {})
  };
  if (active?.provider) profiles[active.provider] = { ...profiles[active.provider], ...active };
  if (!Object.keys(profiles).length) return null;

  const settings = defaultSettings();
  const secrets: Secrets = {};
  const activeId: string = active?.provider || legacy['activeProvider'] || '';
  for (const [id, p] of Object.entries(profiles)) {
    if (!p || id === 'local') continue;
    const preset = PROVIDER_PRESETS.find((x) => x.id === id);
    const apiKey = String(p.apiKey || '').trim();
    // v2 pre-seeded every provider. Only carry over ones the user touched.
    if (!apiKey && id !== activeId) continue;
    const model = String(p.selectedModel || p.model || '');
    settings.providers.push({
      id,
      kind: preset?.kind || 'openai',
      label: preset?.label || id,
      baseUrl: String(p.baseUrl || preset?.baseUrl || '').replace(/\/+$/, ''),
      models: model && !isInventedLegacyModel(model) ? [{ id: model }] : [],
      headers: Array.isArray(p.customHeaders)
        ? p.customHeaders.filter((h: any) => h?.key).map((h: any) => ({ key: h.key, value: h.value || '' }))
        : [],
      azureApiVersion: p.setAzureApiVersion ? p.azureApiVersion || undefined : undefined,
      keyOptional: preset?.keyOptional ?? !apiKey
    });
    if (apiKey) secrets[id] = apiKey;
    if (id === activeId && model && !isInventedLegacyModel(model)) {
      for (const t of ['classify', 'summarize', 'explain', 'chat', 'reason', 'research'] as TaskKind[]) {
        settings.routes[t] = [{ providerId: id, model }];
      }
    }
  }
  if (active) {
    settings.spider.speed = active.spiderSpeed ?? 1;
    settings.ai.maxOutputTokens = active.maxTokens ?? settings.ai.maxOutputTokens;
    settings.ai.streaming = active.streamingEnabled ?? true;
  }
  return { settings: normalizeSettings(settings), secrets };
}

export function toPublicSettings(s: Settings): PublicSettings {
  const chat = s.routes.chat[0] || s.routes.explain[0] || s.routes.summarize[0];
  return {
    spider: s.spider,
    performance: s.performance,
    proactive: s.proactive,
    gaze: s.gaze,
    memory: s.memory,
    pausedSites: s.pausedSites,
    modelLabel: chat ? modelName(chat.model) : 'No AI model',
    aiOnDevice: chat?.providerId === DEVICE_PROVIDER,
    aiConfigured: Boolean(chat),
    visionConfigured: Boolean(s.routes.vision[0])
  };
}
