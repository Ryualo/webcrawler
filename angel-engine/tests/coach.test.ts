import { describe, expect, it } from 'vitest'
import { Chess } from 'chess.js'
import { fenAfter, play } from '../src/analysis/chess'
import { accuracyOf, judge, winPct } from '../src/analysis/judge'
import { reviewGame, reviewMove, type MoveReview } from '../src/coach/review'
import { assess, gatherFacts, movesIn } from '../src/coach/socratic'
import { START_FEN } from '../src/engine/opening/book'
import { MATE_SCORE } from '../src/engine/types'
import { buildExercise, checkAnswer, queue, seedsFrom } from '../src/training/exercises'
import { INTERVALS, schedule } from '../src/training/schedule'
import starter from '../src/training/starter.json'
import type { Exercise } from '../src/player/records'
import { newEngine, review } from './helpers'

const engine = newEngine()
const B = { nodes: 60_000, multipv: 3 }

describe('judging moves', () => {
  it('orders classes by win probability lost', () => {
    expect(judge(50, 50, true).klass).toBe('best')
    expect(judge(50, 20, false).klass).toBe('good')
    expect(judge(50, -50, false).klass).toBe('inaccuracy')
    expect(judge(50, -100, false).klass).toBe('mistake')
    expect(judge(50, -300, false).klass).toBe('blunder')
  })
  it('takes the situation into account, not centipawns alone', () => {
    // The same 200 centipawns matter in a level game and hardly at all when winning by a rook.
    expect(judge(0, -200, false).loss).toBeGreaterThan(3 * judge(1200, 1000, false).loss)
    expect(judge(MATE_SCORE - 3, 0, false).klass).toBe('blunder')
    expect(judge(0, -MATE_SCORE + 2, false).klass).toBe('blunder')
  })
  it('is monotonic and bounded', () => {
    expect(winPct(0)).toBe(50)
    expect(winPct(MATE_SCORE - 1)).toBe(100)
    expect(accuracyOf(0)).toBe(100)
    expect(accuracyOf(10)).toBeGreaterThan(accuracyOf(20))
  })
})

/** Everything the coach shows must be playable on the board it talks about. */
function check(r: MoveReview) {
  const best = new Chess(r.fen)
  for (const s of r.bestLine) best.move(s)
  const c = new Chess(r.fen)
  play(c, r.uci)
  for (const s of r.replyLine) c.move(s)
}
describe('reviewing', () => {
  it('explains a blundered queen with a line that exists', async () => {
    // 1.e4 e5 2.Qh5 Nc6 3.Qxf7+?? gives up the queen.
    const r = await reviewGame(engine, START_FEN, ['e2e4', 'e7e5', 'd1h5', 'b8c6', 'h5f7', 'e8f7'], B)
    expect(r).toHaveLength(6)
    r.forEach(check)
    const q = r[4]
    expect(q.klass).toBe('blunder')
    expect(q.reasons.length).toBeGreaterThan(0)
    expect(q.replyLine[0]).toBe('Kxf7')
    expect(r[5].klass).toBe('best')
  })
  it("recognises a missed mate and scholar's mate itself", async () => {
    const moves = ['e2e4', 'e7e5', 'f1c4', 'b8c6', 'd1h5', 'g8f6']
    const fen = fenAfter(START_FEN, moves)
    const before = await engine.analyse(fen, B)
    const hit = await reviewMove(engine, 6, before, 'h5f7', null)
    expect(hit).toMatchObject({ klass: 'best', chance: 'mate', chanceTaken: true })
    const after = await engine.analyse(fenAfter(fen, ['h5d1']), B)
    const miss = await reviewMove(engine, 6, before, 'h5d1', after)
    expect(miss).toMatchObject({ klass: 'blunder', chance: 'mate', chanceTaken: false })
    expect(miss.reasons.some((x) => x.kind === 'missed_mate')).toBe(true)
  })
})

describe('Socratic coaching', () => {
  const fen = fenAfter(START_FEN, ['e2e4', 'e7e5', 'f1c4', 'b8c6', 'd1h5'])
  it('reads moves from free text', () => {
    expect(movesIn(START_FEN, 'maybe Nf3 or e4, perhaps g1h3!?').map((m) => m.uci).sort()).toEqual(['e2e4', 'g1f3', 'g1h3'])
    expect(movesIn(START_FEN, 'no idea, really')).toEqual([])
  })
  it('compares answers with its own analysis', async () => {
    const f = await gatherFacts(engine, fen, 60_000)
    expect(f.threat).toMatchObject({ san: 'Qxf7#', gain: 99 })
    const good = await assess(engine, f, { threat: 'Qxf7 mate', candidates: 'g6, Qe7', reply: 'Qf3' })
    const get = (r: typeof good, id: string) => r.find((x) => x.id === id)!
    expect(get(good, 'threat').verdict).toBe('right')
    expect(get(good, 'candidates').verdict).toBe('right')
    const bad = await assess(engine, f, { threat: 'nothing', candidates: 'Nf6' })
    expect(get(bad, 'threat').verdict).toBe('missed')
    expect(get(bad, 'candidates').verdict).toBe('missed')
    expect(get(bad, 'reply').text).toContain('Qxf7#')
    expect(get(bad, 'loose').verdict).toBe('skipped')
  })
})

