// Downloads the bundled sample areas from Overture Maps (ODbL) with the app's own provider code.
// Behind a proxy, run with NODE_USE_ENV_PROXY=1.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'vite';

const AREAS = [
  { id: 'amsterdam-jordaan', name: 'Amsterdam, Jordaan', detail: 'Canal houses and courtyards', centre: [4.8826, 52.3752], radius: 130 },
  { id: 'new-york-flatiron', name: 'New York, Flatiron', detail: 'Towers around Madison Square', centre: [-73.9891, 40.7413], radius: 170 },
  { id: 'paris-vosges', name: 'Paris, Place des Vosges', detail: 'A planned square from 1612', centre: [2.3655, 48.8556], radius: 150 },
  { id: 'freiburg-vauban', name: 'Freiburg, Vauban', detail: 'Terraced homes and a school', centre: [7.8265, 47.9767], radius: 170 },
];

const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'error' });
const load = (p) => server.ssrLoadModule(p);
const { OvertureProvider } = await load('/src/data/overture.ts');
const { RequestManager } = await load('/src/data/http.ts');
const { MemoryCache } = await load('/src/storage/cache.ts');
const { WorkerPool } = await load('/src/core/workerPool.ts');
const { bboxAround, footprintArea, distanceM, bboxCentre, bboxOf } = await load('/src/core/geo.ts');

const cache = new MemoryCache(200);
const provider = new OvertureProvider(new RequestManager(cache), cache, new WorkerPool(1));
const trim = (v) => JSON.parse(JSON.stringify(v), (k, x) => (typeof x === 'number' && !Number.isInteger(x) ? Number(x.toFixed(7)) : x));
const dir = new URL('../public/samples/', import.meta.url);
mkdirSync(dir, { recursive: true });
const index = [];
for (const a of AREAS) {
  const bbox = bboxAround(a.centre, a.radius);
  const all = await provider.fetchBuildings(bbox, {});
  const buildings = all.filter((b) => footprintArea(b.footprint) > 6 && distanceM(bboxCentre(bboxOf(b.footprint.outer)), a.centre) < a.radius * 1.25);
  const context = await provider.fetchContext(bbox, {});
  // Large lakes and parks reach far beyond the sample; keep what overlaps, drop tree duplicates.
  const file = trim({ ...a, bbox, retrievedAt: new Date().toISOString(), license: 'ODbL-1.0', attribution: provider.attribution, buildings, context });
  writeFileSync(new URL(`${a.id}.json`, dir), JSON.stringify(file));
  index.push({ id: a.id, name: a.name, detail: a.detail, centre: a.centre, bbox: file.bbox, buildings: buildings.length });
  console.log(a.id, buildings.length, 'buildings', context.roads.length, 'roads', context.trees.length, 'trees', JSON.stringify(file).length >> 10, 'KB');
}
writeFileSync(new URL('index.json', dir), JSON.stringify(index, null, 2));
await server.close();
process.exit(0);
