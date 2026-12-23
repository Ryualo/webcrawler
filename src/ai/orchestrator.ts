/**
 * Chooses a model for a task and gets an answer out of it: ordered fallback,
 * retries with backoff, timeouts, context budgeting, usage accounting.
 */
import type { ModelInfo, ModelRef, Secrets, Settings, TaskKind } from '../core/settings';
import { DEVICE_PROVIDER } from '../device/models';
import { SpidarError } from '../core/rpc';
import { sleep } from '../core/util';
import { complete, embed, estimateTokens, listModels, ProviderError, type DeviceRunner, type FetchLike, type ImagePart, type Turn, type Usage } from './providers';

export interface UsageRow {
  day: string;
  model: string;
  providerId: string;
  task: TaskKind;
  calls: number;
  failures: number;
  input: number;
  output: number;
  estimated: boolean;
}

export interface UsageSink {
  record(r: { model: string; providerId: string; task: TaskKind; usage: Usage | null; failed: boolean }): Promise<void>;
  tokensToday(): Promise<number>;
}

export interface AiRequest {
  task: TaskKind;
  /** Built per candidate so each model gets as much context as it can hold. */
  build: (budgetTokens: number, small?: boolean) => { system: string; turns: Turn[] };
  json?: boolean;
  schema?: object;
  maxTokens?: number;
  signal?: AbortSignal;
  onDelta?: (t: string, reset?: boolean) => void;
}

export interface AiResult {
  text: string;
  model: string;
  providerId: string;
  truncated: boolean;
  /** Set when an earlier choice failed and this model answered instead. */
  fallbackFrom?: { model: string; reason: string }[];
}

/** A stronger or broader route that can stand in when a task has none. */
const STAND_INS: Record<TaskKind, TaskKind[]> = {
  classify: ['summarize', 'chat', 'explain', 'reason'],
  summarize: ['explain', 'chat', 'reason'],
  explain: ['chat', 'reason', 'summarize'],
  chat: ['explain', 'reason', 'summarize'],
  reason: ['research', 'chat', 'explain'],
  research: ['reason', 'chat', 'explain'],
  vision: [],
  embed: []
};

/** Work a model of this size does badly. It is only given these when the reader chose it for them. */
const TOO_HARD_ON_DEVICE: TaskKind[] = ['reason', 'research', 'classify', 'vision'];
/** Reading the prompt is the slow part on a processor, so on-device prompts stay short. */
const DEVICE_PROMPT = 1500, DEVICE_REPLY = 700, DEVICE_TIMEOUT = 300_000;

const DEFAULT_CONTEXT = 32_000;
const LOCAL_CONTEXT = 8_000;

export class Orchestrator {
  constructor(
    private load: () => Promise<{ settings: Settings; secrets: Secrets }>,
    private usage: UsageSink,
    private fetchImpl?: FetchLike,
    private pause: typeof sleep = sleep,
    private device?: DeviceRunner
  ) {}

  static candidates(s: Settings, task: TaskKind, needsVision = false): ModelRef[] {
    const out: ModelRef[] = [];
    for (const t of [task, ...STAND_INS[task]])
      for (const r of s.routes[t]) if (!(t !== task && r.providerId === DEVICE_PROVIDER && TOO_HARD_ON_DEVICE.includes(task)) && !out.some((o) => o.model === r.model && o.providerId === r.providerId)) out.push(r);
    if (!needsVision) return out;
    // An explicit vision route is the user's own claim; anything else must be reported as image-capable.
    const known = [...s.routes.vision, ...out];
    return known.filter((r, i) => known.indexOf(r) === i && Orchestrator.info(s, r)?.vision !== false);
  }

  static info(s: Settings, r: ModelRef): ModelInfo | undefined {
    return s.providers.find((p) => p.id === r.providerId)?.models.find((m) => m.id === r.model);
  }

  static contextWindow(s: Settings, r: ModelRef): number {
    const known = Orchestrator.info(s, r)?.contextWindow;
    if (known) return known;
    const p = s.providers.find((x) => x.id === r.providerId);
    return p && /localhost|127\.0\.0\.1|\[::1\]/.test(p.baseUrl) ? LOCAL_CONTEXT : DEFAULT_CONTEXT;
  }

  async configured(task: TaskKind): Promise<boolean> {
    return Orchestrator.candidates((await this.load()).settings, task, task === 'vision').length > 0;
  }

