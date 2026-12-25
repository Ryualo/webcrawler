/**
 * How the opponent picks a move:
 *   1. the engine searches and returns its own candidates (strength: level budget);
 *   2. below full strength, seeded noise blurs the candidate scores (strength only);
 *   3. among candidates within a narrow margin of the leader, the personality prefers the one
 *      leading to the kind of position it wants (style only, never more than STYLE_MARGIN).
 */
import { fenAfter, sanLine, turnOf } from '../../analysis/chess'
import { judge } from '../../analysis/judge'
import { terrainOf } from '../../coach/terrain'
import type { Profile } from '../../player/profile'
import type { EngineClient } from '../client'
import type { OpeningBook } from '../opening/book'
import { isMate } from '../protocol'
import type { Line } from '../types'
import { LEVELS } from './levels'
import { adaptiveStyle, PERSONALITIES, traitsOf, TRAITS, type LiveModel, type PersonalityId, type Style, type Traits, TRAIT_LABEL } from './style'

/** Most centipawns a personality may give up compared with the leading candidate. */
export const STYLE_MARGIN = 30

export interface OpponentSettings {
  level: number
  personality: PersonalityId
  /** Player-specific adaptation; without it "adaptive" plays as balanced. */
  adapt: boolean
  /** Optional caps set by the user. */
  maxDepth: number | null
  moveTimeMs: number
  useBook: boolean
}
export const DEFAULT_OPPONENT: OpponentSettings = { level: 4, personality: 'adaptive', adapt: true, maxDepth: null, moveTimeMs: 2000, useBook: true }

export interface Candidate { uci: string; san: string; score: number; traits: Traits | null; bonus: number }
export interface Decision {
  ply: number
  uci: string
  san: string
  /** Search score of the chosen move, engine's view. */
  score: number
  source: 'book' | 'search'
  depth: number
  nodes: number
  candidates: Candidate[]
  why: string
  /** How the user's previous move went, judged by the engine's own searches. */
  response: { loss: number; terrain: string[] } | null
}

