import { describe, expect, it } from 'vitest';
import { bboxAround, bboxSize, distanceM, footprintArea, formatLonLat, geoContains, isValidLonLat, LocalFrame, lonLatToTile, normaliseLon, parseCoordinates, scaleBar, tileBBox, tilesCovering, tileToLonLat } from '@/core/geo';
import type { LonLat, Pt } from '@/core/types';

describe('coordinates', () => {
  it.each([[[4.88, 52.37]], [[-73.98, 40.74]], [[151.2, -33.86]], [[179.9999, 0]], [[25, 78.2]]] as [LonLat][])('survives a round trip through the local frame at %s', (origin) => {
    const f = new LocalFrame(origin);
    for (const p of [[0, 0], [250, -400], [-1200, 900]] as Pt[]) {
      const back = f.toLocal(f.toLonLat(p));
      expect(Math.hypot(back[0] - p[0], back[1] - p[1])).toBeLessThan(0.001);
    }
  });

  it('measures metres that agree with great-circle distance', () => {
    for (const lat of [0, 40.74, 52.37, 68]) {
      const f = new LocalFrame([10, lat]);
      const d = distanceM([10, lat], f.toLonLat([300, 400]));
      expect(Math.abs(d - 500)).toBeLessThan(3); // sphere against ellipsoid: under 0.6 %
    }
  });

  it('knows east is +x and north is +y', () => {
    const f = new LocalFrame([10, 50]);
    expect(f.toLocal([10.001, 50])[0]).toBeGreaterThan(60);
    expect(f.toLocal([10, 50.001])[1]).toBeGreaterThan(100);
  });

  it('crosses the antimeridian without jumping round the world', () => {
    expect(normaliseLon(181)).toBeCloseTo(-179);
    expect(normaliseLon(-541)).toBeCloseTo(179);
    expect(Math.abs(new LocalFrame([179.9999, 10]).toLocal([-179.9999, 10])[0])).toBeLessThan(40);
  });

  it('rejects impossible positions', () => {
    expect(isValidLonLat([0, 0])).toBe(true);
    for (const p of [[0, 91], [181, 0], [NaN, 0], [0, Infinity]] as LonLat[]) expect(isValidLonLat(p)).toBe(false);
  });

  it.each([
    ['52.3676, 4.9041', [4.9041, 52.3676]],
    ['-33.8568 151.2153', [151.2153, -33.8568]],
    ['40.7413 N, 73.9891 W', [-73.9891, 40.7413]],
    ['48°51\'24"N 2°21\'03"E', [2.350833, 48.856667]],
  ] as [string, LonLat][])('reads %s', (text, want) => {
    const got = parseCoordinates(text)!;
    expect(got[0]).toBeCloseTo(want[0], 4);
    expect(got[1]).toBeCloseTo(want[1], 4);
  });
  it.each(['Berlin', '221B Baker Street', '95, 10 Main St', '', '12'])('does not mistake “%s” for a position', (text) => expect(parseCoordinates(text)).toBeNull());

  it('writes positions with hemispheres', () => expect(formatLonLat([-73.98912, 40.74131], 4)).toMatch(/40\.7413° N.*73\.9891° W/));
});

describe('tiles and boxes', () => {
  it('puts a point inside its own tile at every zoom', () => {
    for (let z = 0; z <= 18; z++) {
      const p: LonLat = [-73.9891, 40.7413];
      const [w, s, e, n] = tileBBox(lonLatToTile(p, z));
      expect(p[0] >= w && p[0] <= e && p[1] >= s && p[1] <= n).toBe(true);
    }
  });
  it('matches the published slippy-map example', () => expect(lonLatToTile([13.37771, 52.51628], 14)).toEqual({ z: 14, x: 8800, y: 5373 }));
  it('starts tile 0/0/0 at the north-west corner', () => {
    const [lon, lat] = tileToLonLat({ z: 0, x: 0, y: 0 });
    expect(lon).toBeCloseTo(-180);
    expect(lat).toBeCloseTo(85.0511, 3);
  });
  it('covers a box completely', () => {
    const box = bboxAround([4.88, 52.37], 900);
    const tiles = tilesCovering(box, 15).map(tileBBox);
    for (const p of [[box[0], box[1]], [box[2], box[3]], [box[0], box[3]]] as LonLat[]) expect(tiles.some((t) => p[0] >= t[0] - 1e-9 && p[0] <= t[2] + 1e-9 && p[1] >= t[1] - 1e-9 && p[1] <= t[3] + 1e-9)).toBe(true);
  });
  it('sizes a box in metres', () => {
    const s = bboxSize(bboxAround([4.88, 52.37], 100));
    expect(s.width).toBeCloseTo(200, -1);
    expect(s.areaM2 / 40000).toBeCloseTo(1, 1);
  });
  it('subtracts courtyards from footprint area and containment', () => {
    const f = new LocalFrame([10, 50]);
    const ring = (h: number) => ([[-h, -h], [h, -h], [h, h], [-h, h]] as Pt[]).map((p) => f.toLonLat(p));
    const p = { outer: ring(20), holes: [ring(10)] };
    expect(footprintArea(p) / 1200).toBeCloseTo(1, 1);
    expect(geoContains(p, f.toLonLat([15, 0]))).toBe(true);
    expect(geoContains(p, f.toLonLat([0, 0]))).toBe(false);
  });
  it('draws a round scale bar that fits', () => {
    const b = scaleBar(3.7, 120)!;
    expect(b.px).toBeLessThanOrEqual(120);
    expect(b.metres / 3.7).toBeCloseTo(b.px, 5);
    expect([1, 2, 5]).toContain(Number(String(b.metres)[0]));
  });
});
