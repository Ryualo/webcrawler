/** IndexedDB storage with versioned migrations, export, import and reset. */
import { openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction, type StoreNames } from 'idb'
import type { Attempt, Exercise, GameRecord } from '../player/records'

export interface Snapshot { date: number; games: number; strength: number | null; accuracy: number; blunderRate: number; tactics: number | null; adaptive: Record<string, number> }
export interface WeightSet { id: string; name: string; date: number; text: string; note: string; elo: number | null; margin: number | null; games: number }
export interface RepertoireLine { id: string; side: 'w' | 'b'; name: string; moves: string[]; date: number }

export interface AngelDB extends DBSchema {
  games: { key: string; value: GameRecord; indexes: { date: number } }
  exercises: { key: string; value: Exercise; indexes: { due: number } }
  attempts: { key: number; value: Attempt }
  /** Settings, the game in progress and other single values. */
  kv: { key: string; value: unknown }
  snapshots: { key: number; value: Snapshot }
  weights: { key: string; value: WeightSet }
  repertoire: { key: string; value: RepertoireLine }
}
export type Store = StoreNames<AngelDB>
export const STORES: Store[] = ['games', 'exercises', 'attempts', 'kv', 'snapshots', 'weights', 'repertoire']

type Upgrade = (db: IDBPDatabase<AngelDB>, tx: IDBPTransaction<AngelDB, Store[], 'versionchange'>) => void | Promise<void>
/** `MIGRATIONS[n]` takes a database from version n to n + 1. Never edit a released step; append. */
export const MIGRATIONS: Upgrade[] = [
  (db) => {
    db.createObjectStore('games', { keyPath: 'id' }).createIndex('date', 'date')
    db.createObjectStore('exercises', { keyPath: 'id' }).createIndex('due', 'due')
    db.createObjectStore('attempts', { keyPath: 'id', autoIncrement: true })
    db.createObjectStore('kv')
    db.createObjectStore('snapshots', { keyPath: 'date' })
  },
  async (db, tx) => {
    db.createObjectStore('weights', { keyPath: 'id' })
    db.createObjectStore('repertoire', { keyPath: 'id' })
    // Version 1 games did not record whether take-backs or hints were used.
    for await (const c of tx.objectStore('games')) {
      const g = c.value as Partial<GameRecord> & GameRecord
      if (g.assisted === undefined || g.decisions === undefined) await c.update({ ...g, assisted: g.assisted ?? g.mode === 'coach', decisions: g.decisions ?? [] })
    }
  },
]
export const DB_VERSION = MIGRATIONS.length
export const DB_NAME = 'angel-engine'

export function openAngelDB(name = DB_NAME, version = DB_VERSION): Promise<IDBPDatabase<AngelDB>> {
  return openDB<AngelDB>(name, version, {
    async upgrade(db, from, _to, tx) {
      for (let v = from; v < version; v++) await MIGRATIONS[v](db, tx as never)
    },
    // Let another tab upgrade instead of blocking it.
    blocking(_c, _b, e) {
      ;(e.target as IDBDatabase).close()
    },
  })
}

export interface Backup { format: 'angel-profile'; version: number; exported: string; data: Partial<Record<Store, unknown[]>>; kv: Record<string, unknown> }

export async function exportAll(db: IDBPDatabase<AngelDB>): Promise<Backup> {
  const data: Backup['data'] = {}
  for (const s of STORES) if (s !== 'kv') data[s] = await db.getAll(s)
  const kv: Backup['kv'] = {}
  for (const k of await db.getAllKeys('kv')) kv[k] = await db.get('kv', k)
  return { format: 'angel-profile', version: DB_VERSION, exported: new Date().toISOString(), data, kv }
}

/** Validates a backup completely before anything is replaced. */
export function parseBackup(text: string): Backup {
  let b: Backup
  try {
    b = JSON.parse(text)
  } catch {
    throw new Error('This file is not valid JSON.')
  }
  if (b?.format !== 'angel-profile' || typeof b.data !== 'object' || !b.data) throw new Error('This file is not an Angel profile.')
  if (typeof b.version !== 'number' || b.version > DB_VERSION) throw new Error('This profile was saved by a newer version of Angel Engine.')
  for (const [s, rows] of Object.entries(b.data)) {
    if (!STORES.includes(s as Store) || !Array.isArray(rows)) throw new Error(`The profile has an unexpected section "${s}".`)
  }
  for (const g of (b.data.games ?? []) as GameRecord[]) {
    if (typeof g?.id !== 'string' || !Array.isArray(g.moves) || typeof g.date !== 'number' || !['w', 'b'].includes(g.userSide)) throw new Error('A game in this profile is damaged.')
  }
  for (const e of (b.data.exercises ?? []) as Exercise[]) {
    if (typeof e?.id !== 'string' || typeof e.fen !== 'string' || !Array.isArray(e.accept)) throw new Error('An exercise in this profile is damaged.')
  }
  return b
}

/** Replaces the stored profile in one transaction: either everything is imported or nothing. */
export async function importAll(db: IDBPDatabase<AngelDB>, b: Backup): Promise<void> {
  const tx = db.transaction(STORES, 'readwrite')
  for (const s of STORES) {
    await tx.objectStore(s).clear()
    if (s === 'kv') for (const [k, v] of Object.entries(b.kv ?? {})) await tx.objectStore('kv').put(v, k)
    else for (const row of b.data[s] ?? []) await tx.objectStore(s).put(row as never)
  }
  await tx.done
}

export async function resetAll(db: IDBPDatabase<AngelDB>): Promise<void> {
  const tx = db.transaction(STORES, 'readwrite')
  await Promise.all(STORES.map((s) => tx.objectStore(s).clear()))
  await tx.done
}
