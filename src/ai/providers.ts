/**
 * Provider adapters. Each turns one neutral request into a provider's wire
 * format and back. No model names appear here: callers pass the user's choice.
 */
import type { ModelInfo, ProviderConfig } from '../core/settings';
import { SpidarError } from '../core/rpc';

export interface ImagePart {
  mediaType: string;
  base64: string;
}

export interface Turn {
  role: 'user' | 'assistant';
  text: string;
  images?: ImagePart[];
}

export interface CompletionRequest {
  model: string;
  system: string;
  turns: Turn[];
  maxTokens: number;
  temperature: number | null;
  effort: 'low' | 'medium' | 'high' | null;
  json: boolean;
  stream: boolean;
  /** Exact shape of the reply, for models that can be held to one. */
  schema?: object;
}

export interface Usage {
  input: number;
  output: number;
  /** Provider did not report usage; numbers are a length-based estimate. */
  estimated?: boolean;
}

export interface Completion {
  text: string;
  usage: Usage;
  truncated: boolean;
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface CallEnv {
  provider: ProviderConfig;
  apiKey: string;
  signal: AbortSignal;
  onDelta?: (t: string) => void;
  fetch?: FetchLike;
  /** Runs models on this computer. */
  device?: DeviceRunner;
  /** Called whenever the model shows progress. */
  onActivity?: () => void;
}

export type DeviceRunner = (r: CompletionRequest, onDelta: (t: string) => void, signal: AbortSignal) => Promise<Completion>;

export class ProviderError extends SpidarError {
  constructor(
    code: 'auth' | 'rate' | 'overloaded' | 'model' | 'request' | 'context' | 'network' | 'timeout' | 'refusal' | 'empty',
    message: string,
    public retryable: boolean,
    public retryAfterMs?: number,
    public detail = ''
  ) {
    super(code, message);
  }
}

export const estimateTokens = (s: string) => Math.ceil(s.length / 3.8);

const trimSlash = (s: string) => s.replace(/\/+$/, '');

function headersFor({ provider, apiKey }: CallEnv): Record<string, string> {
  const h: Record<string, string> = { 'content-type': 'application/json' };
  if (provider.kind === 'anthropic') {
    h['anthropic-version'] = '2026-10-21';
    h['anthropic-dangerous-direct-browser-access'] = 'true';
    if (apiKey) h['x-api-key'] = apiKey;
  } else if (provider.kind === 'gemini') {
    if (apiKey) h['x-goog-api-key'] = apiKey;
  } else if (apiKey) {
    if (provider.azureApiVersion) h['api-key'] = apiKey;
    else h['authorization'] = `Bearer ${apiKey}`;
  }
  for (const { key, value } of provider.headers) h[key.toLowerCase()] = value;
  return h;
}

function urlFor(p: ProviderConfig, path: string): string {
  const u = trimSlash(p.baseUrl) + path;
  return p.azureApiVersion ? `${u}${u.includes('?') ? '&' : '?'}api-version=${encodeURIComponent(p.azureApiVersion)}` : u;
}

async function toProviderError(res: Response, label: string): Promise<ProviderError> {
  const body = await res.text().catch(() => '');
  let detail = body.slice(0, 400);
  try {
    const j = JSON.parse(body);
    const e = Array.isArray(j) ? j[0]?.error : j.error;
    detail = String(e?.message || e || j.message || detail).slice(0, 400);
  } catch {
    /* plain text body */
  }
  const ra = res.headers.get('retry-after');
  const retryAfter = ra ? (Number(ra) >= 0 ? Number(ra) * 1000 : Math.max(0, Date.parse(ra) - Date.now())) : undefined;
  const s = res.status;
  if (s === 401 || s === 403) return new ProviderError('auth', `${label} rejected the API key (${s}). ${detail}`, false, undefined, detail);
  if (s === 429) return new ProviderError('rate', `${label} rate limit or quota reached. ${detail}`, true, retryAfter, detail);
  if (s === 404) return new ProviderError('model', `${label} could not find that model or endpoint. ${detail}`, false, undefined, detail);
  if (s === 413 || (s === 400 && /context|too long|maximum.*token|token.*exceed/i.test(detail)))
    return new ProviderError('context', `The request was too large for this ${label} model. ${detail}`, false, undefined, detail);
  if (s >= 500 || s === 408 || s === 529) return new ProviderError('overloaded', `${label} is having trouble (${s}). ${detail}`, true, retryAfter, detail);
  return new ProviderError('request', `${label} rejected the request (${s}). ${detail}`, false, undefined, detail);
}

async function request(env: CallEnv, path: string, body?: unknown): Promise<Response> {
  if (!env.provider.baseUrl) throw new ProviderError('request', `${env.provider.label} has no base URL. Add one in Settings.`, false);
  const f = env.fetch || fetch;
  let res: Response;
  try {
    res = await f(urlFor(env.provider, path), {
      method: body === undefined ? 'GET' : 'POST',
      headers: headersFor(env),
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: env.signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer'
    });
  } catch (e: any) {
    if (env.signal.aborted) throw env.signal.reason ?? e;
    throw new ProviderError('network', `Could not reach ${env.provider.label}. Check the address and your connection.`, true, undefined, String(e?.message || e));
  }
  if (!res.ok) throw await toProviderError(res, env.provider.label);
  return res;
}

/** Yields the JSON payload of each SSE `data:` line. */
export async function* readSse(res: Response): AsyncGenerator<any> {
  if (!res.body) return;
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      buf += done ? '\n' : dec.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        try {
          yield JSON.parse(data);
        } catch {
          /* keep-alive or malformed line */
        }
      }
      if (done) return;
    }
  } finally {
    reader.cancel().catch(() => undefined);
  }
}

