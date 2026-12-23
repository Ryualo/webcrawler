/**
 * Runs language models inside the offscreen document: llama.cpp compiled to
 * WebAssembly (with WebGPU where the computer has it), or Chrome's own model.
 */
import { loopStart } from '../ai/grounding';
import type { Wllama } from '@wllama/wllama';
import type { Completion, Turn } from '../ai/providers';
import { Mutex } from '../core/util';
import { BUILT_IN, DEVICE_MODELS, type DeviceModelState, type DeviceStatus } from './models';

declare const chrome: any;
const url = (p: string) => chrome.runtime.getURL(p);

export interface DeviceRequest {
  model: string;
  system: string;
  turns: Turn[];
  maxTokens: number;
  temperature: number | null;
  json: boolean;
  schema?: object;
}

/** Tokens the model can hold: prompt and answer together. */
export const DEVICE_CONTEXT = 6144;
const UNLOAD_AFTER = 4 * 60_000;

const supported = typeof WebAssembly === 'object' && 'storage' in navigator;

export class DeviceEngine {
  private jobs = new Map<string, { worker: Worker; state: DeviceModelState }>();
  private errors = new Map<string, string>();
  private loaded: { id: string; w: Wllama } | null = null;
  private lock = new Mutex();
  private running = 0;
  private unloadTimer = 0;

  constructor(private changed: (s: DeviceModelState) => void) {}

  get busy() {
    return this.running > 0 || this.jobs.size > 0 || Boolean(this.loaded);
  }

  // ── Files ────────────────────────────────────────────────────────────────

  private async dir(): Promise<any> {
    return (await navigator.storage.getDirectory()).getDirectoryHandle('models', { create: true });
  }
  private async file(name: string): Promise<File | null> {
    try {
      return await (await (await this.dir()).getFileHandle(name)).getFile();
    } catch {
      return null;
    }
  }

  async status(): Promise<DeviceStatus> {
    const models = await Promise.all(
      DEVICE_MODELS.map(async (m): Promise<DeviceModelState> => {
        const job = this.jobs.get(m.id);
        if (job) return job.state;
        const error = this.errors.get(m.id);
        const done = await this.file(`${m.id}.gguf`);
        if (done?.size === m.bytes) return { id: m.id, phase: 'ready', have: m.bytes };
        const part = await this.file(`${m.id}.part`);
        return { id: m.id, phase: part?.size ? 'partial' : 'absent', have: part?.size || 0, error };
      })
    );
    return { models, builtIn: await this.builtIn(), supported };
  }

  download(id: string) {
    const m = DEVICE_MODELS.find((x) => x.id === id);
    if (!m || this.jobs.has(id)) return;
    this.errors.delete(id);
    const worker = new Worker(url('model-fetcher.js')), state: DeviceModelState = { id, phase: 'downloading', have: 0 };
    this.jobs.set(id, { worker, state });
    const end = (s: DeviceModelState) => {
      worker.terminate();
      this.jobs.delete(id);
      this.changed(s);
    };
    worker.onmessage = ({ data }) => {
      if (data.error) {
        this.errors.set(id, data.error);
        return end({ ...state, phase: 'partial', error: data.error });
      }
      Object.assign(state, data);
      if (data.phase === 'ready') end({ ...state });
      else this.changed({ ...state });
    };
    worker.onerror = (e) => {
      this.errors.set(id, e.message || 'The download could not start.');
      end({ ...state, phase: 'partial', error: this.errors.get(id) });
    };
    worker.postMessage(m);
  }

  cancel(id: string) {
    const j = this.jobs.get(id);
    if (!j) return;
    j.worker.terminate(); // what is on disk stays, so it can continue later
    this.jobs.delete(id);
    this.changed({ ...j.state, phase: 'partial' });
  }

  async remove(id: string) {
    this.cancel(id);
    if (this.loaded?.id === id) await this.unload();
    this.errors.delete(id);
    const d = await this.dir();
    // A stopped worker can hold its file for a moment longer.
    for (const f of [`${id}.gguf`, `${id}.part`])
      for (let i = 0; i < 10; i++) {
        try {
          await d.removeEntry(f);
          break;
        } catch (e: any) {
          if (e?.name === 'NotFoundError') break;
          await new Promise((ok) => setTimeout(ok, 100));
        }
      }
  }

  // ── Chrome's own model ───────────────────────────────────────────────────

  private get api(): any {
    return (globalThis as any).LanguageModel;
  }
  async builtIn(): Promise<DeviceStatus['builtIn']> {
    try {
      const a = await this.api?.availability();
      return a === 'available' ? 'ready' : a === 'downloadable' || a === 'downloading' ? 'downloadable' : 'none';
    } catch {
      return 'none';
    }
  }

