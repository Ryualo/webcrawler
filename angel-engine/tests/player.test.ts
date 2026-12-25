import { describe, expect, it } from 'vitest'
import { adaptiveStyle, PERSONALITIES } from '../src/engine/adaptive/style'
import { chooseMove, DEFAULT_OPPONENT, liveModel, noiseFor, pick, STYLE_MARGIN } from '../src/engine/adaptive/choose'
import { LEVELS } from '../src/engine/adaptive/levels'
import { loadBook, START_FEN } from '../src/engine/opening/book'
import { MATE_SCORE, type Line } from '../src/engine/types'
import { buildProfile, MIN, priorities, RECENT, resolved, strengthFromLoss, weaknesses } from '../src/player/profile'
import type { GameRecord } from '../src/player/records'
import { positions } from '../src/analysis/chess'
import { game, newEngine, review } from './helpers'

const engine = newEngine()
const many = (n: number, f: (i: number) => GameRecord) => Array.from({ length: n }, (_, i) => f(i))
/** A user who plays well in general and badly when their king is attacked. */
const shaky = many(8, () => game({
  reviews: Array.from({ length: 20 }, (_, i) => review({
    ply: 24 + i * 2, loss: i % 4 === 0 ? 12 : 1, klass: i % 4 === 0 ? 'mistake' : 'excellent', terrain: i % 4 === 0 ? ['under_attack'] : ['open'],
  })),
}))

describe('player profile', () => {
  it('draws no conclusions from nothing or from little', () => {
    const p = buildProfile([], [])
    expect(p.strength).toBeNull()
    expect(p.accuracy.reliable).toBe(false)
    expect(weaknesses(p)).toEqual([])
    const one = buildProfile([game({ reviews: [review({ loss: 40, klass: 'blunder', chance: 'fork', terrain: ['endgame'] })] })], [])
    expect(one.strength).toBeNull()
    expect(weaknesses(one)).toEqual([])
  })
  it('counts results by colour and ignores unfinished games', () => {
    const p = buildProfile([game({ score: 1 }), game({ score: 0, userSide: 'b' }), game({ score: 0.5 }), game({ score: null })], [])
    expect(p.record).toEqual({ win: 1, draw: 1, loss: 1 })
    expect(p.recordBySide.b).toEqual({ win: 0, draw: 0, loss: 1 })
  })
  it('measures tactics from chances that really occurred', () => {
    const g = game({ reviews: [
      review({ chance: 'fork', chanceTaken: true }), review({ chance: 'fork', loss: 25, klass: 'blunder' }), review({ chance: 'fork', loss: 25, klass: 'blunder' }),
      review({ chance: 'fork', loss: 25, klass: 'blunder' }), review({ side: 'b', chance: 'fork' }),
    ] })
    const p = buildProfile([g], [])
    expect(p.motifs[0]).toMatchObject({ kind: 'fork', chances: 4, found: 1 })
    expect(weaknesses(p)[0]).toMatchObject({ id: 'miss-fork', theme: 'tactics' })
  })
  it('finds the area where the user loses the most', () => {
    const w = weaknesses(buildProfile(shaky, []))
    expect(w[0]).toMatchObject({ id: 'terrain-under_attack', theme: 'defense' })
  })
  it('spots a repeated opening mistake', () => {
    const bad = () => game({ opening: { eco: 'C50', name: 'Italian Game' }, reviews: [review({ ply: 6, loss: 9, klass: 'inaccuracy', uci: 'h2h3', san: 'h3' })] })
    expect(buildProfile([bad()], []).repeated).toHaveLength(0)
    expect(buildProfile([bad(), bad()], []).repeated[0]).toMatchObject({ san: 'h3', count: 2 })
  })
  it('recognises a weakness that has gone', () => {
    const good = many(8, () => game({ reviews: Array.from({ length: 20 }, (_, i) => review({ ply: 24 + i * 2, loss: 1, klass: 'excellent', terrain: i % 4 === 0 ? ['under_attack'] : ['open'] })) }))
    expect(resolved([...shaky, ...good]).map((w) => w.id)).toContain('terrain-under_attack')
    const all = [...shaky, ...good]
    expect(priorities(buildProfile(all, []), all).map((w) => w.id)).not.toContain('terrain-under_attack')
    expect(resolved(shaky)).toEqual([])
    // Far enough back, old habits also stop steering the opponent.
    expect(adaptiveStyle(buildProfile([...shaky, ...many(RECENT, () => ({ ...good[0], id: 'later', date: Date.now() }))], [])).reasons).toEqual([])
  })
  it('keeps assisted games out of the strength estimate and states a range', () => {
    const g = (assisted: boolean) => many(4, () => game({ assisted, reviews: Array.from({ length: 20 }, (_, i) => review({ ply: 2 * i, loss: 3, klass: 'good' })) }))
    expect(buildProfile(g(true), []).strength).toBeNull()
    const s = buildProfile(g(false), []).strength!
    expect(s.low).toBeLessThan(s.value)
    expect(s.high).toBeGreaterThan(s.value)
    expect(strengthFromLoss(1)).toBeGreaterThan(strengthFromLoss(6))
    expect(MIN.rating).toBeGreaterThan(1)
  })
})

const line = (uci: string, score: number): Line => ({ uci, pv: [uci], score, mate: null, depth: 8 })
const T = { attack: 0, solidity: 0, complexity: 0, closed: 0, trades: 0, structure: 0 }