  /** Whether this task would be answered on this computer. */
  async onDevice(task: TaskKind): Promise<boolean> {
    return Orchestrator.candidates((await this.load()).settings, task)[0]?.providerId === DEVICE_PROVIDER;
  }

  private env(s: Settings, secrets: Secrets, ref: ModelRef, signal: AbortSignal) {
    const provider = s.providers.find((p) => p.id === ref.providerId);
    if (!provider) throw new ProviderError('model', 'That provider was removed from Settings.', false);
    const apiKey = secrets[provider.id] || '';
    if (!apiKey && !provider.keyOptional) throw new ProviderError('auth', `${provider.label} has no API key. Add one in Settings.`, false);
    return { provider, apiKey, signal, fetch: this.fetchImpl, device: this.device };
  }

  /** Runs `fn` with a timeout that restarts whenever `touch` is called. */
  private async withTimeout<T>(ms: number, outer: AbortSignal | undefined, fn: (signal: AbortSignal, touch: () => void) => Promise<T>): Promise<T> {
    const ac = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => ac.abort(new ProviderError('timeout', `No answer within ${Math.round(ms / 1000)} seconds.`, true)), ms);
    };
    const onOuter = () => ac.abort(new SpidarError('aborted', 'Stopped.'));
    if (outer?.aborted) onOuter();
    outer?.addEventListener('abort', onOuter, { once: true });
    arm();
    try {
      return await fn(ac.signal, arm);
    } catch (e) {
      throw ac.signal.aborted ? ac.signal.reason : e;
    } finally {
      clearTimeout(timer!);
      outer?.removeEventListener('abort', onOuter);
    }
  }

  private async attempt<T>(s: Settings, run: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    for (let i = 0; ; i++) {
      try {
        return await run();
      } catch (e: any) {
        if (e?.code === 'aborted') throw e;
        if (!(e instanceof ProviderError) || !e.retryable || i >= s.ai.maxRetries) throw e;
        const wait = e.retryAfterMs ?? 600 * 2 ** i + Math.random() * 300;
        if (wait > 20_000) throw e;
        await this.pause(wait, signal);
      }
    }
  }

  async run(req: AiRequest): Promise<AiResult> {
    const { settings: s, secrets } = await this.load();
    const probe = req.build(4000);
    const vision = req.task === 'vision' || probe.turns.some((t) => t.images?.length);
    const candidates = Orchestrator.candidates(s, req.task, vision);
    if (!candidates.length)
      throw new SpidarError('unconfigured', vision ? 'No image-capable model is set. Choose one under Settings, Models.' : s.routes.chat.length ? 'This needs a larger model than the one on this device. Add a provider under Settings, Models.' : 'No AI model is set up yet. Add one under Settings, Models.');
    if (candidates.some((c) => c.providerId !== DEVICE_PROVIDER) && s.ai.dailyTokenLimit > 0 && (await this.usage.tokensToday()) >= s.ai.dailyTokenLimit)
      throw new SpidarError('budget', 'Your daily token limit is reached. Raise it in Settings or wait until tomorrow.');

    const failed: { model: string; reason: string }[] = [];
    let last: any;
    for (const ref of candidates) {
      const info = Orchestrator.info(s, ref);
      const small = ref.providerId === DEVICE_PROVIDER;
      const maxTokens = Math.min(req.maxTokens ?? s.ai.maxOutputTokens, info?.maxOutput ?? Infinity, small ? DEVICE_REPLY : Infinity);
      const window = Orchestrator.contextWindow(s, ref);
      let budget = small ? DEVICE_PROMPT : Math.max(1000, Math.floor((window - maxTokens) * 0.9));
      let emitted = false;
      try {
        for (let shrink = 0; ; shrink++) {
          const { system, turns } = req.build(budget, small);
          try {
            const out = await this.attempt(
              s,
              () =>
                this.withTimeout(small ? Math.max(DEVICE_TIMEOUT, s.ai.timeoutMs) : s.ai.timeoutMs, req.signal, async (signal, touch) => {
                  if (emitted) {
                    req.onDelta?.('', true);
                    emitted = false;
                  }
                  return complete(
                    {
                      ...this.env(s, secrets, ref, signal),
                      onActivity: touch,
                      onDelta: (t) => {
                        touch();
                        emitted = true;
                        req.onDelta?.(t);
                      }
                    },
                    {
                      model: ref.model,
                      system,
                      turns,
                      maxTokens,
                      temperature: s.ai.temperature,
                      effort: info?.effort === false || (info?.effort === undefined && s.providers.find((p) => p.id === ref.providerId)?.kind === 'anthropic') ? null : s.ai.effort,
                      json: Boolean(req.json),
                      schema: req.schema,
                      stream: s.ai.streaming && Boolean(req.onDelta)
                    }
                  );
                }),
              req.signal
            );
            await this.usage.record({ ...ref, task: req.task, usage: out.usage, failed: false });
            return { text: out.text, model: ref.model, providerId: ref.providerId, truncated: out.truncated, fallbackFrom: failed.length ? failed : undefined };
          } catch (e: any) {
            // The advertised window was wrong: halve the context and try the same model again.
            if (e?.code === 'context' && shrink < 2) {
              budget = Math.floor(budget / 2);
              continue;
            }
            throw e;
          }
        }
      } catch (e: any) {
        if (e?.code === 'aborted') throw e;
        last = e;
        failed.push({ model: ref.model, reason: e?.message || String(e) });
        await this.usage.record({ ...ref, task: req.task, usage: null, failed: true });
      }
    }
    if (failed.length > 1) throw new SpidarError(last?.code || 'error', `All ${failed.length} models failed. Last error: ${last?.message}`);
    throw last;
  }

  /** Runs a JSON task; asks once more if the reply cannot be parsed. */
  async json<T>(req: AiRequest, validate: (raw: any) => T | null): Promise<{ value: T; meta: AiResult }> {
    let note = '';
    for (let i = 0; i < 2; i++) {
      const meta = await this.run({
        ...req,
        json: true,
        onDelta: undefined,
        build: (b, small) => {
          const r = req.build(b, small);
          return note ? { ...r, system: `${r.system}\n\n${note}` } : r;
        }
      });
      const value = validate(parseJson(meta.text));
      if (value !== null) return { value, meta };
      note = 'Your previous reply was not the requested JSON. Reply with the JSON object only.';
    }
    throw new SpidarError('format', 'The model did not return a usable answer. Try again or choose another model.');
  }

  async embed(texts: string[], signal?: AbortSignal): Promise<{ vectors: number[][]; space: string } | null> {
    const { settings: s, secrets } = await this.load();
    const ref = s.routes.embed[0];
    if (!ref) return null;
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += 64) {
      const chunk = texts.slice(i, i + 64);
      const r = await this.attempt(s, () => this.withTimeout(s.ai.timeoutMs, signal, (sig) => embed(this.env(s, secrets, ref, sig), ref.model, chunk)), signal);
      await this.usage.record({ ...ref, task: 'embed', usage: r.usage, failed: false });
      out.push(...r.vectors);
    }
    return { vectors: out, space: `${ref.providerId}:${ref.model}` };
  }

  async listModels(providerId: string): Promise<ModelInfo[]> {
    const { settings: s, secrets } = await this.load();
    return this.withTimeout(20_000, undefined, (signal) => listModels(this.env(s, secrets, { providerId, model: '' }, signal)));
  }

  /** A real one-line completion. Success means the model answered. */
  async test(ref: ModelRef): Promise<{ latencyMs: number; reply: string }> {
    const { settings: s, secrets } = await this.load();
    const t0 = Date.now();
    const r = await this.withTimeout(ref.providerId === DEVICE_PROVIDER ? DEVICE_TIMEOUT : 30_000, undefined, (signal) =>
      complete(this.env(s, secrets, ref, signal), {
        model: ref.model,
        system: '',
        turns: [{ role: 'user', text: 'Reply with the single word: connected' }],
        maxTokens: 512,
        temperature: null,
        effort: null,
        json: false,
        stream: false
      })
    );
    await this.usage.record({ ...ref, task: 'classify', usage: r.usage, failed: false });
    return { latencyMs: Date.now() - t0, reply: r.text.trim().slice(0, 80) };
  }
}

export function parseJson(text: string): any {
  const body = text.replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '');
  const starts = [body.indexOf('{'), body.indexOf('[')].filter((i) => i >= 0);
  if (!starts.length) return null;
  const from = Math.min(...starts);
  for (const end of [body.length, Math.max(body.lastIndexOf('}'), body.lastIndexOf(']')) + 1]) {
    try {
      return JSON.parse(body.slice(from, end));
    } catch {
      /* try the tighter slice */
    }
  }
  return null;
}

export { estimateTokens, type ImagePart, type Turn };