/** Deterministic noise per game, ply and move, so that a reload never changes a decision. */
export function noiseFor(seed: number, ply: number, uci: string): number {
  let h = 2166136261 ^ seed
  for (const c of `${ply}:${uci}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  h ^= h >>> 15
  h = Math.imul(h, 2246822507)
  h ^= h >>> 13
  const u = ((h >>> 0) + 0.5) / 4294967296
  // Logistic noise: heavy enough tails for occasional real mistakes.
  return Math.log(u / (1 - u)) / 1.8
}

export interface PickResult { index: number; bonus: number[] }
/** The pure selection rule; `traits[i]` may be null when a candidate was not examined. */
export function pick(lines: Line[], traits: (Traits | null)[], style: Style, noise: number, rnd: (uci: string) => number): PickResult {
  const blurred = lines.map((l) => (isMate(l.score) && noise < 60 ? l.score : l.score + noise * rnd(l.uci)))
  const top = Math.max(...blurred)
  const bonus = traits.map((t) => {
    if (!t) return 0
    const raw = TRAITS.reduce((a, k) => a + style[k] * t[k], 0)
    return Math.max(-STYLE_MARGIN, Math.min(STYLE_MARGIN, raw * STYLE_MARGIN * 0.8))
  })
  let index = blurred.indexOf(top)
  if (isMate(top)) return { index, bonus }
  let best = -Infinity
  lines.forEach((_, i) => {
    if (blurred[i] < top - STYLE_MARGIN) return
    const u = blurred[i] + bonus[i]
    if (u > best) {
      best = u
      index = i
    }
  })
  return { index, bonus }
}

export interface ChooseInput {
  start: string
  moves: string[]
  settings: OpponentSettings
  profile: Profile | null
  live?: LiveModel
  seed: number
  /** Engine's score after its own previous move, from its view. */
  previousScore: number | null
  book?: OpeningBook | null
  signal?: AbortSignal
  onThinking?: (depth: number) => void
}

export async function chooseMove(engine: EngineClient, x: ChooseInput): Promise<Decision> {
  const fen = fenAfter(x.start, x.moves)
  const me = turnOf(fen)
  const lvl = LEVELS[Math.max(1, Math.min(LEVELS.length, x.settings.level)) - 1]
  const adapted = x.settings.personality === 'adaptive' && x.settings.adapt && x.profile ? adaptiveStyle(x.profile, x.live) : null
  const style = adapted?.style ?? PERSONALITIES[x.settings.personality].style
  const styled = TRAITS.some((k) => Math.abs(style[k]) > 0.05)

  const multipv = styled || lvl.noise ? lvl.multipv : 1
  const res = await engine.analyse(fen, {
    // Levels without noise normally search one line. Style needs alternatives, and gets the extra
    // budget for them, so that choosing a personality does not change the strength.
    nodes: lvl.nodes * (lvl.noise ? 1 : (1 + multipv) / 2) || undefined,
    movetime: x.settings.moveTimeMs,
    depth: x.settings.maxDepth ?? undefined,
    multipv,
    history: { start: x.start, moves: x.moves },
    signal: x.signal,
    onUpdate: (a) => x.onThinking?.(a.depth),
  })
  if (!res.lines.length) throw new Error('no legal moves')

  // The user's last move, judged by how the engine's own score changed across it.
  let response: Decision['response'] = null
  const here = await engine.insight(fen, x.signal)
  if (x.previousScore !== null && x.moves.length) {
    const before = -x.previousScore
    const now = -res.lines[0].score
    const at = await engine.insight(fenAfter(x.start, x.moves.slice(0, -1)), x.signal)
    response = { loss: judge(before, now, false).loss, terrain: terrainOf(at, me === 'w' ? 'b' : 'w', before) }
  }
  const base = { ply: x.moves.length, depth: res.depth, nodes: res.nodes, response }

  // Opening variety: any named reference move the engine itself rates close to its best.
  const book = x.settings.useBook && x.book && x.moves.length < 12 && x.start.startsWith('rnbqkbnr/pppppppp') ? x.book.continuations(x.moves) : []
  if (book.length) {
    const wide = await engine.analyse(fen, { nodes: Math.max(lvl.nodes, 20_000), multipv: 8, signal: x.signal })
    const lead = wide.lines[0].score
    const ok = wide.lines
      .map((l) => ({ l, b: book.find((b) => b.uci === l.uci) }))
      .filter((v) => v.b && v.l.score >= lead - 35)
      .map((v) => ({ ...v, r: noiseFor(x.seed, x.moves.length, v.l.uci) + Math.log(v.b!.lines) }))
      .sort((a, b) => b.r - a.r)
    if (ok.length) {
      const { l } = ok[0]
      return {
        ...base, uci: l.uci, san: sanLine(fen, [l.uci])[0], score: l.score, source: 'book',
        candidates: ok.slice(0, 4).map((o) => ({ uci: o.l.uci, san: sanLine(fen, [o.l.uci])[0], score: o.l.score, traits: null, bonus: 0 })),
        why: 'A named opening move that the engine rates close to its best.',
      }
    }
  }

  // Look at where each serious candidate leads and compare it with the wanted style.
  const lines = res.lines
  const noise = lvl.noise
  const near = lines.map((l) => l.score >= lines[0].score - STYLE_MARGIN - 3 * noise)
  const traits: (Traits | null)[] = []
  for (let i = 0; i < lines.length; i++) {
    if (!styled || !near[i] || traits.filter(Boolean).length >= 6) {
      traits.push(null)
      continue
    }
    traits.push(traitsOf(here, await engine.insight(fenAfter(fen, lines[i].pv.slice(0, 5)), x.signal), me))
  }
  const p = pick(lines, traits, style, noise, (u) => noiseFor(x.seed, x.moves.length, u))
  const l = lines[p.index]
  const t = traits[p.index]
  let why = 'The strongest move found.'
  if (p.index !== 0 && t && p.bonus[p.index] > 2) {
    const k = [...TRAITS].sort((a, b) => style[b] * t[b] - style[a] * t[a])[0]
    why = `Close to the strongest move and leads ${style[k] < 0 ? 'away from' : 'toward'} ${TRAIT_LABEL[k]}.`
  } else if (p.index !== 0) {
    why = 'A move typical for this strength level; not the strongest.'
  } else if (t && p.bonus[0] > 2) {
    why = 'The strongest move, and it also fits the chosen style.'
  }
  return {
    ...base, uci: l.uci, san: sanLine(fen, [l.uci])[0], score: l.score, source: 'search', why,
    candidates: lines.slice(0, 6).map((c, i) => ({ uci: c.uci, san: sanLine(fen, [c.uci])[0], score: c.score, traits: traits[i] ?? null, bonus: Math.round(p.bonus[i]) })),
  }
}

/** Folds the engine's observations of the current game into a live model. */
export function liveModel(decisions: Decision[]): LiveModel {
  const m: LiveModel = { terrain: {} }
  for (const d of decisions) {
    for (const t of d.response?.terrain ?? []) {
      const s = (m.terrain[t as keyof LiveModel['terrain']] ??= { n: 0, loss: 0 })
      s.n++
      s.loss += d.response!.loss
    }
  }
  return m
}
