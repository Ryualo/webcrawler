import { afterEach, describe, expect, it, vi } from 'vitest';
import { isCancelled, WorldwalkError } from '@/core/errors';
import type { BBox, GeoBuilding } from '@/core/types';
import { NominatimProvider, OfflineGazetteer, PhotonProvider, type Gazetteer } from '@/data/geocoding';
import { RequestManager } from '@/data/http';
import { OverpassProvider, parseIndoor, parseLevelList, parseOverpassBuildings } from '@/data/overpass';
import type { BuildingDataProvider } from '@/data/providers';
import { GeoDataService, type GeoDataProviders } from '@/data/service';
import { MemoryCache } from '@/storage/cache';
import { decodeTerrarium, drawnElevation } from '@/terrain/TerrainEngine';
import { building, rect, sample } from '../helpers';

const BOX: BBox = [4.88, 52.37, 4.885, 52.375];
const ok = (body: unknown) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200 });
const status = (code: number, headers = {}) => new Response('', { status: code, headers });
const manager = (f: (url: string, init?: RequestInit) => Promise<Response>, cache = new MemoryCache()) => new RequestManager(cache, f as typeof fetch);
const kind = (p: Promise<unknown>) => p.then(() => 'none', (e: WorldwalkError) => e.kind);
/** Like real fetch: pends until its signal aborts. */
const hang = (_u: string, init?: RequestInit) => new Promise<Response>((_r, reject) => init!.signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))));

afterEach(() => vi.useRealTimers());

