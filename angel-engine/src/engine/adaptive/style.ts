/** Personalities: which kinds of position the opponent steers toward. */
import type { Terrain } from '../../coach/terrain'
import { TERRAIN_LABEL } from '../../coach/terrain'
import type { Profile } from '../../player/profile'
import type { Insight, Side } from '../types'
import { sideIndex } from '../../analysis/chess'

export type PersonalityId = 'balanced' | 'aggressive' | 'defensive' | 'positional' | 'tactical' | 'adaptive'

/** Traits of the position a candidate move leads to, each roughly in -1..1. */
export interface Traits {
  /** Pressure on the user's king. */
  attack: number
  /** Safety of the engine's own king. */
  solidity: number
  /** Captures, checks and tension in the position. */
  complexity: number
  /** Blocked pawn chains. */
  closed: number
  /** Pieces exchanged along the line. */
  trades: number
  /** Better pawns, outposts and space for the engine. */
  structure: number
}
export type TraitKey = keyof Traits
export const TRAITS: TraitKey[] = ['attack', 'solidity', 'complexity', 'closed', 'trades', 'structure']
export const TRAIT_LABEL: Record<TraitKey, string> = {
  attack: 'pressure on your king', solidity: 'a safe king', complexity: 'complicated play', closed: 'closed structures',
  trades: 'exchanges', structure: 'positional pressure',
}
export type Style = Record<TraitKey, number>
const style = (s: Partial<Style>): Style => ({ attack: 0, solidity: 0, complexity: 0, closed: 0, trades: 0, structure: 0, ...s })

export const PERSONALITIES: Record<PersonalityId, { name: string; blurb: string; style: Style }> = {
  balanced: { name: 'Balanced', blurb: 'Plays the move the engine rates highest.', style: style({}) },
  aggressive: { name: 'Aggressive', blurb: 'Aims pieces at your king and keeps them on.', style: style({ attack: 1, complexity: 0.5, trades: -0.6 }) },
  defensive: { name: 'Defensive', blurb: 'Keeps its king safe and simplifies.', style: style({ solidity: 1, trades: 0.6, complexity: -0.6 }) },
  positional: { name: 'Positional', blurb: 'Plays for structure, outposts and space.', style: style({ structure: 1, closed: 0.4, complexity: -0.3 }) },
  tactical: { name: 'Tactical', blurb: 'Seeks tension, checks and open fights.', style: style({ complexity: 1, attack: 0.4, closed: -0.5, trades: -0.3 }) },
  adaptive: { name: 'Adaptive', blurb: 'Steers toward the positions you find hardest, based on your games.', style: style({}) },
}

const clamp = (v: number) => Math.max(-1, Math.min(1, v))

/** Traits of `leaf` compared with the position the engine is choosing in. */
export function traitsOf(now: Insight, leaf: Insight, engine: Side): Traits {
  const e = sideIndex(engine)
  const u = 1 - e
  const sign = engine === 'w' ? 1 : -1
  const pieces = (i: Insight) => i.material[0] + i.material[1]
  const live = (i: Insight) => i.captures + 2 * i.checks + 2 * i.tension + 2 * i.hanging.length
  const pos = (i: Insight) => sign * (i.groups.pawns + i.groups.pieces + i.groups.space + i.groups.placement)
  return {
    attack: clamp((leaf.pressure[u] - now.pressure[u]) / 10),
    solidity: clamp((now.pressure[e] - leaf.pressure[e]) / 10 + (sign * (leaf.groups.king - now.groups.king)) / 120),
    complexity: clamp((live(leaf) - live(now)) / 12),
    closed: clamp((leaf.blocked - now.blocked) / 2 - (leaf.open - now.open) / 2),
    trades: clamp((pieces(now) - pieces(leaf)) / 12),
    structure: clamp((pos(leaf) - pos(now)) / 60),
  }
}

/** Which traits produce which terrain for the user. */
const TARGET: Partial<Record<Terrain, Partial<Style>>> = {
  under_attack: { attack: 1, trades: -0.4 },
  closed: { closed: 1, trades: -0.3, structure: 0.3 },
  open: { closed: -1 },
  tactical: { complexity: 1 },
  queenless: { trades: 0.8 },
  endgame: { trades: 1 },
  worse: { structure: 0.6 },
}

export interface AdaptiveStyle {
  style: Style
  /** Evidence for every steering decision, shown to the user. */
  reasons: { terrain: Terrain | 'growth'; text: string; weight: number }[]
}

/** Observations made during the current game, before it has been reviewed. */
export interface LiveModel { terrain: Partial<Record<Terrain, { n: number; loss: number }>> }

/**
 * Derives the adaptive personality from recorded play. A terrain influences the style by how much
 * more the user loses there than on average, shrunk toward zero for small samples.
 */
export function adaptiveStyle(p: Profile, live?: LiveModel): AdaptiveStyle {
  const s = style({})
  const reasons: AdaptiveStyle['reasons'] = []
  const base = p.avgLoss.value
  if (p.avgLoss.n >= 40) {
    for (const t of Object.keys(TARGET) as Terrain[]) {
      const h = p.terrain[t]
      const l = live?.terrain[t]
      const n = h.n + (l?.n ?? 0)
      if (n < 15) continue
      const avg = (h.value * h.n + (l?.loss ?? 0)) / n
      const excess = (avg - base) * (n / (n + 40))
      if (excess < 0.3) continue
      const w = Math.min(1, excess / 2.5)
      for (const [k, v] of Object.entries(TARGET[t]!) as [TraitKey, number][]) s[k] += v * w
      reasons.push({ terrain: t, weight: w, text: `${TERRAIN_LABEL[t]}: you lose ${avg.toFixed(1)}% win chance per move here against ${base.toFixed(1)}% overall (${n} moves).` })
    }
  }
  // Growing challenge: a user who takes most tactical chances gets sharper positions.
  if (p.tacticsRecent.reliable && p.tacticsRecent.value > 0.6 && p.tacticsRecent.value >= p.tactics.value) {
    const w = Math.min(0.6, (p.tacticsRecent.value - 0.5) * 1.5)
    s.complexity += w
    reasons.push({ terrain: 'growth', weight: w, text: `You now find ${Math.round(100 * p.tacticsRecent.value)}% of your tactical chances, so positions get more complicated.` })
  }
  for (const k of TRAITS) s[k] = Math.max(-1.2, Math.min(1.2, s[k]))
  return { style: s, reasons: reasons.sort((a, b) => b.weight - a.weight) }
}
