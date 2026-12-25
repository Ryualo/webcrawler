import { WorldwalkError, cancelled, isCancelled, throwIfAborted } from '@/core/errors';
import type { CacheStore } from '@/storage/cache';

export interface RequestOptions {
  signal?: AbortSignal;
  method?: 'GET' | 'POST';
  body?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  retries?: number;
  /** Cache lifetime. Omit to skip the cache. */
  cacheMs?: number;
  /** Shown in error messages: "Photon search", "Overpass". */
  service: string;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(cancelled());
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, ms);
    const stop = () => {
      clearTimeout(timer);
      reject(cancelled());
    };
    signal?.addEventListener('abort', stop, { once: true });
  });

/** Serialises requests to a host and keeps a minimum gap between them. */
class HostGate {
  private tail: Promise<void> = Promise.resolve();
  private last = 0;
  constructor(private readonly minGapMs: number) {}
  wait(signal?: AbortSignal): Promise<void> {
    const turn = this.tail.then(async () => {
      if (signal?.aborted) return;
      const gap = this.last + this.minGapMs - Date.now();
      if (gap > 0) await sleep(gap, signal).catch(() => undefined);
      this.last = Date.now();
    });
    this.tail = turn;
    return turn.then(() => throwIfAborted(signal));
  }
}

interface Shared {
  promise: Promise<unknown>;
  controller: AbortController;
  waiting: number;
}

/**
 * All JSON and text traffic goes through one manager so identical requests are
 * shared, public services are not hammered, and every failure becomes a typed error.
 */
export class RequestManager {
  private readonly inFlight = new Map<string, Shared>();
  private readonly gates = new Map<string, HostGate>();

  constructor(
    private readonly cache: CacheStore,
    private readonly fetchImpl: typeof fetch = (...args) => fetch(...args),
    hostGapsMs: Record<string, number> = {},
  ) {
    for (const [host, gap] of Object.entries(hostGapsMs)) this.gates.set(host, new HostGate(gap));
  }

  json<T>(url: string, options: RequestOptions): Promise<T> {
    return this.request(url, options, async (r) => {
      try {
        return (await r.json()) as T;
      } catch {
        throw new WorldwalkError('bad-response', `${options.service} returned something that is not valid data.`);
      }
    });
  }

  text(url: string, options: RequestOptions): Promise<string> {
    return this.request(url, options, (r) => r.text());
  }

  private async request<T>(url: string, o: RequestOptions, read: (r: Response) => Promise<T>): Promise<T> {
    throwIfAborted(o.signal);
    const key = `${o.method ?? 'GET'} ${url} ${o.body ?? ''}`;
    if (o.cacheMs) {
      const hit = await this.cache.get<T>(key);
      if (hit !== undefined) return hit;
      throwIfAborted(o.signal);
    }

    let shared = this.inFlight.get(key);
    if (!shared) {
      const controller = new AbortController();
      const promise = this.attempt(url, o, controller.signal, read).then(async (value) => {
        if (o.cacheMs) await this.cache.set(key, value, o.cacheMs);
        return value;
      });
      shared = { promise, controller, waiting: 0 };
      this.inFlight.set(key, shared);
      const clear = () => {
        if (this.inFlight.get(key) === shared) this.inFlight.delete(key);
      };
      promise.then(clear, clear);
    }
    return this.join(key, shared, o.signal) as Promise<T>;
  }

  /** One caller giving up must not cancel the request for the others. */
  private join(key: string, shared: Shared, signal?: AbortSignal): Promise<unknown> {
    shared.waiting++;
    return new Promise((resolve, reject) => {
      const leave = () => {
        shared.waiting--;
        if (shared.waiting === 0) {
          if (this.inFlight.get(key) === shared) this.inFlight.delete(key);
          shared.controller.abort();
        }
        reject(cancelled());
      };
      signal?.addEventListener('abort', leave, { once: true });
      const done = () => signal?.removeEventListener('abort', leave);
      shared.promise.then(
        (v) => (done(), resolve(v)),
        (e) => (done(), reject(e)),
      );
    });
  }

  private async attempt<T>(
    url: string,
    o: RequestOptions,
    signal: AbortSignal,
    read: (r: Response) => Promise<T>,
  ): Promise<T> {
    const retries = o.retries ?? 1;
    for (let tryNo = 0; ; tryNo++) {
      await this.gates.get(new URL(url).host)?.wait(signal);
      try {
        return await this.once(url, o, signal, read);
      } catch (error) {
        if (isCancelled(error)) throw error;
        const e = error as WorldwalkError;
        const worthRetrying = e.kind === 'timeout' || e.kind === 'unavailable' || e.kind === 'rate-limited';
        if (!worthRetrying || tryNo >= retries) throw e;
        await sleep(Math.min(e.retryAfterMs ?? 800 * 2 ** tryNo, 15000), signal);
      }
    }
  }

  private async once<T>(
    url: string,
    o: RequestOptions,
    signal: AbortSignal,
    read: (r: Response) => Promise<T>,
  ): Promise<T> {
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), o.timeoutMs ?? 20000);
    try {
      const response = await this.fetchImpl(url, {
        method: o.method ?? 'GET',
        body: o.body,
        headers: o.headers,
        signal: AbortSignal.any([signal, timeout.signal]),
      });
      if (!response.ok) throw httpError(response, o.service);
      return await read(response);
    } catch (error) {
      if (error instanceof WorldwalkError) throw error;
      if (signal.aborted) throw cancelled();
      if (timeout.signal.aborted) throw new WorldwalkError('timeout', `${o.service} took too long to answer.`);
      throw networkError(o.service, error);
    } finally {
      clearTimeout(timer);
    }
  }
}

export function httpError(response: Response, service: string): WorldwalkError {
  const after = Number(response.headers.get('retry-after'));
  const retryAfterMs = Number.isFinite(after) && after > 0 ? after * 1000 : undefined;
  if (response.status === 429) {
    return new WorldwalkError('rate-limited', `${service} is limiting requests. Wait a moment and try again.`, 'HTTP 429', retryAfterMs ?? 3000);
  }
  if (response.status >= 500) {
    return new WorldwalkError('unavailable', `${service} is busy or down right now.`, `HTTP ${response.status}`, retryAfterMs);
  }
  return new WorldwalkError('bad-response', `${service} refused the request.`, `HTTP ${response.status}`);
}

export function networkError(service: string, error: unknown): WorldwalkError {
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  return new WorldwalkError(
    offline ? 'offline' : 'unavailable',
    offline ? 'You are offline. Saved projects, samples and cached areas still work.' : `${service} could not be reached.`,
    error instanceof Error ? error.message : undefined,
  );
}