describe('requests', () => {
  const o = { service: 'Test', retries: 0 };
  it('names every kind of failure', async () => {
    expect(await kind(manager(async () => status(429)).json('https://a.test/', o))).toBe('rate-limited');
    expect(await kind(manager(async () => status(503)).json('https://a.test/', o))).toBe('unavailable');
    expect(await kind(manager(async () => status(400)).json('https://a.test/', o))).toBe('bad-response');
    expect(await kind(manager(async () => ok('<html>')).json('https://a.test/', o))).toBe('bad-response');
    expect(await kind(manager(async () => Promise.reject(new TypeError('Failed to fetch'))).json('https://a.test/', o))).toBe('unavailable');
    expect(await kind(manager(hang).json('https://a.test/', { ...o, timeoutMs: 20 }))).toBe('timeout');
  });
  it('waits as long as a busy server asks, then succeeds', async () => {
    vi.useFakeTimers();
    let n = 0;
    const p = manager(async () => (++n === 1 ? status(429, { 'retry-after': '2' }) : ok({ n }))).json('https://a.test/', { service: 'Test', retries: 1 });
    await vi.advanceTimersByTimeAsync(1900);
    expect(n).toBe(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(await p).toEqual({ n: 2 });
  });
  it('sends identical requests once', async () => {
    const f = vi.fn(async () => ok({ a: 1 }));
    const m = manager(f);
    await Promise.all([1, 2, 3].map(() => m.json('https://a.test/x', o)));
    expect(f).toHaveBeenCalledTimes(1);
  });
  it('answers from the cache, even after the server has gone', async () => {
    let up = true;
    const m = manager(async () => (up ? ok({ a: 1 }) : status(500)));
    await m.json('https://a.test/x', { ...o, cacheMs: 1000 });
    up = false;
    expect(await m.json('https://a.test/x', { ...o, cacheMs: 1000 })).toEqual({ a: 1 });
  });
  it('cancels for one caller without cancelling the other', async () => {
    let release!: (r: Response) => void;
    const m = manager(() => new Promise((r) => (release = r)));
    const stop = new AbortController();
    const first = m.json('https://a.test/x', { ...o, signal: stop.signal });
    const second = m.json('https://a.test/x', o);
    await new Promise((r) => setTimeout(r, 5));
    stop.abort();
    await expect(first).rejects.toSatisfy(isCancelled);
    release(ok({ a: 2 }));
    expect(await second).toEqual({ a: 2 });
  });
  it('aborts the network request once nobody is waiting', async () => {
    let signal: AbortSignal | undefined;
    const m = manager((u, i) => ((signal = i!.signal!), hang(u, i)));
    const stop = new AbortController();
    const p = m.json('https://a.test/x', { ...o, signal: stop.signal });
    await new Promise((r) => setTimeout(r, 5));
    stop.abort();
    await expect(p).rejects.toSatisfy(isCancelled);
    expect(signal!.aborted).toBe(true);
  });
  it('keeps a gap between requests to a gated host', async () => {
    const at: number[] = [];
    const m = new RequestManager(new MemoryCache(), (async () => (at.push(Date.now()), ok({}))) as typeof fetch, { 'a.test': 60 });
    await Promise.all([1, 2, 3].map((i) => m.json(`https://a.test/${i}`, o)));
    expect(at[1] - at[0]).toBeGreaterThanOrEqual(55);
    expect(at[2] - at[1]).toBeGreaterThanOrEqual(55);
  });
});

const provider = (id: string, f: BuildingDataProvider['fetchBuildings']): BuildingDataProvider => ({ id, label: id, attribution: '', license: '', maxAreaM2: 1e6, fetchBuildings: f }) as BuildingDataProvider;
const service = (p: Partial<GeoDataProviders>) => new GeoDataService({ buildings: [], context: [], geocoding: [], indoor: [], elevation: { sample: async () => [NaN] } as never, ...p });
const down = (id: string) => provider(id, async () => { throw new WorldwalkError('unavailable', `${id} is down.`); });

describe('provider failures', () => {
  const b = building(rect(10, 10));
  it('falls back to the next source and remembers why', async () => {
    const steps: string[] = [];
    const r = await service({ buildings: [down('overture'), provider('overpass', async () => [b])] }).buildings(BOX, { onProgress: (m) => steps.push(m) });
    expect(r.provider.id).toBe('overpass');
    expect(r.attempts).toEqual([{ provider: 'overture', ok: false, message: 'overture is down.' }, { provider: 'overpass', ok: true }]);
    expect(steps.join()).toMatch(/trying the next/);
  });
  it('asks the preferred source first', async () => {
    const s = service({ buildings: [provider('overture', async () => []), provider('overpass', async () => [b])] });
    s.preferred = 'overpass';
    expect((await s.buildings(BOX)).provider.id).toBe('overpass');
  });
  it('explains itself when every source fails', async () => {
    await expect(service({ buildings: [down('one'), down('two')] }).buildings(BOX)).rejects.toThrow(/one is down\. two is down\./);
  });
  it('does not try other sources after the user cancels', async () => {
    const second = vi.fn(async () => [b]);
    const s = service({ buildings: [provider('a', async () => { throw new WorldwalkError('cancelled', 'x'); }), provider('b', second)] });
    await expect(s.buildings(BOX)).rejects.toSatisfy(isCancelled);
    expect(second).not.toHaveBeenCalled();
  });
  it('leaves surroundings empty rather than blocking a scene', async () => {
    const broken = { id: 'x', fetchContext: async () => { throw new Error('boom'); } } as never;
    expect(await service({ context: [broken] }).context(BOX)).toEqual({ roads: [], water: [], green: [], trees: [] });
  });
  it('reports unknown elevation as unknown, not as zero', async () => expect(await service({}).elevation([0, 0])).toBeNull());
});

const gazetteer: Gazetteer = { countries: [['Germany', 5.9, 47.3, 15, 55, 10.4, 51.1]], cities: [['Berlin', 'Germany', 13.4, 52.52, 3_400_000], ['Bern', 'Switzerland', 7.44, 46.95, 133_000], ['São Paulo', 'Brazil', -46.6, -23.5, 12_000_000]] };
describe('search', () => {
  const offline = new OfflineGazetteer(async () => gazetteer);
  const online = (f: () => Promise<Response>) => service({ geocoding: [new PhotonProvider(manager(f)), new NominatimProvider(manager(f)), offline] });
  it('falls back to bundled names when the services are unreachable, and says so', async () => {
    const r = await online(async () => status(503)).search('berl');
    expect(r.offline).toBe(true);
    expect(r.results[0]).toMatchObject({ name: 'Berlin', source: 'Bundled gazetteer' });
    expect(r.error).toMatch(/Photon/);
  });
  it('ignores accents', async () => expect((await offline.search('sao paulo'))[0].name).toBe('São Paulo'));
  it('takes coordinates without asking anyone', async () => {
    const f = vi.fn(async () => ok({}));
    expect((await online(f).search('52.5, 13.4')).results[0].position).toEqual([13.4, 52.5]);
    expect(f).not.toHaveBeenCalled();
  });
  it('never sends keystrokes to Nominatim, whose rules forbid it', async () => {
    const urls: string[] = [];
    const f = manager(async (u) => (urls.push(u), ok(u.includes('photon') ? { features: [] } : [])));
    await service({ geocoding: [new PhotonProvider(f), new NominatimProvider(f), offline] }).search('ber', { typing: true });
    expect(urls.some((u) => u.includes('nominatim'))).toBe(false);
  });
  it('reads Photon and Nominatim answers', async () => {
    const photon = new PhotonProvider(manager(async () => ok({ features: [{ geometry: { coordinates: [4.9, 52.37] }, properties: { name: 'Dam', city: 'Amsterdam', country: 'Netherlands', extent: [4.8, 52.4, 5, 52.3] } }] })));
    expect((await photon.search('dam', {}))[0]).toMatchObject({ name: 'Dam', detail: 'Amsterdam, Netherlands', bbox: [4.8, 52.3, 5, 52.4] });
    const nominatim = new NominatimProvider(manager(async () => ok([{ place_id: 1, display_name: 'Dam, Amsterdam', lat: '52.37', lon: '4.9', boundingbox: ['52.3', '52.4', '4.8', '5'] }])));
    expect((await nominatim.search('dam', {}))[0]).toMatchObject({ name: 'Dam', position: [4.9, 52.37], bbox: [4.8, 52.3, 5, 52.4] });
  });
});

describe('OpenStreetMap data', () => {
  const square = (x: number, y: number, d: number) => [[x, y], [x + d, y], [x + d, y + d], [x, y + d], [x, y]].map(([lon, lat]) => ({ lon, lat }));
  const response = { elements: [
    { type: 'way', id: 1, timestamp: '2024-01-01T00:00:00Z', tags: { building: 'apartments', 'building:levels': '4', height: '14.5 m', 'roof:shape': 'gabled' }, geometry: square(4, 52, 0.001) },
    { type: 'way', id: 2, tags: { building: 'yes', 'building:levels': 'many' }, geometry: square(4.01, 52, 0.001) },
    { type: 'way', id: 3, tags: { 'building:part': 'yes', height: '20' }, geometry: square(4.0002, 52.0002, 0.0002) },
    { type: 'node', id: 4, lon: 4.0005, lat: 52, tags: { entrance: 'main' } },
    { type: 'way', id: 1, tags: { building: 'yes' }, geometry: square(4, 52, 0.001) },
  ] } as never;
  const list = parseOverpassBuildings(response, 'now');
  it('reads recorded facts and leaves unknown ones out', () => {
    expect(list).toHaveLength(2); // duplicates dropped
    expect(list[0].attributes).toMatchObject({ height: { value: 14.5, basis: 'documented' }, levels: { value: 4 }, roofShape: { value: 'gabled' } });
    expect(list[1].attributes.height).toBeUndefined();
    expect(list[1].attributes.levels).toBeUndefined();
  });
  it('attaches parts and entrances to their building with provenance', () => {
    expect(list[0].parts).toHaveLength(1);
    expect(list[0].entrances).toHaveLength(1);
    expect(list[0].provenance).toMatchObject({ dataset: 'OpenStreetMap', recordId: 'way/1', license: 'ODbL-1.0' });
  });
  it('moves on to the next server and refuses oversized areas', async () => {
    const asked: string[] = [];
    const p = new OverpassProvider(manager(async (u) => (asked.push(u), u.includes('one') ? status(504) : ok(response))), ['https://one.test/', 'https://two.test/']);
    expect(await p.fetchBuildings(BOX, {})).toHaveLength(2);
    expect(asked).toEqual(['https://one.test/', 'https://two.test/']);
    expect(await kind(p.fetchBuildings([4, 52, 5, 53], {}))).toBe('too-large');
  });
  it('treats a timed-out query as a failure, not as an empty city', async () => {
    const p = new OverpassProvider(manager(async () => ok({ elements: [], remark: 'runtime error: Query timed out' })), ['https://one.test/']);
    expect(await kind(p.fetchBuildings(BOX, {}))).toBe('unavailable');
  });
  it('reads indoor rooms and level lists', () => {
    expect([parseLevelList('0-2'), parseLevelList('0;1'), parseLevelList('-1'), parseLevelList(undefined)]).toEqual([[0, 1, 2], [0, 1], [-1], [0]]);
    const map = parseIndoor({ elements: [{ type: 'way', id: 9, tags: { indoor: 'room', level: '1', name: 'Aula' }, geometry: square(4.0003, 52.0003, 0.0003) }] } as never, list[0] as GeoBuilding)!;
    expect(map.areas[0]).toMatchObject({ level: 1, name: 'Aula', kind: 'room' });
    expect(parseIndoor({ elements: [] } as never, list[0] as GeoBuilding)).toBeNull();
  });
});

describe('elevation', () => {
  it('decodes Terrarium pixels', () => {
    expect(decodeTerrarium(128, 0, 0)).toBe(0);
    expect(decodeTerrarium(162, 144, 128)).toBeCloseTo(8848.5);
  });
  it('flattens only the drawn sea floor', () => {
    expect(drawnElevation(-4000)).toBe(-12);
    expect(drawnElevation(-4)).toBe(-4); // the Netherlands stay where they are
  });
});

it('ships samples with licence, source and date on every record', () => {
  const s = sample('new-york-flatiron');
  expect(s.license).toBe('ODbL-1.0');
  for (const b of s.buildings) expect(b.provenance.attribution && b.provenance.retrievedAt && b.provenance.license).toBeTruthy();
});
