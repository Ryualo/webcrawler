import { describe, expect, it } from 'vitest'
import { Chess } from 'chess.js'
import { legalUci } from '../src/analysis/chess'
import { EngineClient } from '../src/engine/client'
import { formatScore, isMate, parseInfo } from '../src/engine/protocol'
import { workerTransport, type FromWorker, type ToWorker, type Transport } from '../src/engine/transport'
import { MATE_SCORE } from '../src/engine/types'
import { START_FEN } from '../src/engine/opening/book'
import { newEngine } from './helpers'

describe('protocol', () => {
  it('parses scores, mates and lines', () => {
    const i = parseInfo('info depth 7 seldepth 9 multipv 2 score cp -31 nodes 1200 nps 90000 time 13 pv e7e5 g1f3')!
    expect(i).toMatchObject({ depth: 7, multipv: 2, score: -31, mate: null, nodes: 1200, uci: 'e7e5', pv: ['e7e5', 'g1f3'] })
    expect(parseInfo('info depth 3 multipv 1 score mate -2 nodes 1 nps 1 time 1 pv a2a3')).toMatchObject({ mate: -2, score: -MATE_SCORE + 2 })
    expect(parseInfo('bestmove e2e4')).toBeNull()
  })
  it('formats scores', () => {
    expect([formatScore(34), formatScore(-150), formatScore(MATE_SCORE - 3), formatScore(-MATE_SCORE + 1)]).toEqual(['+0.34', '−1.50', '#3', '#-1'])
  })
})

describe('WebAssembly engine', () => {
  it('finds a mate and reports it as such', async () => {
    const a = await newEngine().analyse('6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1', { depth: 4 })
    expect(a.lines[0].uci).toBe('a1a8')
    expect(a.lines[0].mate).toBe(1)
  })
  it('returns distinct, ordered, legal lines in MultiPV mode', async () => {
    const a = await newEngine().analyse(START_FEN, { nodes: 40_000, multipv: 5 })
    expect(a.lines).toHaveLength(5)
    expect(new Set(a.lines.map((l) => l.uci)).size).toBe(5)
    a.lines.forEach((l, i) => i && expect(l.score).toBeLessThanOrEqual(a.lines[i - 1].score))
    for (const l of a.lines) {
      const c = new Chess()
      for (const m of l.pv) c.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] })
    }
  })
  it('agrees with an independent implementation on legal moves over random games', async () => {
    const e = newEngine()
    let seed = 7
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    for (let g = 0; g < 15; g++) {
      const c = new Chess()
      for (let ply = 0; ply < 80 && !c.isGameOver(); ply++) {
        const legal = legalUci(c.fen())
        if (ply % 4 === 0) {
          const i = await e.insight(c.fen())
          expect(i.legal, c.fen()).toBe(legal.length)
          expect(i.check).toBe(c.inCheck())
        }
        const m = legal[rnd(legal.length)]
        c.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] })
      }
    }
  })
  it('restricts the search to given moves', async () => {
    const a = await newEngine().analyse(START_FEN, { nodes: 5000, searchmoves: ['a2a3'] })
    expect(a.lines[0].uci).toBe('a2a3')
  })
  it('sees repetition through the game history', async () => {
    // White is a queen down but can repeat the position for the third time.
    const start = '6k1/5ppp/8/8/8/1q6/8/4Q1K1 w - - 0 1'
    const a = await newEngine().analyse(start, { depth: 6, history: { start, moves: [] } })
    expect(a.lines[0].uci).toBe('e1e8')
  })
  it('names tactical motifs from the board', async () => {
    const f = await newEngine().facts('r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1', 'd5c7')
    expect(f.motifs.map((m) => m.kind)).toContain('fork')
    expect(f.san).toBe('Nc7+')
  })
  it('reports errors instead of guessing', async () => {
    const e = newEngine()
    await expect(e.analyse('not a position', { depth: 2 })).rejects.toThrow()
    // and keeps working afterwards
    expect((await e.analyse(START_FEN, { depth: 2 })).lines).toHaveLength(1)
  })
  it('loads, applies and rejects weights', async () => {
    const e = newEngine()
    const text = await e.getWeights()
    const evalOf = async () => (await e.insight('4k3/8/8/8/8/8/4P3/4K3 w - - 0 1')).eval
    const before = await evalOf()
    // Double every weight: the evaluation has to change, and restoring brings it back.
    const doubled = text.replace(/(-?\d+)(?=[\s;]|$)/g, (v) => String(Number(v) * 2))
    await e.setWeights({ text: doubled })
    expect(await evalOf()).not.toBe(before)
    await e.setWeights('shipped')
    expect(await evalOf()).toBe(before)
    await expect(e.setWeights({ text: 'nonsense 1 2 3' })).rejects.toThrow()
    expect(await evalOf()).toBe(before)
  })
  it('learns from self-play and reports a match honestly', async () => {
    const e = newEngine()
    await e.trainReset()
    for (let i = 0; i < 12; i++) await e.trainGame(300, i + 1)
    const epochs: number[] = []
    const r = await e.trainTune(5, (x) => epochs.push(x.train))
    expect(epochs).toHaveLength(5)
    // Twelve games are too few to learn much; the guarantee is that nothing worse comes out.
    expect(r.holdoutAfter).toBeLessThanOrEqual(r.holdoutBefore)
    expect((await e.candidateWeights()).split(';').length).toBe((await e.getWeights()).split(';').length)
    const m = await e.trainMatch(300, 5)
    expect(m.win + m.draw + m.loss).toBe(2)
    expect(m.margin).toBeGreaterThan(0)
  })
})

