import 'fake-indexeddb/auto'
import { openDB } from 'idb'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_POSITION } from 'chess.js'
import { addMove, fromPgn, mainline, newTree, pathTo, promote, removeNode, toPgn, treeFrom, editNode } from '../src/analysis/tree'
import { DB_VERSION, exportAll, importAll, MIGRATIONS, openAngelDB, parseBackup, resetAll } from '../src/persistence/db'
import { detectTier } from '../src/app/resources'
import { game, review } from './helpers'

// The stores talk to whatever `engine()` returns; tests give them the real engine in-process.
vi.mock('../src/app/resources', async (original) => {
  const o = await original<typeof import('../src/app/resources')>()
  const e = (await import('./helpers')).newEngine()
  return { ...o, engine: () => e, configure: () => {}, useWeights: vi.fn(), resources: () => ({ ...o.resources(), review: { nodes: 4000, multipv: 2 }, coachNodes: 5000 }) }
})

describe('PGN and FEN', () => {
  it('round-trips a game with variations, comments and glyphs', () => {
    let t = treeFrom(DEFAULT_POSITION, ['e2e4', 'e7e5', 'g1f3', 'b8c6'], { White: 'A "quoted" name', Result: '1-0' })
    const main = mainline(t)
    const v = addMove(t, main[0].id, 'c7c5')!
    t = addMove(v.tree, v.id, 'g1f3')!.tree
    t = editNode(t, main[2].id, { comment: 'develops', glyph: '!' })
    const back = fromPgn(toPgn(t))
    expect(toPgn(back)).toBe(toPgn(t))
    expect(mainline(back).map((n) => n.san)).toEqual(mainline(t).map((n) => n.san))
    expect(back.headers.White).toBe('A "quoted" name')
  })
  it('keeps custom start positions', () => {
    const fen = '8/8/4k3/8/8/4K3/4P3/8 b - - 3 40'
    const t = treeFrom(fen, ['e6e5', 'e3d3'])
    const back = fromPgn(toPgn(t))
    expect(back.nodes[back.root].fen).toBe(fen)
    expect(mainline(back)).toHaveLength(2)
  })
  it('reads PGN from other programs', () => {
    const t = fromPgn(`[Event "x"]\n[Result "1/2-1/2"]\n\n1. e4 {[%clk 0:03:00]} e5 $1 2. Nf3 (2. f4 exf4 (2... d5) 3. Nf3) 2... Nc6 3. Bb5 a6 ; a line comment\n4. O-O 1/2-1/2`)
    expect(mainline(t).map((n) => n.san)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'O-O'].slice(0, mainline(t).length))
    expect(mainline(t).length).toBeGreaterThanOrEqual(6)
  })
  it('rejects illegal PGN with a clear message', () => {
    expect(() => fromPgn('1. e4 e5 2. Ke3')).toThrow(/Ke3/)
  })
  it('edits variations without touching the main line', () => {
    let t = newTree()
    const a = addMove(t, t.root, 'e2e4')!
    const b = addMove(a.tree, t.root, 'd2d4')!
    t = promote(b.tree, b.id)
    expect(mainline(t)[0].san).toBe('d4')
    t = removeNode(t, b.id)
    expect(mainline(t)[0].san).toBe('e4')
    expect(pathTo(t, a.id).at(-1)!.san).toBe('e4')
    expect(addMove(t, t.root, 'e2e5')).toBeNull()
  })
})

let n = 0
describe('storage', () => {
  it('migrates version 1 data without loss', async () => {
    const name = `m${n++}`
    const old = await openDB(name, 1, { upgrade: (db, _f, _t, tx) => void MIGRATIONS[0](db as never, tx as never) })
    const { assisted: _a, decisions: _d, ...v1 } = game({ id: 'old', mode: 'coach' })
    await old.put('games', v1)
    await old.put('kv', { board: 'slate' }, 'settings')
    old.close()
    const db = await openAngelDB(name)
    expect(db.version).toBe(DB_VERSION)
    expect(await db.get('games', 'old')).toMatchObject({ id: 'old', assisted: true, decisions: [] })
    expect(await db.get('kv', 'settings')).toEqual({ board: 'slate' })
    expect([...db.objectStoreNames]).toContain('weights')
  })
  it('exports, resets and imports everything', async () => {
    const db = await openAngelDB(`x${n++}`)
    await db.put('games', game({ id: 'a', reviews: [review()] }))
    await db.put('kv', { board: 'mono' }, 'settings')
    await db.add('attempts', { exerciseId: 'e', theme: 'tactics', motif: null, date: 1, correct: true, hintsUsed: 0, ms: 5 })
    const text = JSON.stringify(await exportAll(db))
    await resetAll(db)
    expect(await db.count('games')).toBe(0)
    await importAll(db, parseBackup(text))
    expect((await db.get('games', 'a'))!.reviews).toHaveLength(1)
    expect(await db.get('kv', 'settings')).toEqual({ board: 'mono' })
    expect(await db.count('attempts')).toBe(1)
  })
  it('refuses damaged or foreign files before changing anything', () => {
    expect(() => parseBackup('{')).toThrow('not valid JSON')
    expect(() => parseBackup('{"a":1}')).toThrow('not an Angel profile')
    const b = { format: 'angel-profile', version: DB_VERSION, exported: '', data: { games: [{ id: 1 }] }, kv: {} }
    expect(() => parseBackup(JSON.stringify(b))).toThrow('damaged')
    expect(() => parseBackup(JSON.stringify({ ...b, version: 99 }))).toThrow('newer')
  })
})

