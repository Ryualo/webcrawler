import { describe, expect, it } from 'vitest';
import { pointInPolygon, polygonArea, signedArea } from '@/core/polygon';
import { DEFAULT_ASSUMPTIONS } from '@/reconstruction/assumptions';
import { buildChunk } from '@/reconstruction/chunk';
import { resolveDimensions } from '@/reconstruction/dimensions';
import { openingsOn } from '@/reconstruction/facade';
import { toBuilding, toScene } from '@/reconstruction/spec';
import { building, documented, engine, frame, rect, sample, SAMPLES, sampleSpecs, spec } from '../helpers';

describe('footprint conversion', () => {
  it('keeps the area and aligns the longest walls with the building axes', () => {
    const a = 0.5;
    const turned = rect(20, 10).map(([x, y]): [number, number] => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]);
    const s = spec(building(turned));
    expect(s.areaM2).toBeCloseTo(200, 0);
    for (const e of s.edges) expect(Math.min(Math.abs(e.a[0] - e.b[0]), Math.abs(e.a[1] - e.b[1]))).toBeLessThan(0.05);
  });
  it('accepts either winding and always stores outlines counter-clockwise', () => {
    expect(signedArea(spec(building(rect(12, 8))).footprint.outer)).toBeGreaterThan(0);
    expect(signedArea(spec(building(rect(12, 8).reverse())).footprint.outer)).toBeGreaterThan(0);
  });
  it('maps between building and scene space without drift', () => {
    const s = spec(building(rect(12, 8, 40, -30)));
    const back = toBuilding(s.frame, toScene(s.frame, [3, 2]));
    expect(back[0]).toBeCloseTo(3, 9);
    expect(back[1]).toBeCloseTo(2, 9);
  });
  it('keeps courtyards open', () => {
    const b = building(rect(40, 40));
    b.footprint.holes = [rect(16, 16, 12, 12).map((p) => frame.toLonLat(p))];
    const s = spec(b);
    expect(polygonArea(s.footprint)).toBeCloseTo(1600 - 256, -1);
    expect(pointInPolygon(toBuilding(s.frame, [20, 20]), s.footprint)).toBe(false);
  });
  it('refuses outlines too damaged to build', () => expect(() => spec(building([[0, 0], [0.01, 0], [0, 0.01]]))).toThrow(/outline/));
});

describe('height calculations', () => {
  const shape = { areaM2: 400, spanM: 16, rectangular: true };
  const dims = (a: Parameters<typeof resolveDimensions>[0], o = {}) => resolveDimensions(a, 'office', shape, DEFAULT_ASSUMPTIONS, o);
  it('marks everything assumed when nothing is recorded', () => {
    const d = dims({});
    expect([d.height.basis, d.floorCount.basis, d.floorHeight.basis]).toEqual(['assumed', 'assumed', 'assumed']);
  });
  it('derives height from recorded storeys, and says so', () => {
    const d = dims({ levels: documented(5) });
    expect(d.height.basis).toBe('derived');
    expect(d.height.value).toBeCloseTo(5 * DEFAULT_ASSUMPTIONS.categories.office.floorHeight);
    expect(d.floorCount).toMatchObject({ value: 5, basis: 'documented' });
  });
  it('never changes a recorded height', () => {
    const d = dims({ height: documented(23.4) });
    expect(d.height).toMatchObject({ value: 23.4, basis: 'documented' });
    expect(d.floorCount.basis).toBe('derived');
    const top = d.floors.at(-1)!;
    expect(top.elevation + top.height).toBeCloseTo(23.4, 5);
  });
  it('keeps the measured height when storeys contradict it, and leaves a note', () => {
    const d = dims({ height: documented(9), levels: documented(20) });
    expect(d.height.value).toBe(9);
    expect(d.floorCount.value).toBeLessThan(6);
    expect(d.notes.length).toBeGreaterThan(0);
  });
  it('marks values the user sets as edited', () => expect(dims({ height: documented(9) }, { height: 14 }).height).toMatchObject({ value: 14, basis: 'edited' }));
  it('starts raised parts at their minimum height', () => {
    const d = dims({ height: documented(30), minHeight: documented(12) });
    expect(d.floors[0].elevation).toBe(12);
  });
  it('stacks floors without gaps', () => {
    const { floors } = dims({ height: documented(50), levels: documented(12) });
    for (let i = 1; i < floors.length; i++) expect(floors[i].elevation).toBeCloseTo(floors[i - 1].elevation + floors[i - 1].height, 6);
  });
});

describe('façades', () => {
  it('has no windows where a neighbour stands, and has them above it', () => {
    const a = building(rect(20, 12), { height: documented(40), levels: documented(12) }, { id: 'a', rawClass: 'office' });
    const b = building(rect(20, 12, 20, 0), { height: documented(12) }, { id: 'b' });
    const { specs } = engine.reconstructArea([a, b], frame);
    const s = specs.find((x) => x.id === 'a')!;
    const wall = s.edges.findIndex((e) => e.coveredTo > 0);
    expect(s.edges[wall].coveredTo).toBe(12);
    expect(openingsOn(s, s.floors[0], wall)).toEqual([]);
    expect(openingsOn(s, s.floors[11], wall).length).toBeGreaterThan(0);
  });
  it('keeps openings inside their wall and apart from each other', () => {
    for (const s of sampleSpecs('freiburg-vauban')) {
      for (const f of s.floors) {
        s.edges.forEach((e, k) => {
          const o = openingsOn(s, f, k);
          o.forEach((x, i) => {
            expect(x.offset - x.width / 2).toBeGreaterThanOrEqual(0);
            expect(x.offset + x.width / 2).toBeLessThanOrEqual(e.length);
            expect(x.sill + x.height).toBeLessThanOrEqual(f.height);
            if (i) expect(x.offset - x.width / 2).toBeGreaterThan(o[i - 1].offset + o[i - 1].width / 2 - 1e-6);
          });
        });
      }
    }
  });
});

describe.each(SAMPLES)('real buildings: %s', (id) => {
  const specs = sampleSpecs(id);
  it('rebuilds nearly every outline', () => expect(specs.length / sample(id).buildings.length).toBeGreaterThan(0.97));
  it('gives finite geometry as tall as the building says', () => {
    for (const s of specs) {
      const { mesh } = buildChunk([s], 1, s.frame.origin);
      let top = -Infinity;
      for (let i = 0; i < mesh.position.length; i++) {
        if (!Number.isFinite(mesh.position[i])) throw new Error(`${s.id} has a broken vertex`);
        if (i % 3 === 2) top = Math.max(top, mesh.position[i]);
      }
      const tallest = s.parts.length ? Math.max(...s.parts.map((m) => m.eave + m.roof.height)) : s.height.value;
      expect(Math.abs(top - tallest)).toBeLessThan(0.6); // parapets may rise above the recorded height
    }
  });
  it('records where every value came from', () => {
    for (const s of specs) for (const v of [s.height, s.floorCount, s.roofShape, s.category]) expect(v.source.length && ['documented', 'derived', 'assumed'].includes(v.basis)).toBeTruthy();
  });
});
