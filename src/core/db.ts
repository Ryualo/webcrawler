/**
 * Record storage. IndexedDB in the extension origin (shared by the service
 * worker and extension pages, invisible to websites), with an in-memory twin
 * for tests.
 */

export type StoreName = 'memory' | 'vectors' | 'research' | 'pages' | 'sessions' | 'notes' | 'chats' | 'meta';
export const STORES: StoreName[] = ['memory', 'vectors', 'research', 'pages', 'sessions', 'notes', 'chats', 'meta'];

export interface Row {
  id: string;
  [k: string]: any;
}

export interface Db {
  get<T extends Row>(store: StoreName, id: string): Promise<T | undefined>;
  all<T extends Row>(store: StoreName): Promise<T[]>;
  put(store: StoreName, ...rows: Row[]): Promise<void>;
  delete(store: StoreName, ...ids: string[]): Promise<void>;
  clear(store: StoreName): Promise<void>;
}

export class MemoryDb implements Db {
  private data = new Map<StoreName, Map<string, string>>();
  private s(n: StoreName) {
    let m = this.data.get(n);
    if (!m) this.data.set(n, (m = new Map()));
    return m;
  }
  async get<T extends Row>(n: StoreName, id: string) {
    const v = this.s(n).get(id);
    return v ? (JSON.parse(v) as T) : undefined;
  }
  async all<T extends Row>(n: StoreName) {
    return [...this.s(n).values()].map((v) => JSON.parse(v) as T);
  }
  async put(n: StoreName, ...rows: Row[]) {
    for (const r of rows) this.s(n).set(r.id, JSON.stringify(r));
  }
  async delete(n: StoreName, ...ids: string[]) {
    for (const id of ids) this.s(n).delete(id);
  }
  async clear(n: StoreName) {
    this.s(n).clear();
  }
}

export class IndexedDb implements Db {
  private opening: Promise<IDBDatabase> | null = null;
  constructor(private name = 'spidar') {}

  private open(): Promise<IDBDatabase> {
    if (this.opening) return this.opening;
    this.opening = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(this.name, 1);
      req.onupgradeneeded = () => {
        for (const s of STORES) {
          if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => {
        req.result.onversionchange = () => {
          req.result.close();
          this.opening = null;
        };
        req.result.onclose = () => (this.opening = null);
        resolve(req.result);
      };
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('The database is blocked by another SPIDAR tab.'));
    });
    this.opening.catch(() => (this.opening = null));
    return this.opening;
  }

  private async run<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest | void): Promise<T> {
    const db = await this.open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      tx.oncomplete = () => resolve((req ? req.result : undefined) as T);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Storage transaction aborted (disk full?)'));
    });
  }

  get<T extends Row>(n: StoreName, id: string) {
    return this.run<T | undefined>(n, 'readonly', (s) => s.get(id));
  }
  all<T extends Row>(n: StoreName) {
    return this.run<T[]>(n, 'readonly', (s) => s.getAll());
  }
  put(n: StoreName, ...rows: Row[]) {
    return this.run<void>(n, 'readwrite', (s) => void rows.forEach((r) => s.put(r)));
  }
  delete(n: StoreName, ...ids: string[]) {
    return this.run<void>(n, 'readwrite', (s) => void ids.forEach((id) => s.delete(id)));
  }
  clear(n: StoreName) {
    return this.run<void>(n, 'readwrite', (s) => void s.clear());
  }
}
