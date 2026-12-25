import { openWorldwalkDB } from './db';

export interface CacheStore {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown, ttlMs: number): Promise<void>;
  clear(): Promise<void>;
  size(): Promise<number>;
}

export class MemoryCache implements CacheStore {
  private readonly rows = new Map<string, { value: unknown; expires: number }>();
  constructor(private readonly maxEntries = 60) {}
  async get<T>(key: string): Promise<T | undefined> {
    const row = this.rows.get(key);
    if (!row) return undefined;
    this.rows.delete(key);
    if (row.expires < Date.now()) return undefined;
    this.rows.set(key, row); // most recently used last
    return row.value as T;
  }
  async set(key: string, value: unknown, ttlMs: number): Promise<void> {
    this.rows.delete(key);
    this.rows.set(key, { value, expires: Date.now() + ttlMs });
    while (this.rows.size > this.maxEntries) this.rows.delete(this.rows.keys().next().value!);
  }
  async clear(): Promise<void> {
    this.rows.clear();
  }
  async size(): Promise<number> {
    return 0;
  }
}

function roughBytes(value: unknown): number {
  if (value instanceof ArrayBuffer) return value.byteLength;
  if (ArrayBuffer.isView(value)) return value.byteLength;
  try {
    return JSON.stringify(value)?.length ?? 0;
  } catch {
    return 100_000;
  }
}

/** IndexedDB cache with a byte budget. Falls back to memory when storage is blocked or full. */
export class IndexedDBCache implements CacheStore {
  private readonly memory = new MemoryCache();
  private broken = false;
  constructor(private readonly maxBytes = 150_000_000) {}

  async get<T>(key: string): Promise<T | undefined> {
    const inMemory = await this.memory.get<T>(key);
    if (inMemory !== undefined || this.broken) return inMemory;
    try {
      const db = await openWorldwalkDB();
      const row = await db.get('cache', key);
      if (!row) return undefined;
      if (row.expires < Date.now()) {
        await db.delete('cache', key);
        return undefined;
      }
      await db.put('cache', { ...row, used: Date.now() });
      return row.value as T;
    } catch {
      this.broken = true;
      return undefined;
    }
  }

  async set(key: string, value: unknown, ttlMs: number): Promise<void> {
    await this.memory.set(key, value, ttlMs);
    if (this.broken) return;
    try {
      const db = await openWorldwalkDB();
      await db.put('cache', { key, value, expires: Date.now() + ttlMs, used: Date.now(), bytes: roughBytes(value) });
      await this.trim();
    } catch {
      this.broken = true; // private mode or quota: keep going from memory
    }
  }

  async clear(): Promise<void> {
    await this.memory.clear();
    try {
      await (await openWorldwalkDB()).clear('cache');
      this.broken = false;
    } catch {
      this.broken = true;
    }
  }

  async size(): Promise<number> {
    try {
      const rows = await (await openWorldwalkDB()).getAll('cache');
      return rows.reduce((s, r) => s + r.bytes, 0);
    } catch {
      return 0;
    }
  }

  private async trim(): Promise<void> {
    const db = await openWorldwalkDB();
    let total = await this.size();
    if (total <= this.maxBytes) return;
    const tx = db.transaction('cache', 'readwrite');
    for (let cursor = await tx.store.index('used').openCursor(); cursor && total > this.maxBytes * 0.8; cursor = await cursor.continue()) {
      total -= cursor.value.bytes;
      await cursor.delete();
    }
    await tx.done;
  }
}
