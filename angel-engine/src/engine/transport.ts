/** How a client talks to an engine instance: a Web Worker in the app, in-process in tests. */
import { loadCore } from './core'

export type ToWorker =
  | { type: 'init'; module: WebAssembly.Module; stop: SharedArrayBuffer | null }
  | { type: 'run'; id: number; lines: string[] }
export type FromWorker =
  | { type: 'ready' }
  | { type: 'line'; id: number; line: string }
  | { type: 'done'; id: number }
  | { type: 'crash'; message: string }

export interface Transport {
  onMessage: (m: FromWorker) => void
  run(id: number, lines: string[]): void
  /** Asks job `id` to end early. Returns false when only `dispose` can end it. */
  cancel(id: number): boolean
  dispose(): void
}
export type TransportFactory = () => Transport

export function workerTransport(module: Promise<WebAssembly.Module>, spawn: () => Worker): TransportFactory {
  return () => {
    const w = spawn()
    // Shared memory needs cross-origin isolation; without it a running search is ended by
    // replacing the worker (see EngineClient).
    const shared = typeof SharedArrayBuffer !== 'undefined' && globalThis.crossOriginIsolated
    const buf = shared ? new SharedArrayBuffer(4) : null
    const flag = buf && new Int32Array(buf)
    let dead = false
    const t: Transport = {
      onMessage: () => {},
      run: (id, lines) => w.postMessage({ type: 'run', id, lines } satisfies ToWorker),
      cancel: (id) => {
        if (!flag) return false
        Atomics.store(flag, 0, id)
        return true
      },
      dispose: () => {
        dead = true
        w.terminate()
      },
    }
    w.onmessage = (e: MessageEvent<FromWorker>) => !dead && t.onMessage(e.data)
    w.onerror = (e) => !dead && t.onMessage({ type: 'crash', message: e.message || 'worker failed to start' })
    module.then(
      (m) => !dead && w.postMessage({ type: 'init', module: m, stop: buf } satisfies ToWorker),
      (e) => t.onMessage({ type: 'crash', message: String(e) }),
    )
    return t
  }
}

/** Runs the engine on the current thread. Used by tests and scripts. */
export function inlineTransport(wasm: BufferSource | WebAssembly.Module): TransportFactory {
  return () => {
    let stopAt = 0
    let job = 0
    let dead = false
    const t: Transport = { onMessage: () => {}, run: () => {}, cancel: (id) => ((stopAt = id), true), dispose: () => (dead = true) }
    const core = loadCore(wasm, {
      onLine: (line) => !dead && t.onMessage({ type: 'line', id: job, line }),
      shouldStop: () => stopAt >= job,
    })
    core.then(() => !dead && t.onMessage({ type: 'ready' }))
    t.run = async (id, lines) => {
      const c = await core
      if (dead) return
      job = id
      for (const l of lines) c.command(l)
      if (!dead) t.onMessage({ type: 'done', id })
    }
    return t
  }
}
