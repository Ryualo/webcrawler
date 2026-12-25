import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Contribution } from '@/io/contributions';
import { IndexedDBCache } from '@/storage/cache';
import { closeWorldwalkDB } from '@/storage/db';
import { LocalStorageManager, parseProject, PROJECT_VERSION, type Project } from '@/storage/projects';
import { building, interiors, rect, sample, spec } from '../helpers';

const s = sample('freiburg-vauban');
function project(id = 'p1', updatedAt = '2026-01-01T00:00:00.000Z'): Project {
  const b = building(rect(14, 9), {}, { id: 'b1' });
  const sp = spec(b);
  return {
    version: PROJECT_VERSION, id, name: `Project ${id}`, createdAt: updatedAt, updatedAt, area: { centre: s.centre, bbox: s.bbox, radius: s.radius, label: s.name },
    source: { provider: 'Test', attribution: 'a', license: 'l', retrievedAt: updatedAt }, buildings: [b], context: { roads: [], water: [], green: [], trees: [] },
    overrides: { b1: { height: 12 } }, interiors: { b1: interiors.withFloor(sp, interiors.create(sp), 0) }, activeBuildingId: 'b1',
  };
}
beforeEach(async () => {
  await closeWorldwalkDB();
  globalThis.indexedDB = new IDBFactory();
});

describe('saved projects', () => {
  const store = new LocalStorageManager();
  it('come back exactly as they were, after the database is reopened', async () => {
    const p = project();
    await store.saveProject(p);
    await closeWorldwalkDB();
    expect(await store.loadProject('p1')).toEqual(p);
  });
  it('list newest first and can be deleted', async () => {
    await store.saveProject(project('old', '2026-01-01T00:00:00.000Z'));
    await store.saveProject(project('new', '2026-02-01T00:00:00.000Z'));
    expect((await store.listProjects()).map((p) => p.id)).toEqual(['new', 'old']);
    expect((await store.listProjects())[0]).toMatchObject({ buildings: 1, interiors: 1 });
    await store.deleteProject('new');
    await expect(store.loadProject('new')).rejects.toThrow(/no longer stored/);
  });
  it('overwrite on a second save instead of piling up', async () => {
    await store.saveProject(project());
    await store.saveProject({ ...project(), name: 'Renamed' });
    expect((await store.listProjects()).map((p) => p.name)).toEqual(['Renamed']);
  });
  it('say what to do when the browser blocks storage', async () => {
    globalThis.indexedDB = { open: () => { throw new DOMException('denied', 'SecurityError'); } } as never;
    await expect(store.saveProject(project())).rejects.toThrow(/Export the project as a file/);
  });
  it('keep uploads with their file and delete both', async () => {
    const c = { id: 'c1', createdAt: '1' } as Contribution;
    await store.saveContribution(c, new Blob(['data']));
    expect(await (await store.contributionFile('c1')).text()).toBe('data');
    await store.deleteContribution('c1');
    expect(await store.listContributions()).toEqual([]);
    await expect(store.contributionFile('c1')).rejects.toThrow(/missing/);
  });
});

describe('project files from outside', () => {
  const copy = () => JSON.parse(JSON.stringify(project()));
  it('are accepted when sound', () => expect(parseProject(copy())).toMatchObject({ id: 'p1', overrides: { b1: { height: 12 } } }));
  it.each([
    ['not an object', () => 'hello'], ['no version', () => ({ ...copy(), version: undefined })], ['a newer version', () => ({ ...copy(), version: 99 })], ['no buildings', () => ({ ...copy(), buildings: [] })],
    ['a broken outline', () => { const p = copy(); p.buildings[0].footprint.outer[0] = [999, 0]; return p; }],
    ['a broken interior', () => { const p = copy(); p.interiors.b1.floors[0].cells[0].rect.u0 = 'x'; return p; }],
  ])('are refused with %s', (_n, make) => expect(() => parseProject(make())).toThrow(/not a usable/));
  it('cannot declare their own interiors verified', () => {
    const p = copy();
    p.interiors.b1.classification = 'verified';
    expect(parseProject(p).interiors.b1.classification).toBe('contributed');
  });
  it('cannot smuggle in a remote thumbnail', () => expect(parseProject({ ...copy(), thumbnail: 'https://tracker.test/x.png' }).thumbnail).toBeUndefined());
});

describe('map cache', () => {
  it('keeps, expires, trims and clears', async () => {
    const c = new IndexedDBCache(1000);
    await c.set('a', new Uint8Array(600), 1e6);
    await c.set('gone', 1, -1);
    await closeWorldwalkDB();
    const later = new IndexedDBCache(1000);
    expect((await later.get<Uint8Array>('a'))!.length).toBe(600);
    expect(await later.get('gone')).toBeUndefined();
    await later.set('b', new Uint8Array(700), 1e6);
    expect(await later.size()).toBeLessThanOrEqual(1000);
    await later.clear();
    expect(await later.size()).toBe(0);
  });
  it('carries on from memory when storage is blocked', async () => {
    globalThis.indexedDB = { open: () => { throw new Error('denied'); } } as never;
    const c = new IndexedDBCache();
    await c.set('a', 5, 1e6);
    expect(await c.get('a')).toBe(5);
  });
});