  private async runBuiltIn(r: DeviceRequest, onDelta: (t: string) => void, signal: AbortSignal): Promise<Completion> {
    const last = r.turns[r.turns.length - 1];
    const session = await this.api.create({
      signal,
      initialPrompts: [...(r.system ? [{ role: 'system', content: r.system }] : []), ...r.turns.slice(0, -1).map((t) => ({ role: t.role, content: t.text }))]
    });
    try {
      let text = '';
      for await (const part of session.promptStreaming(last.text, { signal, ...(r.schema ? { responseConstraint: r.schema } : {}) })) {
        text += part;
        onDelta(part);
      }
      return { text, usage: { input: session.inputUsage || 0, output: 0, estimated: true }, truncated: false };
    } finally {
      session.destroy();
    }
  }

  // ── Downloaded models ────────────────────────────────────────────────────

  private async load(id: string): Promise<Wllama> {
    if (this.loaded?.id === id) return this.loaded.w;
    await this.unload();
    const file = await this.file(`${id}.gguf`);
    if (!file) throw Object.assign(new Error('This model is not downloaded yet.'), { code: 'model' });
    const { Wllama, LoggerWithoutDebug } = await import('@wllama/wllama');
    const start = async (gpu: boolean) => {
      const w = new Wllama({ default: url('wasm/wllama.wasm') }, { logger: LoggerWithoutDebug });
      try {
        await w.loadModel([file], { n_ctx: DEVICE_CONTEXT, n_threads: threads(), ...(gpu ? {} : { n_gpu_layers: 0 }) });
        return w;
      } catch (e) {
        await w.exit().catch(() => undefined);
        throw e;
      }
    };
    let w: Wllama;
    try {
      w = await start(await hasGpu());
    } catch (e) {
      // Some graphics drivers fail to load it; the processor always can.
      if (!(await hasGpu())) throw e;
      w = await start(false);
    }
    this.loaded = { id, w };
    return w;
  }

  private async unload() {
    clearTimeout(this.unloadTimer);
    const w = this.loaded?.w;
    this.loaded = null;
    await w?.exit().catch(() => undefined);
  }

  complete(r: DeviceRequest, onDelta: (t: string) => void, signal: AbortSignal): Promise<Completion> {
    this.running++;
    clearTimeout(this.unloadTimer);
    return this.lock
      .run(async () => {
        signal.throwIfAborted();
        if (r.model === BUILT_IN) return this.runBuiltIn(r, onDelta, signal);
        const w = await this.load(r.model);
        signal.throwIfAborted();
        let text = '', stop = '', input = 0, output = 0, cut = -1;
        const enough = new AbortController();
        try {
          await w.createChatCompletion({
            messages: [...(r.system ? [{ role: 'system' as const, content: r.system }] : []), ...r.turns.map((t) => ({ role: t.role, content: t.text }))] as any,
            max_tokens: r.maxTokens,
            temperature: r.temperature ?? 0.2,
            stream: true,
            stream_options: { include_usage: true },
            chat_template_kwargs: { enable_thinking: false },
            ...(r.schema ? { response_format: { type: 'json_schema', json_schema: { name: 'reply', schema: r.schema } } } : r.json ? { response_format: { type: 'json_object' } } : {}),
            abortSignal: AbortSignal.any([signal, enough.signal]),
            onData: (d: any) => {
              const c = d.choices?.[0], t = c?.delta?.content;
              if (c?.finish_reason) stop = c.finish_reason;
              if (d.usage) (input = d.usage.prompt_tokens), (output = d.usage.completion_tokens);
              if (!t || cut >= 0) return;
              text += t;
              onDelta(t);
              // Small models can get stuck on one sentence. Stop there and keep what came before.
              if (!r.schema && !r.json && (cut = loopStart(text)) >= 0) enough.abort();
            }
          } as any);
        } catch (e: any) {
          if (signal.aborted) throw signal.reason;
          if (cut >= 0) return { text: text.slice(0, cut).trim(), usage: { input, output, estimated: true }, truncated: false };
          await this.unload(); // a failed run can leave the model unusable
          throw e;
        }
        return { text: cut >= 0 ? text.slice(0, cut).trim() : text, usage: { input, output }, truncated: stop === 'length' };
      })
      .finally(() => {
        if (--this.running) return;
        // The model holds a lot of memory; give it back when questions stop coming.
        clearTimeout(this.unloadTimer);
        this.unloadTimer = window.setTimeout(() => void this.unload(), UNLOAD_AFTER);
      });
  }
}

/** Most of the processor, but never all of it: the reader is still using the browser. */
const threads = () => Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 1));

async function hasGpu(): Promise<boolean> {
  try {
    return Boolean(await (navigator as any).gpu?.requestAdapter());
  } catch {
    return false;
  }
}
