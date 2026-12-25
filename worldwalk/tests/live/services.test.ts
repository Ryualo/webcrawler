import { describe, expect, it } from 'vitest';
import { bboxAround } from '@/core/geo';
import type { BBox, LonLat } from '@/core/types';
import type { WorkerPool } from '@/core/workerPool';
import { NominatimProvider, PhotonProvider } from '@/data/geocoding';
import { RequestManager } from '@/data/http';
import { OverpassProvider } from '@/data/overpass';
import { OvertureProvider } from '@/data/overture';
import { decodeBaseTile, decodeBuildingTile, decodeRoadTile } from '@/data/tiles';
import { MemoryCache } from '@/storage/cache';

/** Talks to the real public services. Skipped unless WORLDWALK_LIVE is set, so a busy server cannot fail a build. */
const PARIS: LonLat = [2.3653, 48.8553];
const box: BBox = bboxAround(PARIS, 90);
const cache = new MemoryCache();
const http = new RequestManager(cache);
const jobs: Record<string, (...a: never[]) => unknown> = { decodeBuildingTile, decodeRoadTile, decodeBaseTile };
const pool = { run: async (name: string, args: never[]) => jobs[name](...args) } as unknown as WorkerPool;

describe.skipIf(!process.env.WORLDWALK_LIVE)('live services', () => {
  it('Overture: buildings and surroundings', async () => {
    const p = new OvertureProvider(http, cache, pool);
    const list = await p.fetchBuildings(box, {});
    expect(list.length).toBeGreaterThan(5);
    expect(list[0].provenance.license).toBeTruthy();
    expect((await p.fetchContext(box, {})).roads.length).toBeGreaterThan(0);
  }, 60_000);
  it('terrain tiles', async () => {
    const r = await fetch('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/0/0/0.png');
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toMatch(/png/);
  }, 30_000);
  it('Overpass: buildings', async () => expect((await new OverpassProvider(http).fetchBuildings(box, {})).length).toBeGreaterThan(5), 90_000);
  it('Photon: search', async () => expect((await new PhotonProvider(http).search('Place des Vosges Paris', {}))[0].name).toMatch(/Vosges/), 30_000);
  it('Nominatim: search', async () => expect((await new NominatimProvider(http).search('Place des Vosges, Paris', {})).length).toBeGreaterThan(0), 30_000);
});
