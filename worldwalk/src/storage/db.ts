import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Contribution } from '@/io/contributions';
import type { Project } from './projects';

export interface CacheRow {
  key: string;
  value: unknown;
  expires: number;
  used: number;
  bytes: number;
}

export interface WorldwalkDB extends DBSchema {
  cache: { key: string; value: CacheRow; indexes: { used: number } };
  projects: { key: string; value: Project };
  contributions: { key: string; value: Contribution };
  /** Raw uploads, kept apart so listing contributions stays cheap. */
  files: { key: string; value: Blob };
}

let opening: Promise<IDBPDatabase<WorldwalkDB>> | null = null;

export function openWorldwalkDB(): Promise<IDBPDatabase<WorldwalkDB>> {
  opening ??= openDB<WorldwalkDB>('worldwalk', 1, {
    upgrade(db) {
      db.createObjectStore('cache', { keyPath: 'key' }).createIndex('used', 'used');
      db.createObjectStore('projects', { keyPath: 'id' });
      db.createObjectStore('contributions', { keyPath: 'id' });
      db.createObjectStore('files');
    },
    blocking(_current, _blocked, event) {
      // A newer tab wants to upgrade: let go rather than block it.
      (event.target as IDBDatabase).close();
      opening = null;
    },
    terminated() {
      opening = null;
    },
  }).catch((error) => {
    opening = null;
    throw error;
  });
  return opening;
}

export async function closeWorldwalkDB(): Promise<void> {
  const db = await opening?.catch(() => null);
  db?.close();
  opening = null;
}
