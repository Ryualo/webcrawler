/** The WebAssembly engine on the current Node thread, for the scripts in this folder. */
import { readFileSync } from 'node:fs'
import { EngineClient } from '../src/engine/client'
import { inlineTransport } from '../src/engine/transport'

// Bundled scripts run from the project folder.
export const nodeEngine = (hashMb = 16) => new EngineClient(inlineTransport(readFileSync('src/engine/angel.wasm')), hashMb)
export function args(): Record<string, string> {
  return Object.fromEntries(process.argv.slice(2).map((a) => a.split('=') as [string, string]))
}
/** Small seeded generator, so that every run can be repeated. */
export function random(seed: number) {
  let s = (seed * 2654435761) >>> 0 || 1
  return (n: number) => {
    s ^= s << 13; s >>>= 0
    s ^= s >>> 17
    s ^= s << 5; s >>>= 0
    return s % n
  }
}