const isSse = (res: Response) => (res.headers.get('content-type') || '').includes('event-stream');

async function anthropic(env: CallEnv, r: CompletionRequest): Promise<Completion> {
  const body: any = {
    model: r.model,
    max_tokens: r.maxTokens,
    stream: r.stream,
    messages: r.turns.map((t) => ({
      role: t.role,
      content: [
        ...(t.images || []).map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.mediaType, data: i.base64 } })),
        { type: 'text', text: t.text }
      ]
    }))
  };
  if (r.system) body.system = r.system;
  // Sampling parameters are rejected on this API version, so temperature is never sent.
  if (r.effort) body.output_config = { effort: r.effort };
  const res = await request(env, '/messages', body);
  let text = '', input = 0, output = 0, stop = '';
  if (r.stream && isSse(res)) {
    for await (const ev of readSse(res)) {
      if (ev.type === 'message_start') input = ev.message?.usage?.input_tokens || 0;
      else if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') {
        text += ev.delta.text;
        env.onDelta?.(ev.delta.text);
      } else if (ev.type === 'message_delta') {
        stop = ev.delta?.stop_reason || stop;
        output = ev.usage?.output_tokens ?? output;
      } else if (ev.type === 'error') {
        throw new ProviderError('overloaded', `${env.provider.label}: ${ev.error?.message || 'stream error'}`, true);
      }
    }
    if (!stop) throw new ProviderError('network', `${env.provider.label} closed the connection early.`, true);
  } else {
    const j = await res.json();
    text = (j.content || []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
    input = j.usage?.input_tokens || 0;
    output = j.usage?.output_tokens || 0;
    stop = j.stop_reason;
  }
  if (stop === 'refusal') throw new ProviderError('refusal', `${r.model} declined this request.`, false);
  return { text, usage: { input, output }, truncated: stop === 'max_tokens' };
}

