/** Application state: loads everything from IndexedDB, saves every change, runs game reviews. */
import type { IDBPDatabase } from 'idb'
import { create } from 'zustand'
import { exercisesFromGame } from '../training/exercises'
import { schedule } from '../training/schedule'
import { reviewGame } from '../coach/review'
import { adaptiveStyle } from '../engine/adaptive/style'
import { DEFAULT_OPPONENT, type OpponentSettings } from '../engine/adaptive/choose'
import { exportAll, importAll, openAngelDB, parseBackup, resetAll, type AngelDB, type RepertoireLine, type Snapshot, type WeightSet } from '../persistence/db'
import { buildProfile, type Profile } from '../player/profile'
import type { Attempt, Exercise, GameRecord } from '../player/records'
import { configure, engine, resources, useWeights, type ResourceMode } from './resources'
import starter from '../training/starter.json'

export type BoardTheme = 'patina' | 'slate' | 'walnut' | 'mono'
export interface Settings {
  board: BoardTheme
  showLegal: boolean
  coordinates: boolean
  animate: boolean
  resource: ResourceMode
  autoReview: boolean
  /** Coach stops the game after moves at least this bad. */
  coachStop: 'inaccuracy' | 'mistake' | 'blunder'
  opponent: OpponentSettings
  /** Id of the active trained weight set; null for the shipped weights. */
  weights: string | null
}
export const DEFAULTS: Settings = {
  board: 'patina', showLegal: true, coordinates: true, animate: true, resource: 'auto', autoReview: true, coachStop: 'inaccuracy',
  opponent: DEFAULT_OPPONENT, weights: null,
}

interface State {
  status: 'loading' | 'ready' | 'failed'
  error: string
  settings: Settings
  games: GameRecord[]
  exercises: Exercise[]
  attempts: Attempt[]
  snapshots: Snapshot[]
  weights: WeightSet[]
  repertoire: RepertoireLine[]
  profile: Profile
  /** Background review in progress. */
  review: { gameId: string; done: number; total: number; stage: 'moves' | 'exercises' } | null
  reviewError: string
}
interface Actions {
  load(): Promise<void>
  set(patch: Partial<Settings>): void
  saveGame(g: GameRecord): Promise<void>
  deleteGame(id: string): Promise<void>
  requestReview(id: string): void
  record(e: Exercise, correct: boolean, hintsUsed: number, ms: number): Promise<void>
  saveWeights(w: WeightSet): Promise<void>
  deleteWeights(id: string): Promise<void>
  saveLine(l: RepertoireLine): Promise<void>
  deleteLine(id: string): Promise<void>
  exportProfile(): Promise<string>
  importProfile(text: string): Promise<void>
  reset(): Promise<void>
}

let db: IDBPDatabase<AngelDB>
export const database = () => db
let queue: string[] = []
let working = false
/** Bumped on import and reset so that a running review cannot write into the new profile. */
let epoch = 0

