import { describe, expect, it } from 'vitest';
import { WorldGen } from '../../src/world/chunkGen';
import { Biome, COL_STRIDE, GRID } from '../../src/core/types';
import { generateInterior } from '../../src/world/interior/interiorGen';
import { THEMES } from '../../src/world/arch/context';
import { crossPassage, fromPassage, P_D, P_L, toPassage } from '../../src/world/arch/passage';

const finite = (a: ArrayLike<number>) => { for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) return false; return true; };

describe('world generation', () => {
  it('is deterministic for a seed and differs between seeds', () => {
    const a = new WorldGen(1234), b = new WorldGen(1234), c = new WorldGen(99);
    for (const [x, z] of [[0, 0], [3, -5], [-9, 14]]) {
      const p = a.generate(x, z, []), q = b.generate(x, z, []);
      expect(p.heights).toEqual(q.heights);
      expect(p.colliders).toEqual(q.colliders);
      expect(p.objects).toEqual(q.objects);
      expect(p.arch?.position).toEqual(q.arch?.position);
    }
    expect(a.generate(5, 5, []).heights).not.toEqual(c.generate(5, 5, []).heights);
  });

  it('does not depend on generation order', () => {
    const a = new WorldGen(7), b = new WorldGen(7);
    const first = a.generate(2, 2, []);
    for (let i = 0; i < 6; i++) b.generate(i, -i, []);
    expect(b.generate(2, 2, []).heights).toEqual(first.heights);
  });

  it('has matching terrain along shared chunk borders', () => {
    const g = new WorldGen(42);
    for (let cx = -6; cx < 6; cx++)
      for (let cz = -6; cz < 6; cz += 3) {
        const a = g.generate(cx, cz, []), b = g.generate(cx + 1, cz, []);
        for (let j = 0; j < GRID; j++) expect(Math.abs(a.heights[j * GRID + GRID - 1] - b.heights[j * GRID])).toBeLessThan(1e-3);
      }
  });

  it('puts every biome near the start and yields valid data', () => {
    const seen = new Set<Biome>();
    let enterable = 0, ms = 0, n = 0, maxV = 0, tris = 0;
    const g = new WorldGen(2024);
    for (let cx = -11; cx <= 11; cx++)
      for (let cz = -11; cz <= 11; cz++) {
        const t = performance.now();
        const c = g.generate(cx, cz, []);
        ms += performance.now() - t; n++;
        seen.add(c.biome);
        enterable += c.passages.length ? 1 : 0;
        if (c.arch) { maxV = Math.max(maxV, c.arch.position.length / 3); tris += c.arch.index.length / 3; expect(finite(c.arch.position)).toBe(true); }
        expect(finite(c.colliders)).toBe(true);
        expect(c.colliders.length % COL_STRIDE).toBe(0);
        expect(c.minY).toBeGreaterThanOrEqual(-1.5);
        for (const o of c.objects) expect(Number.isFinite(o.y)).toBe(true);
        expect(new Set(c.objects.map((o) => o.id)).size).toBe(c.objects.length);
      }
    console.log({ chunks: n, avgMs: ms / n, maxV, avgTris: tris / n, enterable });
    expect(seen.size).toBe(5);
    expect(enterable).toBeGreaterThan(20);
  });

  it('generates every interior theme with two passages', () => {
    for (const theme of THEMES)
      for (let s = 0; s < 12; s++) {
        const t = performance.now();
        const d = generateInterior({ id: 'i:0,0', seed: s * 977 + 5, theme, name: 'x', mods: { variant: s % 4, extraRooms: s % 3 } });
        expect(d.passages.length).toBe(2);
        expect(finite(d.arch.position)).toBe(true);
        expect(new Set(d.objects.map((o) => o.id)).size).toBe(d.objects.length);
        if (s === 0) console.log(theme, 'rooms', d.rooms.length, 'verts', d.arch.position.length / 3, 'ms', (performance.now() - t).toFixed(1));
      }
  });

  it('adds rooms without moving the ones that were there', () => {
    const a = generateInterior({ id: 'i', seed: 31, theme: 'library', name: 'x', mods: { variant: 0, extraRooms: 0 } });
    const b = generateInterior({ id: 'i', seed: 31, theme: 'library', name: 'x', mods: { variant: 0, extraRooms: 2 } });
    expect(b.rooms.length).toBeGreaterThan(a.rooms.length);
    expect(b.rooms.slice(0, a.rooms.length)).toEqual(a.rooms);
  });
});

describe('passages', () => {
  const A = { id: 'a', x: 12, y: 3, z: -40, yaw: 0.7, hasDoor: true };
  const B = { id: 'b', x: -300, y: 0.3, z: 9, yaw: -2.1, hasDoor: false };
  it('maps the centre of one onto the centre of the other and back', () => {
    const [x, z] = fromPassage(A, P_L / 2 + 0.3, P_D - 0.4);
    const p = crossPassage(A, B, x, 3.1, z, 1);
    const [lx, lz] = toPassage(B, p.x, p.z);
    expect(lx).toBeCloseTo(P_L / 2 - 0.3, 5);
    expect(lz).toBeCloseTo(P_D + 0.4, 5);
    const q = crossPassage(B, A, p.x, p.y, p.z, p.yaw);
    expect(q.x).toBeCloseTo(x, 5);
    expect(q.z).toBeCloseTo(z, 5);
    expect(Math.cos(q.yaw - 1)).toBeCloseTo(1, 6);
  });
});

describe('modifications', () => {
  it('removes, adds, rebuilds and duplicates', () => {
    const g = new WorldGen(2024);
    let checked = 0;
    for (let cx = -8; cx < 8 && checked < 6; cx++)
      for (let cz = -8; cz < 8 && checked < 6; cz++) {
        const base = g.generate(cx, cz, []);
        const st = base.structures.find((s) => s.mutable);
        if (!st || !base.objects.length || base.slots.length < 8) continue;
        checked++;
        expect(g.generate(cx, cz, [{ t: 'absent', sid: st.id }]).structures.some((s) => s.id === st.id)).toBe(false);
        expect(g.generate(cx, cz, [{ t: 'rebuild', sid: st.id, n: 1 }]).arch!.position).not.toEqual(base.arch!.position);
        const o = base.objects[0];
        expect(g.generate(cx, cz, [{ t: 'removeObject', id: o.id }]).objects.some((k) => k.id === o.id)).toBe(false);
        const added = g.generate(cx, cz, [{ t: 'addObject', id: 'moved', kind: 'bench', seed: 5, slot: 1, origin: o.id }]);
        expect(added.objects.some((k) => k.id === 'moved' && k.origin === o.id)).toBe(true);
      }
    expect(checked).toBe(6);
  });
});
