/** Loads the Angel WASM module. Works in workers, the browser main thread and Node (tests). */
export interface AngelCore {
  /** Runs one protocol line to completion; output arrives through `onLine`. */
  command(line: string): void
}

export interface CoreHost {
  onLine(line: string): void
  /** Polled during search; returning true ends it. */
  shouldStop(): boolean
}

interface Exports {
  memory: WebAssembly.Memory
  angel_alloc(len: number): number
  angel_command(ptr: number, len: number): void
}

export async function loadCore(source: BufferSource | WebAssembly.Module, host: CoreHost): Promise<AngelCore> {
  let ex: Exports
  const dec = new TextDecoder()
  const enc = new TextEncoder()
  const imports = {
    env: {
      host_now: () => performance.now(),
      host_should_stop: () => (host.shouldStop() ? 1 : 0),
      host_output: (ptr: number, len: number) => host.onLine(dec.decode(new Uint8Array(ex.memory.buffer, ptr, len).slice())),
    },
  }
  const mod = source instanceof WebAssembly.Module ? source : await WebAssembly.compile(source)
  ex = (await WebAssembly.instantiate(mod, imports)).exports as unknown as Exports
  return {
    command(line) {
      const bytes = enc.encode(line)
      const ptr = ex.angel_alloc(bytes.length)
      new Uint8Array(ex.memory.buffer, ptr, bytes.length).set(bytes)
      ex.angel_command(ptr, bytes.length)
    },
  }
}
