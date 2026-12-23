/**
 * Typed messaging. Every surface calls `rpc.call(method, params)`; the handler
 * runs in the service worker (extension) or in-page (web preview). Streaming
 * calls use a port so closing the surface aborts the provider request.
 */
import type { Api, StreamApi } from './api';

declare const chrome: any;

export class SpidarError extends Error {
  constructor(public code: string, message: string) {
    super(message);
    this.name = 'SpidarError';
  }
}

export interface CallContext {
  /** True when the caller is a page's content script rather than SPIDAR UI. */
  fromPage: boolean;
  tabId?: number;
  signal?: AbortSignal;
  onDelta?: (text: string, reset?: boolean) => void;
}

export type Handlers = {
  [K in keyof Api]: (params: Parameters<Api[K]>[0], ctx: CallContext) => Promise<ReturnType<Api[K]>>;
};

export type StreamHandlers = {
  [K in keyof StreamApi]: (params: Parameters<StreamApi[K]>[0], ctx: CallContext) => Promise<ReturnType<StreamApi[K]>>;
};

export const inExtension = () => {
  try {
    return typeof chrome !== 'undefined' && Boolean(chrome?.runtime?.id);
  } catch {
    return false;
  }
};

export const inExtensionPage = () =>
  inExtension() && typeof location !== 'undefined' && location.protocol === 'chrome-extension:';

let local: { handlers: Handlers; streams: StreamHandlers } | null = null;
const localListeners = new Set<(event: string, data: any) => void>();

/** Web preview: run handlers in this page. */
export function mountLocal(handlers: Handlers, streams: StreamHandlers) {
  local = { handlers, streams };
}
export const emitLocal = (event: string, data: any) => localListeners.forEach((l) => l(event, data));

const toError = (e: any) =>
  new SpidarError(e?.code || 'error', e?.message || 'Something went wrong inside SPIDAR.');

const DEAD = /context invalidated|Extension context/i;
const ASLEEP = /Could not establish connection|Receiving end does not exist|message port closed/i;

export async function call<K extends keyof Api>(method: K, params: Parameters<Api[K]>[0]): Promise<ReturnType<Api[K]>> {
  if (local) return local.handlers[method](params, { fromPage: false });
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await chrome.runtime.sendMessage({ spidar: 3, method, params });
      if (!res) throw new SpidarError('no-response', 'SPIDAR did not answer. Try again.');
      if (!res.ok) throw toError(res.error);
      return res.result;
    } catch (e: any) {
      const msg = String(e?.message || e);
      if (DEAD.test(msg) || !inExtension()) {
        throw new SpidarError('reloaded', 'SPIDAR was updated. Reload this page to reconnect.');
      }
      // The service worker may be starting up: retry only when nothing received the call.
      if (!(e instanceof SpidarError) && ASLEEP.test(msg) && !/port closed/i.test(msg) && attempt < 3) {
        await new Promise((r) => setTimeout(r, 120 * 2 ** attempt));
        continue;
      }
      throw e instanceof SpidarError ? e : toError(e);
    }
  }
}

export function stream<K extends keyof StreamApi>(
  method: K,
  params: Parameters<StreamApi[K]>[0],
  onDelta: (fullText: string) => void,
  signal?: AbortSignal
): Promise<ReturnType<StreamApi[K]>> {
  let full = '';
  const push = (t: string, reset?: boolean) => {
    full = reset ? t : full + t;
    onDelta(full);
  };
  if (local) return local.streams[method](params, { fromPage: false, onDelta: push, signal });
  return new Promise((resolve, reject) => {
    let settled = false;
    let port: any;
    try {
      port = chrome.runtime.connect({ name: 'spidar-stream' });
    } catch {
      return reject(new SpidarError('reloaded', 'SPIDAR was updated. Reload this page to reconnect.'));
    }
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      fn();
      try {
        port.disconnect();
      } catch {
        /* already closed */
      }
    };
    port.onMessage.addListener((m: any) => {
      if (m.delta !== undefined) push(m.delta, m.reset);
      else if (m.done) finish(() => resolve(m.result));
      else if (m.error) finish(() => reject(toError(m.error)));
    });
    port.onDisconnect.addListener(() =>
      finish(() => reject(new SpidarError('interrupted', 'The answer was interrupted because the background worker restarted. Try again.')))
    );
    signal?.addEventListener('abort', () => finish(() => reject(new SpidarError('aborted', 'Stopped.'))), { once: true });
    port.postMessage({ spidar: 3, method, params });
  });
}

/** Methods a content script may invoke. Everything else needs a SPIDAR page. */
export function serveExtension(handlers: Handlers, streams: StreamHandlers, pageAllowed: ReadonlySet<string>) {
  const contextOf = (sender: any): CallContext | null => {
    if (sender?.id !== chrome.runtime.id) return null;
    const own = String(sender.url || '').startsWith(chrome.runtime.getURL(''));
    return { fromPage: !own, tabId: sender.tab?.id };
  };
  const guard = (table: object, method: string, ctx: CallContext | null) => {
    if (!ctx) throw new SpidarError('forbidden', 'Unknown sender.');
    if (!Object.prototype.hasOwnProperty.call(table, method)) throw new SpidarError('unknown-method', `Unknown method ${method}.`);
    if (ctx.fromPage && !pageAllowed.has(method)) throw new SpidarError('forbidden', `${method} is only available from SPIDAR pages.`);
  };
  const pack = (e: any) => ({ code: e?.code || e?.name || 'error', message: String(e?.message || e) });

  chrome.runtime.onMessage.addListener((msg: any, sender: any, reply: (r: any) => void) => {
    if (msg?.spidar !== 3 || !msg.method) return false;
    (async () => {
      const ctx = contextOf(sender);
      guard(handlers, msg.method, ctx);
      return (handlers as any)[msg.method](msg.params, ctx);
    })().then(
      (result) => reply({ ok: true, result }),
      (e) => reply({ ok: false, error: pack(e) })
    );
    return true;
  });

  chrome.runtime.onConnect.addListener((port: any) => {
    if (port.name !== 'spidar-stream') return;
    const ac = new AbortController();
    let open = true;
    const post = (m: any) => open && port.postMessage(m);
    port.onDisconnect.addListener(() => {
      open = false;
      ac.abort(new DOMException('Closed', 'AbortError'));
    });
    port.onMessage.addListener(async (msg: any) => {
      if (msg?.spidar !== 3) return;
      try {
        const ctx = contextOf(port.sender);
        guard(streams, msg.method, ctx);
        const result = await (streams as any)[msg.method](msg.params, {
          ...ctx,
          signal: ac.signal,
          onDelta: (delta: string, reset?: boolean) => post({ delta, reset })
        });
        post({ done: true, result });
      } catch (e) {
        post({ error: pack(e) });
      }
    });
  });
}

/** Background → UI notifications ("memory", "settings", "research", "gaze"). */
export function onEvent(fn: (event: string, data: any) => void): () => void {
  localListeners.add(fn);
  const l = (m: any) => {
    if (m?.spidarEvent) fn(m.spidarEvent, m.data);
  };
  if (inExtension()) chrome.runtime.onMessage.addListener(l);
  return () => {
    localListeners.delete(fn);
    try {
      if (inExtension()) chrome.runtime.onMessage.removeListener(l);
    } catch {
      /* context gone */
    }
  };
}
