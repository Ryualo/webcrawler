// Builds src/assets/gazetteer.json: country extents (Natural Earth, public domain)
// and cities above 50,000 people (GeoNames, CC BY 4.0).
import { writeFileSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { feature, mesh } from 'topojson-client';

const require = createRequire(import.meta.url);
const cities = require('all-the-cities');
const world = JSON.parse(readFileSync(require.resolve('world-atlas/countries-50m.json'), 'utf8'));
const region = new Intl.DisplayNames(['en'], { type: 'region' });
const r = (v, d = 3) => Number(v.toFixed(d));

const ringArea = (ring) => Math.abs(ring.reduce((s, p, i) => {
  const q = ring[(i + 1) % ring.length];
  return s + p[0] * q[1] - q[0] * p[1];
}, 0) / 2);

const countries = feature(world, world.objects.countries).features.map((f) => {
  // The largest landmass frames the country; overseas territories would stretch it across the globe.
  const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
  const ring = polys.map((p) => p[0]).sort((a, b) => ringArea(b) - ringArea(a))[0];
  const lon = ring.map((p) => p[0]);
  const lat = ring.map((p) => p[1]);
  const [w, e, s, n] = [Math.min(...lon), Math.max(...lon), Math.min(...lat), Math.max(...lat)];
  return [f.properties.name, r(w), r(s), r(e), r(n), r((w + e) / 2), r((s + n) / 2)];
});

const rows = cities
  .filter((c) => c.population >= 50000)
  .sort((a, b) => b.population - a.population)
  .map((c) => [c.name, region.of(c.country) ?? c.country, r(c.loc.coordinates[0], 4), r(c.loc.coordinates[1], 4), c.population]);

writeFileSync(new URL('../src/assets/gazetteer.json', import.meta.url), JSON.stringify({ countries, cities: rows }));

// Coastlines and borders, so every map has something to draw when no tiles can be fetched.
const land = JSON.parse(readFileSync(require.resolve('world-atlas/land-50m.json'), 'utf8'));
const trim = (line) => line.map(([x, y]) => [r(x, 2), r(y, 2)]).filter((p, i, l) => !i || p[0] !== l[i - 1][0] || p[1] !== l[i - 1][1]);
const outlines = feature(land, land.objects.land).features.flatMap((f) => (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates))
  .map((p) => trim(p[0])).filter((p) => p.length > 3);
const borders = mesh(world, world.objects.countries, (a, b) => a !== b).coordinates.map(trim).filter((l) => l.length > 1);
writeFileSync(new URL('../src/assets/land.json', import.meta.url), JSON.stringify({ land: outlines, borders }));
console.log(`${countries.length} countries, ${rows.length} cities, ${outlines.length} land outlines, ${borders.length} borders`);