describe('adaptive opponent', () => {
  it('never lets style cost more than the margin', () => {
    const wild = { ...T, attack: 1 }
    const r = pick([line('a', 50), line('b', 50 - STYLE_MARGIN - 1), line('c', 40)], [T, { ...T, attack: 1 }, { ...T, attack: 1 }], wild, 0, () => 0)
    expect(r.index).toBe(2)
    const mate = pick([line('a', MATE_SCORE - 2), line('b', MATE_SCORE - 9)], [T, { ...T, attack: 1 }], wild, 0, () => 0)
    expect(mate.index).toBe(0)
  })
  it('is deterministic for a game, so reloading cannot change a move', () => {
    expect(noiseFor(5, 10, 'e2e4')).toBe(noiseFor(5, 10, 'e2e4'))
    expect(noiseFor(5, 10, 'e2e4')).not.toBe(noiseFor(6, 10, 'e2e4'))
  })
  it('steers toward measured weaknesses and stays balanced without evidence', () => {
    expect(adaptiveStyle(buildProfile([], [])).reasons).toEqual([])
    const s = adaptiveStyle(buildProfile(shaky, []))
    expect(s.style.attack).toBeGreaterThan(0.2)
    expect(s.reasons[0].terrain).toBe('under_attack')
  })
  it('learns within the current game', () => {
    const d = (loss: number) => ({ ply: 0, uci: '', san: '', score: 0, source: 'search' as const, depth: 1, nodes: 1, candidates: [], why: '', response: { loss, terrain: ['closed'] } })
    expect(liveModel([d(4), d(8)]).terrain.closed).toEqual({ n: 2, loss: 12 })
  })
  it('keeps strength, depth, personality and adaptation separate', async () => {
    const base = { start: START_FEN, moves: ['e2e4'], profile: buildProfile(shaky, []), seed: 3, previousScore: null }
    const o = { ...DEFAULT_OPPONENT, useBook: false, level: 9, moveTimeMs: 20_000 }
    // The hash table remembers earlier searches, so every comparison starts from an empty one.
    await engine.newGame()
    const plain = await chooseMove(engine, { ...base, settings: { ...o, personality: 'balanced' } })
    await engine.newGame()
    const off = await chooseMove(engine, { ...base, settings: { ...o, personality: 'adaptive', adapt: false } })
    expect(off.uci).toBe(plain.uci)
    const d = await chooseMove(engine, { ...base, settings: { ...o, personality: 'balanced', maxDepth: 3 } })
    expect(d.depth).toBeLessThanOrEqual(3)
    expect(plain.depth).toBeGreaterThan(3)
  })
  it('lets personalities reach different moves of similar quality', async () => {
    const fens = ['r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P1B2/2PBPN2/PP1N1PPP/R2QK2R w KQ - 4 8', 'r2q1rk1/1b2bppp/p1n1pn2/1pp5/3P4/P1NBPN2/1P2QPPP/R1BR2K1 w - - 0 12', 'r1bqk2r/ppp2ppp/2np1n2/2b1p3/2B1P3/2PP1N2/PP3PPP/RNBQK2R w KQkq - 0 6']
    let differ = 0
    for (const start of fens) {
      const got = new Set<string>()
      for (const personality of ['balanced', 'aggressive', 'defensive', 'positional', 'tactical'] as const) {
        const d = await chooseMove(engine, { start, moves: [], profile: null, seed: 1, previousScore: null, settings: { ...DEFAULT_OPPONENT, personality, level: 9, useBook: false, moveTimeMs: 20_000 } })
        expect(d.score).toBeGreaterThanOrEqual(d.candidates[0].score - STYLE_MARGIN)
        got.add(d.uci)
      }
      if (got.size > 1) differ++
    }
    expect(differ).toBeGreaterThan(0)
    expect(Object.keys(PERSONALITIES)).toHaveLength(6)
  })
  it('has levels that only ever get stronger settings', () => {
    LEVELS.forEach((l, i) => {
      if (!i) return
      expect(l.rating).toBeGreaterThan(LEVELS[i - 1].rating)
      expect(l.noise).toBeLessThanOrEqual(LEVELS[i - 1].noise)
    })
  })
})

describe('opening reference', () => {
  it('names openings by moves and by transposition', async () => {
    const b = await loadBook()
    const naj = ['e2e4', 'c7c5', 'g1f3', 'd7d6', 'd2d4', 'c5d4', 'f3d4', 'g8f6', 'b1c3', 'a7a6']
    expect(b.identify(positions(START_FEN, naj).slice(1))?.name).toContain('Najdorf')
    const swapped = ['g1f3', 'c7c5', 'e2e4', 'd7d6', 'd2d4', 'c5d4', 'f3d4', 'g8f6', 'b1c3', 'a7a6']
    expect(b.identify(positions(START_FEN, swapped).slice(1))?.name).toContain('Najdorf')
    expect(b.continuations(['a2a4', 'a7a5', 'h2h4', 'h7h5', 'b2b4'])).toEqual([])
    expect(b.continuations([]).length).toBeGreaterThan(10)
  })
  it('uses only sound reference moves for variety', async () => {
    const d = await chooseMove(engine, { start: START_FEN, moves: [], profile: null, seed: 11, previousScore: null, book: await loadBook(), settings: { ...DEFAULT_OPPONENT, personality: 'balanced' } })
    expect(d.source).toBe('book')
    expect(['e2e4', 'd2d4', 'g1f3', 'c2c4', 'g2g3', 'b1c3', 'e2e3', 'd2d3', 'b2b3', 'c2c3']).toContain(d.uci)
  })
})