describe('exercises', () => {
  const fork = '4k3/8/8/3N4/r7/8/5PPP/6K1 w - - 0 1' // no fork: used as a rejected position below
  const mate2 = '6k1/5ppp/8/8/8/8/1r3PPP/R3R1K1 w - - 0 1'
  it('turns only real mistakes into exercises', () => {
    expect(seedsFrom(review({ klass: 'best' }), { type: 'angel' })).toEqual([])
    const s = seedsFrom(review({ klass: 'blunder', loss: 30, chance: 'fork' }), { type: 'angel' })
    expect(s[0]).toMatchObject({ theme: 'tactics', best: 'e2e4' })
  })
  it('keeps a position with one clear solution and rejects an unclear one', async () => {
    const e = await buildExercise(engine, { theme: 'tactics', fen: mate2, best: '', source: { type: 'angel' } }, 0, undefined, 60_000)
    // Two different mates in one: not a fair single-solution question.
    expect(e).toBeNull()
    expect(await buildExercise(engine, { theme: 'tactics', fen: START_FEN, best: '', source: { type: 'angel' } }, 0, undefined, 60_000)).toBeNull()
    expect(await buildExercise(engine, { theme: 'tactics', fen: fork, best: '', source: { type: 'angel' } }, 0, undefined, 60_000)).toBeNull()
    const ok = await buildExercise(engine, { theme: 'tactics', fen: 'r3k3/8/8/3N4/8/8/6PP/6K1 w - - 0 1', best: 'd5c7', source: { type: 'angel' } }, 0, undefined, 60_000)
    expect(ok).toMatchObject({ theme: 'tactics', motif: 'fork' })
    expect(ok!.accept).toEqual(['d5c7'])
    expect(ok!.hints).toHaveLength(3)
    expect((await checkAnswer(engine, ok!, 0, ok!.fen, 'd5c7')).correct).toBe(true)
    const no = await checkAnswer(engine, ok!, 0, ok!.fen, 'g1f2')
    expect(no.correct).toBe(false)
  })
  it('ships self-play exercises that are legal and cover every theme', () => {
    const all = starter as Exercise[]
    expect(new Set(all.map((e) => e.theme)).size).toBe(8)
    for (const e of all) {
      const legal = new Chess(e.fen).moves({ verbose: true }).map((m) => m.lan)
      e.accept.forEach((m) => expect(legal).toContain(m))
      const c = new Chess(e.fen)
      e.line.forEach((m) => expect(play(c, m)).not.toBeNull())
      expect(e.line[0]).toBe(e.accept[0])
      expect(e.source.type).toBe('angel')
    }
  })
  const ex = (p: Partial<Exercise>): Exercise => ({ id: 'x', theme: 'tactics', fen: START_FEN, accept: ['e2e4'], line: ['e2e4'], depth: 1, motif: null, source: { type: 'angel' }, explanation: '', hints: [], created: 0, box: 0, due: 0, attempts: 0, solved: 0, streak: 0, lastResult: null, ...p })
  it('spaces repetitions out on success and brings failures back', () => {
    let e = ex({})
    for (let i = 1; i <= 3; i++) {
      e = schedule(e, true, 0, 1000)
      expect(e.box).toBe(i)
      expect(e.due).toBe(1000 + INTERVALS[i])
    }
    const fail = schedule(e, false, 0, 1000)
    expect(fail).toMatchObject({ box: 1, streak: 0, lastResult: false, due: 1000 + INTERVALS[0] })
    expect(schedule(e, true, 2, 1000).box).toBe(3) // hints do not advance
  })
  it('puts due exercises that match weaknesses first', () => {
    const a = ex({ id: 'a' }), b = ex({ id: 'b', theme: 'endgame' }), late = ex({ id: 'c', due: 99 })
    const q = queue([a, b, late], [{ id: 'w', label: '', detail: '', weight: 2, theme: 'endgame' }], 10, null)
    expect(q.map((e) => e.id)).toEqual(['b', 'a'])
  })
})