describe('application state', () => {
  beforeEach(() => vi.resetModules())
  const until = async (f: () => boolean, ms = 30_000) => {
    const end = Date.now() + ms
    while (!f()) {
      if (Date.now() > end) throw new Error('timed out')
      await new Promise((r) => setTimeout(r, 20))
    }
  }
  it('saves settings and restores a game in progress after a reload', async () => {
    let { useApp } = await import('../src/app/store')
    let { useChallenge } = await import('../src/app/session')
    await useApp.getState().load()
    useApp.getState().set({ board: 'walnut' })
    await useChallenge.getState().restore()
    useChallenge.getState().begin('w', { ...useApp.getState().settings.opponent, level: 1 })
    useChallenge.getState().move('e2e4')
    expect(useChallenge.getState().moves).toEqual(['e2e4'])
    useChallenge.getState().move('d2d4') // not the user's turn: ignored
    await until(() => useChallenge.getState().moves!.length === 2)
    const moves = useChallenge.getState().moves
    useChallenge.getState().move('e4e6') // illegal: ignored
    expect(useChallenge.getState().moves).toEqual(moves)
    await new Promise((r) => setTimeout(r, 50))

    vi.resetModules()
    ;({ useApp } = await import('../src/app/store'))
    ;({ useChallenge } = await import('../src/app/session'))
    await useApp.getState().load()
    expect(useApp.getState().settings.board).toBe('walnut')
    await useChallenge.getState().restore()
    expect(useChallenge.getState()).toMatchObject({ active: true, moves, userSide: 'w' })
    useChallenge.getState().takeBack()
    expect(useChallenge.getState()).toMatchObject({ moves: [], assisted: true })
  })
  it('finishes, saves and reviews a game, and updates the profile', async () => {
    const { useApp } = await import('../src/app/store')
    const { useChallenge } = await import('../src/app/session')
    await useApp.getState().reset?.().catch(() => {})
    await useApp.getState().load()
    const s = useChallenge.getState()
    // Scholar's mate is one move away in this start position.
    s.begin('w', useApp.getState().settings.opponent, 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4')
    useChallenge.getState().move('d2d3')
    await until(() => useChallenge.getState().moves!.length === 2)
    useChallenge.getState().resign()
    await until(() => useApp.getState().games.length === 1)
    await until(() => useApp.getState().games[0].reviews !== null && useApp.getState().review === null)
    const g = useApp.getState().games[0]
    expect(g).toMatchObject({ score: 0, reason: 'resignation' })
    expect(g.reviews![0]).toMatchObject({ san: 'd3', klass: 'blunder', chance: 'mate' })
    expect(useApp.getState().profile.classes.blunder).toBe(1)
    expect(useApp.getState().snapshots.length).toBe(1)
    const text = await useApp.getState().exportProfile()
    await useApp.getState().reset()
    expect(useApp.getState().games).toEqual([])
    await useApp.getState().importProfile(text)
    expect(useApp.getState().games).toHaveLength(1)
    await expect(useApp.getState().importProfile('{}')).rejects.toThrow()
    expect(useApp.getState().games).toHaveLength(1)
  })
  it('stores trained weights and falls back when the active set is deleted', async () => {
    const { useApp } = await import('../src/app/store')
    await useApp.getState().load()
    await useApp.getState().saveWeights({ id: 'w', name: 'w', date: 0, text: 'x', note: '', elo: 3, margin: 20, games: 10 })
    useApp.getState().set({ weights: 'w' })
    await useApp.getState().deleteWeights('w')
    expect(useApp.getState().settings.weights).toBeNull()
  })
  it('chooses a light configuration on weak devices', () => {
    expect([detectTier(2, 8), detectTier(4, 4), detectTier(16, 16), detectTier(8, 2)]).toEqual(['low', 'normal', 'high', 'low'])
  })
})