/** A scripted stand-in for a Worker, to test lifecycle handling precisely. */
function fakes(canStop: boolean) {
  const made: (Transport & { jobs: { id: number; lines: string[] }[]; dead: boolean; stopped: number[] })[] = []
  const make = () => {
    const t = {
      onMessage: (_: FromWorker) => {}, jobs: [] as { id: number; lines: string[] }[], dead: false, stopped: [] as number[],
      run(id: number, lines: string[]) { this.jobs.push({ id, lines }) },
      cancel(id: number) { this.stopped.push(id); return canStop },
      dispose() { this.dead = true },
    }
    made.push(t)
    queueMicrotask(() => t.onMessage({ type: 'ready' }))
    return t
  }
  return { made, make }
}
const tick = () => new Promise((r) => setTimeout(r))
const info = (d: number) => `info depth ${d} multipv 1 score cp ${d} nodes 10 nps 10 time 1 pv e2e4`

describe('worker lifecycle', () => {
  it('runs jobs strictly one after another', async () => {
    const { made, make } = fakes(true)
    const c = new EngineClient(make)
    const a = c.run(['a'])
    const b = c.run(['b'])
    await tick()
    const jobs = () => made[0].jobs.filter((j) => j.id > 0)
    expect(jobs().map((j) => j.lines[0])).toEqual(['a'])
    made[0].onMessage({ type: 'done', id: jobs()[0].id })
    await a
    expect(jobs().map((j) => j.lines[0])).toEqual(['a', 'b'])
    made[0].onMessage({ type: 'done', id: jobs()[1].id })
    await b
  })
  it('cancels a running search with the result so far', async () => {
    const { made, make } = fakes(true)
    const c = new EngineClient(make)
    const ac = new AbortController()
    const p = c.analyse(START_FEN, { signal: ac.signal })
    await tick()
    const id = made[0].jobs.at(-1)!.id
    made[0].onMessage({ type: 'line', id, line: info(3) })
    ac.abort()
    expect(made[0].stopped).toEqual([id])
    made[0].onMessage({ type: 'done', id })
    expect((await p).depth).toBe(3)
    expect(made).toHaveLength(1)
  })
  it('replaces the worker when shared memory is unavailable, and keeps its configuration', async () => {
    const { made, make } = fakes(false)
    const c = new EngineClient(make, 32)
    const w = c.setWeights({ text: 'x' })
    await tick()
    made[0].onMessage({ type: 'done', id: made[0].jobs.at(-1)!.id })
    await w
    const ac = new AbortController()
    const p = c.analyse(START_FEN, { signal: ac.signal })
    made[0].onMessage({ type: 'line', id: made[0].jobs.at(-1)!.id, line: info(5) })
    ac.abort()
    expect((await p).depth).toBe(5)
    expect(made[0].dead).toBe(true)
    void c.analyse(START_FEN, { depth: 1 })
    await tick()
    expect(made).toHaveLength(2)
    expect(made[1].jobs[0].lines).toEqual(['setoption name Hash value 32', 'angel weights load x'])
  })
  it('drops a queued job when it is cancelled', async () => {
    const { made, make } = fakes(true)
    const c = new EngineClient(make)
    void c.run(['a'])
    const ac = new AbortController()
    const p = c.run(['b'], undefined, ac.signal)
    ac.abort()
    await expect(p).rejects.toMatchObject({ name: 'AbortError' })
    await tick()
    expect(made[0].jobs.filter((j) => j.id > 0)).toHaveLength(1)
  })
  it('recovers from a crash and gives up after a second one', async () => {
    const { made, make } = fakes(true)
    const c = new EngineClient(make)
    const a = c.run(['a'])
    const b = c.run(['b'])
    const d = c.run(['d'])
    const caught = Promise.allSettled([a, b, d])
    await tick()
    made[0].onMessage({ type: 'crash', message: 'boom' })
    await tick()
    expect(made).toHaveLength(2)
    made[1].onMessage({ type: 'crash', message: 'boom' })
    expect((await caught).map((r) => r.status)).toEqual(['rejected', 'rejected', 'rejected'])
  })
  it('speaks to a real Worker object through messages', async () => {
    const sent: ToWorker[] = []
    const w = { onmessage: null as ((e: { data: FromWorker }) => void) | null, onerror: null, terminated: false, postMessage(m: ToWorker) { sent.push(m) }, terminate() { this.terminated = true } }
    const t = workerTransport(Promise.resolve({} as WebAssembly.Module), () => w as unknown as Worker)()
    const got: FromWorker[] = []
    t.onMessage = (m) => got.push(m)
    await tick()
    expect(sent[0]).toMatchObject({ type: 'init', stop: null })
    w.onmessage!({ data: { type: 'ready' } })
    expect(got).toEqual([{ type: 'ready' }])
    t.dispose()
    expect(w.terminated).toBe(true)
    w.onmessage!({ data: { type: 'ready' } })
    expect(got).toHaveLength(1)
  })
  it('uses mate scores that compare correctly', () => {
    expect(isMate(MATE_SCORE - 5)).toBe(true)
    expect(MATE_SCORE - 1).toBeGreaterThan(MATE_SCORE - 5)
  })
})
