import type { Temper } from '../director/director';
import type { WorldState } from '../director/memory';

export const SAVE_VERSION = 1;

export interface SaveMeta {
  id: string;
  seed: number;
  seedText: string;
  created: number;
  updated: number;
  /** Seconds played. */
  play: number;
  place: string;
  found: number;
  places: number;
  thumb?: string;
}
export interface SaveData extends SaveMeta {
  version: number;
  temper: Temper;
  timeFlows: boolean;
  time: number;
  player: { x: number; y: number; z: number; yaw: number; pitch: number };
  /** Interior id when the player was inside one. */
  interior: string | null;
  state: WorldState;
}

const NAME = 'infinite';
const STORE = 'worlds';

/** Worlds in IndexedDB. If the browser refuses storage, worlds last as long as the tab and we say so. */
export class SaveStore {
  private db: IDBDatabase | null = null;
  private mem = new Map<string, SaveData>();
  persistent = false;

  async open(): Promise<boolean> {
    try {
      this.db = await new Promise<IDBDatabase>((res, rej) => {
        const r = indexedDB.open(NAME, 1);
        r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE, { keyPath: 'id' }); };
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
        r.onblocked = () => rej(new Error('blocked'));
      });
      this.db.onversionchange = () => { this.db?.close(); this.db = null; this.persistent = false; };
      this.persistent = true;
    } catch {
      this.db = null;
      this.persistent = false;
    }
    return this.persistent;
  }

  private tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    return new Promise((res, rej) => {
      const t = this.db!.transaction(STORE, mode);
      const r = f(t.objectStore(STORE));
      t.oncomplete = () => res(r.result);
      t.onerror = t.onabort = () => rej(t.error ?? r.error);
    });
  }

  async put(s: SaveData): Promise<void> {
    if (!this.db) { this.mem.set(s.id, structuredClone(s)); return; }
    try { await this.tx('readwrite', (o) => o.put(s)); } catch (e) {
      // Out of space or storage revoked: keep playing from memory.
      console.warn('save failed', e);
      this.mem.set(s.id, structuredClone(s));
      throw e;
    }
  }
  async get(id: string): Promise<SaveData | null> {
    const s = this.db ? ((await this.tx('readonly', (o) => o.get(id))) as SaveData | undefined) : this.mem.get(id);
    return s && s.version === SAVE_VERSION ? structuredClone(s) : null;
  }
  /** Newest first. */
  async list(): Promise<SaveMeta[]> {
    const all = this.db ? ((await this.tx('readonly', (o) => o.getAll())) as SaveData[]) : [...this.mem.values()];
    return all.filter((s) => s.version === SAVE_VERSION).sort((a, b) => b.updated - a.updated)
      .map(({ id, seed, seedText, created, updated, play, place, found, places, thumb }) => ({ id, seed, seedText, created, updated, play, place, found, places, thumb }));
  }
  async remove(id: string): Promise<void> {
    this.mem.delete(id);
    if (this.db) await this.tx('readwrite', (o) => o.delete(id));
  }
}

export const newId = () => Date.now().toString(36) + Math.floor(Math.random() * 1e9).toString(36);

/** Any text is a seed. Whole numbers are used as they are. */
export function parseSeed(text: string, hash: (s: string) => number): number {
  const t = text.trim();
  if (/^-?\d{1,10}$/.test(t)) return Number(t) | 0;
  return hash(t);
}
const A = ['VERM', 'SILT', 'ARCH', 'LUX', 'NORD', 'PALE', 'MIRA', 'ONDE', 'VEIL', 'HALL', 'ASH', 'TERR'];
export const randomSeedText = () => `${A[Math.floor(Math.random() * A.length)]}-${Math.floor(1000 + Math.random() * 9000)}`;