export const useApp = create<State & Actions>((set, get) => ({
  status: 'loading',
  error: '',
  settings: DEFAULTS,
  games: [],
  exercises: [],
  attempts: [],
  snapshots: [],
  weights: [],
  repertoire: [],
  profile: buildProfile([], []),
  review: null,
  reviewError: '',

  async load() {
    try {
      db ??= await openAngelDB()
      const [saved, games, exercises, attempts, snapshots, weights, repertoire] = await Promise.all([
        db.get('kv', 'settings') as Promise<Partial<Settings> | undefined>,
        db.getAllFromIndex('games', 'date'), db.getAll('exercises'), db.getAll('attempts'), db.getAll('snapshots'), db.getAll('weights'), db.getAll('repertoire'),
      ])
      const settings: Settings = { ...DEFAULTS, ...saved, opponent: { ...DEFAULTS.opponent, ...saved?.opponent } }
      // Positions from Angel's own self-play games give new users something to solve.
      const have = new Set(exercises.map((e) => e.id))
      const fresh = (starter as Exercise[]).filter((e) => !have.has(e.id))
      if (fresh.length) {
        const tx = db.transaction('exercises', 'readwrite')
        await Promise.all([...fresh.map((e) => tx.store.put(e)), tx.done])
      }
      configure(settings.resource)
      useWeights(weights.find((w) => w.id === settings.weights)?.text ?? null)
      set({ status: 'ready', settings, games, exercises: [...exercises, ...fresh], attempts, snapshots, weights, repertoire, profile: buildProfile(games, attempts) })
      // Reviews interrupted by closing the page are picked up again.
      if (settings.autoReview) games.filter((g) => !g.reviews && g.moves.length >= 6 && g.mode !== 'import').forEach((g) => get().requestReview(g.id))
    } catch (e) {
      set({ status: 'failed', error: e instanceof Error ? e.message : String(e) })
    }
  },

  set(patch) {
    const settings = { ...get().settings, ...patch }
    set({ settings })
    void db.put('kv', settings, 'settings')
    if (patch.resource) {
      configure(patch.resource)
      useWeights(get().weights.find((w) => w.id === settings.weights)?.text ?? null)
    }
    if ('weights' in patch) useWeights(get().weights.find((w) => w.id === settings.weights)?.text ?? null)
  },

  async saveGame(g) {
    await db.put('games', g)
    const games = [...get().games.filter((x) => x.id !== g.id), g].sort((a, b) => a.date - b.date)
    set({ games, profile: buildProfile(games, get().attempts) })
  },
  async deleteGame(id) {
    queue = queue.filter((q) => q !== id)
    const gone = get().exercises.filter((e) => e.source.type === 'game' && e.source.gameId === id)
    const tx = db.transaction(['games', 'exercises'], 'readwrite')
    await Promise.all([tx.objectStore('games').delete(id), ...gone.map((e) => tx.objectStore('exercises').delete(e.id)), tx.done])
    const games = get().games.filter((x) => x.id !== id)
    set({ games, exercises: get().exercises.filter((e) => !gone.includes(e)), profile: buildProfile(games, get().attempts) })
  },

  requestReview(id) {
    if (!queue.includes(id)) queue.push(id)
    void drain()
  },

  async record(e, correct, hintsUsed, ms) {
    const now = Date.now()
    const next = schedule(e, correct, hintsUsed, now)
    const a: Attempt = { exerciseId: e.id, theme: e.theme, motif: e.motif, date: now, correct, hintsUsed, ms }
    const tx = db.transaction(['exercises', 'attempts'], 'readwrite')
    await Promise.all([tx.objectStore('exercises').put(next), tx.objectStore('attempts').add(a), tx.done])
    const attempts = [...get().attempts, a]
    set({ exercises: get().exercises.map((x) => (x.id === e.id ? next : x)), attempts, profile: buildProfile(get().games, attempts) })
  },

  async saveWeights(w) {
    await db.put('weights', w)
    set({ weights: [...get().weights.filter((x) => x.id !== w.id), w] })
  },
  async deleteWeights(id) {
    if (get().settings.weights === id) get().set({ weights: null })
    await db.delete('weights', id)
    set({ weights: get().weights.filter((x) => x.id !== id) })
  },
  async saveLine(l) {
    await db.put('repertoire', l)
    set({ repertoire: [...get().repertoire.filter((x) => x.id !== l.id), l] })
  },
  async deleteLine(id) {
    await db.delete('repertoire', id)
    set({ repertoire: get().repertoire.filter((x) => x.id !== id) })
  },

  async exportProfile() {
    return JSON.stringify(await exportAll(db))
  },
  async importProfile(text) {
    const b = parseBackup(text)
    epoch++
    queue = []
    await importAll(db, b)
    set({ review: null })
    await get().load()
  },
  async reset() {
    epoch++
    queue = []
    await resetAll(db)
    set({ review: null })
    await get().load()
  },
}))

/** Works through the review queue, one game at a time, on the review engine. */
async function drain() {
  if (working) return
  working = true
  const { setState: set, getState: get } = useApp
  while (queue.length) {
    const id = queue.shift()!
    const g = get().games.find((x) => x.id === id)
    if (!g || g.reviews) continue
    const at = epoch
    const live = () => at === epoch && get().games.some((x) => x.id === id)
    set({ review: { gameId: id, done: 0, total: g.moves.length, stage: 'moves' }, reviewError: '' })
    try {
      const reviews = await reviewGame(engine('review'), g.start, g.moves, resources().review, {
        onProgress: (done, total) => live() && set({ review: { gameId: id, done, total, stage: 'moves' } }),
      })
      if (!live()) continue
      const evals = g.moves.map((_, i) => {
        const r = reviews.find((x) => x.ply === i)
        return r ? (r.side === 'w' ? r.playedScore : -r.playedScore) : (g.evals[i] ?? 0)
      })
      const done: GameRecord = { ...get().games.find((x) => x.id === id)!, reviews, evals }
      await get().saveGame(done)
      set({ review: { gameId: id, done: g.moves.length, total: g.moves.length, stage: 'exercises' } })
      const known = new Set(get().exercises.map((e) => e.id))
      const fresh = await exercisesFromGame(engine('review'), done, known, Date.now())
      if (!live()) continue
      for (const e of fresh) await db.put('exercises', e)
      set({ exercises: [...get().exercises, ...fresh] })
      await snapshot()
    } catch (e) {
      if (at === epoch) set({ reviewError: e instanceof Error ? e.message : String(e) })
    } finally {
      if (at === epoch) set({ review: null })
    }
  }
  working = false
}

/** Stores the learned parameters after each reviewed game, so their evolution can be shown. */
async function snapshot() {
  const { games, profile: p, snapshots } = useApp.getState()
  const s: Snapshot = {
    date: Date.now(), games: games.length, strength: p.strength?.value ?? null, accuracy: p.accuracy.value,
    blunderRate: p.blunderRate.value, tactics: p.tactics.reliable ? p.tactics.value : null, adaptive: { ...adaptiveStyle(p).style },
  }
  await db.put('snapshots', s)
  useApp.setState({ snapshots: [...snapshots, s] })
}

export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36))