async function openai(env: CallEnv, r: CompletionRequest): Promise<Completion> {
  const official = /(^|\.)openai\.com$|\.azure\.com$/.test(new URL(env.provider.baseUrl).hostname);
  const body: any = {
    model: r.model,
    stream: r.stream,
    messages: [
      ...(r.system ? [{ role: 'system', content: r.system }] : []),
      ...r.turns.map((t) => ({
        role: t.role,
        content: t.images?.length
          ? [
              { type: 'text', text: t.text },
              ...t.images.map((i) => ({ type: 'image_url', image_url: { url: `data:${i.mediaType};base64,${i.base64}` } }))
            ]
          : t.text
      }))
    ]
  };
  body[official ? 'max_completion_tokens' : 'max_tokens'] = r.maxTokens;
  if (r.temperature !== null) body.temperature = r.temperature;
  if (r.effort) body.reasoning_effort = r.effort;
  if (r.json) body.response_format = { type: 'json_object' };
  if (r.stream) body.stream_options = { include_usage: true };

  // "OpenAI-compatible" servers disagree on optional fields. Drop a field only
  // when the server's own error names it.
  let res: Response | null = null;
  for (let i = 0; !res; i++) {
    try {
      res = await request(env, '/chat/completions', body);
    } catch (e) {
      const optional = ['temperature', 'reasoning_effort', 'response_format', 'stream_options', 'max_completion_tokens', 'max_tokens'];
      const bad = e instanceof ProviderError && e.code === 'request' && i < 4 && optional.find((k) => k in body && e.detail.includes(k));
      if (!bad) throw e;
      const v = body[bad];
      delete body[bad];
      if (bad === 'max_tokens') body.max_completion_tokens = v;
      else if (bad === 'max_completion_tokens') body.max_tokens = v;
    }
  }
  let text = '', usage: Usage | null = null, stop = '';
  const readUsage = (u: any) => u && (usage = { input: u.prompt_tokens || 0, output: u.completion_tokens || 0 });
  if (r.stream && isSse(res)) {
    for await (const ev of readSse(res)) {
      if (ev.error) throw new ProviderError('overloaded', `${env.provider.label}: ${ev.error.message || 'stream error'}`, true);
      const c = ev.choices?.[0];
      if (c?.delta?.content) {
        text += c.delta.content;
        env.onDelta?.(c.delta.content);
      }
      stop = c?.finish_reason || stop;
      readUsage(ev.usage);
    }
  } else {
    const j = await res.json();
    text = j.choices?.[0]?.message?.content || '';
    stop = j.choices?.[0]?.finish_reason || '';
    if (j.choices?.[0]?.message?.refusal) throw new ProviderError('refusal', `${r.model} declined this request.`, false);
    readUsage(j.usage);
  }
  if (stop === 'content_filter') throw new ProviderError('refusal', `${r.model} declined this request.`, false);
  return { text, usage: usage || estimateUsage(r, text), truncated: stop === 'length' };
}

