// Everything the player keeps, in this browser's IndexedDB. Works offline and needs no account.
//
// Protection against corruption: a save is written in one transaction together with the copy it replaces, so an
// interrupted write leaves the old save intact and a damaged one can be answered with the previous version.
import type { WorldInfo } from "../engine/index.ts";

export interface SavedWorld { id: string; name: string; updated: number; info: WorldInfo; size: number }
export interface SavedGene { id: string; name: string; added: number; predator: boolean; text: string; traits: number[]; note: string }
interface Blob_ { id: string; bytes: Uint8Array; previous?: Uint8Array }

const STORES = ["worlds", "blobs", "genes"] as const;
type StoreName = (typeof STORES)[number];

export class Store {
  /** False when the browser denies storage: data then lasts only until the page closes, and the interface says so. */
  durable = true;
  private db: IDBDatabase | null = null;
  private memory = new Map<StoreName, Map<string, any>>(STORES.map((s) => [s, new Map()]));

  async open(): Promise<this> {
    try {
      this.db = await new Promise<IDBDatabase>((ok, fail) => {
        const r = indexedDB.open("emulution", 1);
        r.onupgradeneeded = () => { for (const s of STORES) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: "id" }); };
        r.onsuccess = () => ok(r.result);
        r.onerror = () => fail(r.error);
        r.onblocked = () => fail(new Error("blocked"));
        setTimeout(() => fail(new Error("storage did not answer")), 4000);
      });
      this.db.onversionchange = () => this.db?.close();
    } catch { this.db = null; this.durable = false; }
    return this;
  }

  private run<R>(stores: StoreName[], mode: IDBTransactionMode, work: (get: (s: StoreName) => IDBObjectStore) => IDBRequest<R> | void): Promise<R> {
    return new Promise((ok, fail) => {
      const tx = this.db!.transaction(stores, mode, { durability: "strict" });
      const req = work((s) => tx.objectStore(s));
      tx.oncomplete = () => ok(req ? req.result : (undefined as R));
      tx.onerror = tx.onabort = () => fail(tx.error ?? new Error("Storage write was interrupted."));
    });
  }
  private async all<V>(s: StoreName): Promise<V[]> { return this.db ? this.run<V[]>([s], "readonly", (g) => g(s).getAll() as IDBRequest<V[]>) : [...this.memory.get(s)!.values()]; }

  async worlds(): Promise<SavedWorld[]> { return (await this.all<SavedWorld>("worlds")).sort((a, b) => b.updated - a.updated); }
  async saveWorld(meta: SavedWorld, bytes: Uint8Array): Promise<void> {
    if (!this.db) { this.memory.get("worlds")!.set(meta.id, meta); this.memory.get("blobs")!.set(meta.id, { id: meta.id, bytes, previous: this.memory.get("blobs")!.get(meta.id)?.bytes }); return; }
    await this.run(["worlds", "blobs"], "readwrite", (g) => {
      const blobs = g("blobs"), old = blobs.get(meta.id) as IDBRequest<Blob_ | undefined>;
      old.onsuccess = () => { blobs.put({ id: meta.id, bytes, previous: old.result?.bytes } satisfies Blob_); g("worlds").put(meta); };
    });
  }
  async worldBytes(id: string): Promise<{ bytes: Uint8Array; previous?: Uint8Array } | null> {
    return (this.db ? await this.run<Blob_ | undefined>(["blobs"], "readonly", (g) => g("blobs").get(id)) : this.memory.get("blobs")!.get(id)) ?? null;
  }
  async deleteWorld(id: string): Promise<void> {
    if (!this.db) { this.memory.get("worlds")!.delete(id); this.memory.get("blobs")!.delete(id); return; }
    await this.run(["worlds", "blobs"], "readwrite", (g) => { g("worlds").delete(id); g("blobs").delete(id); });
  }
  async renameWorld(id: string, name: string): Promise<void> { const w = (await this.worlds()).find((x) => x.id === id); if (w) await this.put("worlds", { ...w, name }); }

  async genes(): Promise<SavedGene[]> { return (await this.all<SavedGene>("genes")).sort((a, b) => b.added - a.added); }
  saveGene(g: SavedGene) { return this.put("genes", g); }
  async deleteGene(id: string): Promise<void> { if (this.db) await this.run(["genes"], "readwrite", (g) => { g("genes").delete(id); }); else this.memory.get("genes")!.delete(id); }
  private async put<V extends { id: string }>(s: StoreName, v: V): Promise<void> { if (this.db) await this.run([s], "readwrite", (g) => { g(s).put(v); }); else this.memory.get(s)!.set(v.id, v); }

  /** Asks the browser not to evict our data under storage pressure. */
  async protect() { try { await navigator.storage?.persist?.(); } catch { /* not supported */ } }
  async usage(): Promise<number | null> { try { return (await navigator.storage.estimate()).usage ?? null; } catch { return null; } }
}
export const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(36).padStart(2, "0")).join("").slice(0, 14);
