/** Engine instances and how much of the device they may use. */
import wasmUrl from '../engine/angel.wasm?url'
import { EngineClient } from '../engine/client'
import { workerTransport } from '../engine/transport'
import { BUDGETS, type ReviewBudget } from '../coach/review'

export type ResourceMode = 'auto' | 'low' | 'normal' | 'high'
export interface Resources {
  tier: 'low' | 'normal' | 'high'
  hashMb: number
  review: ReviewBudget
  /** Live feedback while coaching. */
  coachNodes: number
  /** Whether play, analysis and background review get separate workers. */
  separate: boolean
}
export function detectTier(cores: number, memoryGb: number): Resources['tier'] {
  return cores <= 2 || memoryGb <= 2 ? 'low' : cores >= 8 && memoryGb >= 8 ? 'high' : 'normal'
}
export function resourcesFor(mode: ResourceMode): Resources {
  const nav = navigator as Navigator & { deviceMemory?: number }
  const tier = mode === 'auto' ? detectTier(nav.hardwareConcurrency || 2, nav.deviceMemory ?? 4) : mode
  if (tier === 'low') return { tier, hashMb: 8, review: BUDGETS.light, coachNodes: 60_000, separate: false }
  if (tier === 'high') return { tier, hashMb: 64, review: BUDGETS.deep, coachNodes: 500_000, separate: true }
  return { tier, hashMb: 24, review: BUDGETS.normal, coachNodes: 200_000, separate: true }
}

type Role = 'play' | 'analysis' | 'review' | 'training'
let module: Promise<WebAssembly.Module> | null = null
const loadModule = () =>
  (module ??= fetch(wasmUrl).then(async (r) => {
    if (!r.ok) throw new Error(`engine download failed (${r.status})`)
    // compileStreaming needs the right MIME type, which some static hosts do not send.
    return WebAssembly.compile(await r.arrayBuffer())
  }))

const clients = new Map<string, EngineClient>()
let current: Resources = { tier: 'normal', hashMb: 24, review: BUDGETS.normal, coachNodes: 200_000, separate: true }
let weights: string | null = null
export const resources = () => current

export function configure(mode: ResourceMode) {
  const next = resourcesFor(mode)
  if (next.tier === current.tier && clients.size) return
  current = next
  clients.forEach((c) => c.dispose())
  clients.clear()
}
/** Evaluation weights used by every engine except the training laboratory. */
export function useWeights(text: string | null) {
  weights = text
  clients.forEach((c, k) => k !== 'training' && void c.setWeights(text ? { text } : 'shipped').catch(() => {}))
}
export function engine(role: Role): EngineClient {
  const key = role === 'training' ? 'training' : current.separate ? role : 'shared'
  let c = clients.get(key)
  if (!c) {
    const spawn = () => new Worker(new URL('../engine/worker.ts', import.meta.url), { type: 'module', name: `angel-${key}` })
    c = new EngineClient(workerTransport(loadModule(), spawn), key === 'training' ? 4 : current.hashMb)
    if (weights && key !== 'training') void c.setWeights({ text: weights }).catch(() => {})
    clients.set(key, c)
  }
  return c
}