async function gemini(env: CallEnv, r: CompletionRequest): Promise<Completion> {
  const body: any = {
    contents: r.turns.map((t) => ({
      role: t.role === 'assistant' ? 'model' : 'user',
      parts: [
        ...(t.images || []).map((i) => ({ inline_data: { mime_type: i.mediaType, data: i.base64 } })),
        { text: t.text }
      ]
    })),
    generationConfig: { maxOutputTokens: r.maxTokens }
  };
  if (r.system) body.systemInstruction = { parts: [{ text: r.system }] };
  if (r.temperature !== null) body.generationConfig.temperature = r.temperature;
  if (r.json) body.generationConfig.responseMimeType = 'application/json';
  const model = encodeURIComponent(r.model.replace(/^models\//, ''));
  const res = await request(env, r.stream ? `/models/${model}:streamGenerateContent?alt=sse` : `/models/${model}:generateContent`, body);
  let text = '', usage: Usage | null = null, stop = '', blocked = '';
  const take = (j: any) => {
    const c = j.candidates?.[0];
    const t = (c?.content?.parts || []).filter((p: any) => p.text && !p.thought).map((p: any) => p.text).join('');
    if (t) {
      text += t;
      env.onDelta?.(t);
    }
    stop = c?.finishReason || stop;
    blocked = j.promptFeedback?.blockReason || blocked;
    if (j.usageMetadata)
      usage = {
        input: j.usageMetadata.promptTokenCount || 0,
        output: (j.usageMetadata.candidatesTokenCount || 0) + (j.usageMetadata.thoughtsTokenCount || 0)
      };
  };
  if (r.stream && isSse(res)) for await (const ev of readSse(res)) take(ev);
  else take(await res.json());
  if (blocked || (!text && /SAFETY|PROHIBITED|BLOCKLIST/.test(stop))) throw new ProviderError('refusal', `${r.model} declined this request.`, false);
  return { text, usage: usage || estimateUsage(r, text), truncated: stop === 'MAX_TOKENS' };
}

async function onDevice(env: CallEnv, r: CompletionRequest): Promise<Completion> {
  if (!env.device) throw new ProviderError('model', 'Models on this device need the installed extension.', false);
  try {
    return await env.device(r, (t) => (env.onActivity?.(), r.stream && env.onDelta?.(t)), env.signal);
  } catch (e: any) {
    if (env.signal.aborted) throw env.signal.reason;
    const m = String(e?.message || e);
    throw new ProviderError(/context|n_ctx|too (long|large)/i.test(m) ? 'context' : 'model', `The on-device model stopped: ${m}`, false);
  }
}

const estimateUsage = (r: CompletionRequest, text: string): Usage => ({
  input: estimateTokens(r.system + r.turns.map((t) => t.text).join('')),
  output: estimateTokens(text),
  estimated: true
});

export async function complete(env: CallEnv, r: CompletionRequest): Promise<Completion> {
  const out = await { anthropic, openai, gemini, device: onDevice }[env.provider.kind](env, r);
  if (!out.text.trim())
    throw new ProviderError('empty', out.truncated ? `${r.model} used its whole output limit before answering. Raise "Max output tokens".` : `${r.model} returned an empty answer.`, !out.truncated);
  return out;
}

export async function embed(env: CallEnv, model: string, texts: string[]): Promise<{ vectors: number[][]; usage: Usage }> {
  const usage: Usage = { input: estimateTokens(texts.join('')), output: 0, estimated: true };
  if (env.provider.kind === 'anthropic') throw new ProviderError('model', 'Anthropic does not offer an embeddings endpoint.', false);
  if (env.provider.kind === 'gemini') {
    const m = `models/${model.replace(/^models\//, '')}`;
    const res = await request(env, `/${m}:batchEmbedContents`, {
      requests: texts.map((t) => ({ model: m, content: { parts: [{ text: t }] } }))
    });
    return { vectors: (await res.json()).embeddings.map((e: any) => e.values), usage };
  }
  const j = await (await request(env, '/embeddings', { model, input: texts })).json();
  const vectors = [...j.data].sort((a: any, b: any) => a.index - b.index).map((d: any) => d.embedding);
  return { vectors, usage: j.usage?.prompt_tokens ? { input: j.usage.prompt_tokens, output: 0 } : usage };
}

/** Asks the provider what it serves, keeping whatever capabilities it reports. */
export async function listModels(env: CallEnv): Promise<ModelInfo[]> {
  const kind = env.provider.kind;
  const out: ModelInfo[] = [];
  if (kind === 'anthropic') {
    let after = '';
    for (let page = 0; page < 10; page++) {
      const j = await (await request(env, `/models?limit=100${after ? `&after_id=${after}` : ''}`)).json();
      for (const m of j.data || [])
        out.push({
          id: m.id,
          name: m.display_name,
          contextWindow: m.max_input_tokens,
          maxOutput: m.max_tokens,
          vision: m.capabilities?.image_input?.supported,
          effort: m.capabilities?.effort?.low?.supported,
          embedding: false
        });
      if (!j.has_more) break;
      after = encodeURIComponent(j.last_id);
    }
    return out;
  }
  if (kind === 'gemini') {
    let token = '';
    for (let page = 0; page < 10; page++) {
      const j = await (await request(env, `/models?pageSize=200${token ? `&pageToken=${token}` : ''}`)).json();
      for (const m of j.models || []) {
        const methods: string[] = m.supportedGenerationMethods || [];
        const embedding = methods.some((x) => /embed/i.test(x));
        if (!embedding && !methods.includes('generateContent')) continue;
        out.push({ id: m.name.replace(/^models\//, ''), name: m.displayName, contextWindow: m.inputTokenLimit, maxOutput: m.outputTokenLimit, embedding });
      }
      token = j.nextPageToken ? encodeURIComponent(j.nextPageToken) : '';
      if (!token) break;
    }
    return out;
  }
  const j = await (await request(env, '/models')).json();
  for (const m of Array.isArray(j) ? j : j.data || []) {
    const id = m.id || m.name;
    if (!id) continue;
    const mods: string[] | undefined = m.architecture?.input_modalities || m.input_modalities;
    const price = (v: any) => (v !== undefined && Number(v) >= 0 ? Number(v) * 1e6 : undefined);
    out.push({
      id,
      name: m.name !== id ? m.name : undefined,
      contextWindow: m.context_length || m.context_window || m.max_model_len,
      maxOutput: m.top_provider?.max_completion_tokens || undefined,
      vision: mods ? mods.includes('image') : typeof m.vision === 'boolean' ? m.vision : undefined,
      embedding: /embed/i.test(id) || undefined,
      inputPrice: price(m.pricing?.prompt),
      outputPrice: price(m.pricing?.completion)
    });
  }
  return out;
}
