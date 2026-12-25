import { describe, expect, it } from 'vitest';
import { intersect, pointInPolygon, polygonArea, rectsOverlap } from '@/core/polygon';
import { CATEGORIES, type Pt } from '@/core/types';
import { innerPolygon } from '@/interior/engine';
import { addDoor, addItem, mergeRooms, moveRoom, moveWall, removeDoor, removeItem, setRoom, splitRoom, updateItem, wallRange } from '@/interior/edit';
import { itemRect } from '@/interior/furnish';
import { interiorFromMap } from '@/interior/mapped';
import { roomInfo, type FloorLayout } from '@/interior/types';
import { building, documented, frame, interiors, rect, SAMPLES, sampleSpecs, spec } from '../helpers';

const SHAPES: Record<string, Pt[]> = {
  terrace: rect(6, 11), house: rect(11, 9), slab: rect(48, 15), deep: rect(38, 32),
  L: [[0, 0], [34, 0], [34, 13], [13, 13], [13, 30], [0, 30]],
  wedge: [[0, 0], [30, 0], [22, 18], [4, 18]],
};
const cases = Object.entries(SHAPES).flatMap(([shape, outer]) => CATEGORIES.map((c) => [shape, c, outer] as const));

describe.each(cases)('generated floors: %s, %s', (_shape, category, outer) => {
  const s = spec(building(outer, { levels: documented(3) }), { category });
  let model = interiors.create(s);
  for (const f of s.floors) model = interiors.withFloor(s, model, f.index);
  const inner = innerPolygon(s).polygon;
  const floors = s.floors.map((f) => interiors.derive(s, model, f.index));

  it('is always labelled simulated', () => expect([model.classification, model.source]).toEqual(['simulated', 'WORLDWALK procedural generator']));

  it('fills each floor with rooms that stay inside and do not overlap', () => {
    for (const f of floors) {
      const total = f.rooms.reduce((sum, r) => sum + r.area, 0);
      expect(total / polygonArea(inner)).toBeGreaterThan(0.9);
      expect(total / polygonArea(inner)).toBeLessThan(1.001);
      for (const r of f.rooms) expect(intersect(r.polygon, inner).reduce((a, p) => a + polygonArea(p), 0)).toBeCloseTo(polygonArea(r.polygon), 1);
      for (let i = 0; i < f.rooms.length; i++) for (let j = i + 1; j < f.rooms.length; j++) {
        expect(intersect(f.rooms[i].polygon, f.rooms[j].polygon).reduce((a, p) => a + polygonArea(p), 0)).toBeLessThan(0.05);
      }
    }
  });
  it('gives every room a way in', () => {
    for (const f of floors) expect(f.rooms.filter((r) => !r.accessible && r.type !== 'void').map((r) => r.name)).toEqual([]);
  });
  it('lines up stairs and shafts through all floors', () => {
    const fixed = (i: number) => JSON.stringify(model.floors[i].cells.filter((c) => c.fixed && c.type === 'stairs').map((c) => c.rect));
    expect(new Set(s.floors.map((f) => fixed(f.index))).size).toBe(1);
    expect(model.core.stairs).not.toBeNull();
  });
  it('keeps furniture in its room and off other furniture', () => {
    for (const f of floors) {
      for (const it of f.items) expect(pointInPolygon([it.u, it.v], inner)).toBe(true);
      const tall = f.items.filter((i) => !/rug|carpet|mat/.test(i.type));
      for (let i = 0; i < tall.length; i++) for (let j = i + 1; j < tall.length; j++) {
        if (rectsOverlap(itemRect(tall[i], -0.08), itemRect(tall[j], -0.08))) throw new Error(`${tall[i].type} runs into ${tall[j].type}`);
      }
    }
  });
});

describe('layout rules', () => {
  const kinds = (category: (typeof CATEGORIES)[number], outer = SHAPES.slab) => {
    const s = spec(building(outer, { levels: documented(3) }), { category });
    let m = interiors.create(s);
    for (const f of s.floors) m = interiors.withFloor(s, m, f.index);
    return new Set(s.floors.flatMap((f) => m.floors[f.index].cells.map((c) => c.type)));
  };
  it('gives each category its own rooms', () => {
    expect(kinds('residential').has('bedroom')).toBe(true);
    expect(kinds('educational').has('classroom')).toBe(true);
    expect(kinds('office').has('bedroom')).toBe(false);
    expect([...kinds('industrial')].some((t) => t === 'workshop' || t === 'warehouse')).toBe(true);
    expect([...kinds('retail')].some((t) => t === 'sales' || t === 'shop')).toBe(true);
  });
  it('repeats exactly for one seed and differs for another', () => {
    const s = spec(building(SHAPES.slab, { levels: documented(2) }), { category: 'residential' });
    const strip = (l: FloorLayout) => JSON.stringify([l.cells.map((c) => [c.type, c.rect]), l.items.map((i) => [i.type, i.u, i.v])]);
    const m = interiors.create(s);
    expect(strip(interiors.regenerateFloor(s, m, 1, 7).floors[1])).toBe(strip(interiors.regenerateFloor(s, m, 1, 7).floors[1]));
    expect(new Set([1, 2, 3, 4].map((seed) => strip(interiors.regenerateFloor(s, m, 1, seed).floors[1]))).size).toBeGreaterThan(1);
  });
});

describe('editing a floor', () => {
  const s = spec(building(SHAPES.slab, { levels: documented(2) }), { category: 'office' });
  const model = interiors.withFloor(s, interiors.create(s), 1);
  const inner = innerPolygon(s).polygon;
  const base = model.floors[1];
  const derive = (l: FloorLayout) => interiors.derive(s, { ...model, floors: { 1: l } }, l);
  const movable = derive(base).walls.map((w) => {
    if (!w.line) return null;
    const pos = w.line.axis === 'u' ? (w.a[1] + w.b[1]) / 2 : (w.a[0] + w.b[0]) / 2;
    const range = wallRange(base, w.line.axis, w.line.at, pos);
    return range && range.max - w.line.at > 0.3 ? { ...w.line, pos, range } : null;
  }).find((x) => x)!;

  it('moves a wall and keeps the floor whole', () => {
    const to = movable.at + 0.25;
    const next = moveWall(base, inner, movable.axis, movable.at, movable.pos, to);
    expect(next.edited).toBe(true);
    const area = (l: FloorLayout) => derive(l).rooms.reduce((a, r) => a + r.area, 0);
    expect(area(next)).toBeCloseTo(area(base), 1);
    expect(next.cells.some((c) => Math.abs((movable.axis === 'u' ? c.rect.u0 : c.rect.v0) - to) < 0.01)).toBe(true);
    expect(base.edited).toBe(false); // the original is untouched, which is what undo relies on
  });
  it('will not push a wall past its limits', () => {
    const next = moveWall(base, inner, movable.axis, movable.at, movable.pos, 1e4);
    for (const r of derive(next).rooms) expect(r.area).toBeGreaterThan(0.3);
  });
  it('adds and removes a door', () => {
    const tries = derive(base).walls.filter((w) => w.line && !w.openings.length).map((w) => {
      try {
        return addDoor(base, inner, [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2]);
      } catch {
        return null; // stair walls and very short walls take no doors
      }
    });
    const next = tries.find((t) => t)!;
    expect(next.doors.length).toBe(base.doors.length + 1);
    const added = next.doors.find((d) => !base.doors.some((o) => o.id === d.id))!;
    expect(removeDoor(next, added.id).doors.length).toBe(base.doors.length);
  });
  it('refuses a door in mid-air', () => {
    const room = [...derive(base).rooms].sort((a, b) => b.area - a.area)[0];
    expect(() => addDoor(base, inner, room.centre)).toThrow();
  });
  it('splits a room in two and joins it again', () => {
    const cell = [...base.cells].filter((c) => !c.fixed && !roomInfo(c.type).circulation).sort((a, b) => (b.rect.u1 - b.rect.u0) - (a.rect.u1 - a.rect.u0))[0];
    const next = splitRoom(base, inner, cell.id, 'u', (cell.rect.u0 + cell.rect.u1) / 2);
    expect(next.cells.length).toBe(base.cells.length + 1);
    const other = next.cells.find((c) => !base.cells.some((o) => o.id === c.id))!;
    const keep = next.cells.find((c) => c.id === cell.id) ?? next.cells.find((c) => c !== other && c.rect.v0 === other.rect.v0 && (c.rect.u1 === other.rect.u0 || c.rect.u0 === other.rect.u1))!;
    expect(mergeRooms(next, inner, keep.id, other.id).cells.length).toBe(base.cells.length);
  });
  it('protects stairs', () => {
    const stairs = base.cells.find((c) => c.type === 'stairs')!;
    expect(() => setRoom(base, stairs.id, { type: 'office' })).toThrow();
    expect(() => moveRoom(base, inner, stairs.id, 'u', 1)).toThrow();
  });
  it('adds, turns and removes furniture', () => {
    const at = [...derive(base).rooms].sort((a, b) => b.area - a.area)[0].centre;
    const next = addItem(base, inner, 'plant', at);
    const item = next.items.find((i) => !base.items.some((o) => o.id === i.id))!;
    expect(updateItem(next, inner, item.id, { angle: 1 }).items.find((i) => i.id === item.id)!.angle).toBe(1);
    expect(removeItem(next, item.id).items.length).toBe(base.items.length);
  });
  it('starts a blank floor without rooms or furniture but with its stairs', () => {
    const blank = interiors.blankFloor(s, model, 1).floors[1];
    expect(blank.items).toEqual([]);
    expect(blank.cells.some((c) => c.type === 'stairs')).toBe(true);
    expect(blank.cells.filter((c) => !c.fixed).length).toBeLessThan(base.cells.filter((c) => !c.fixed).length);
  });
});

describe('mapped interiors', () => {
  it('are contributed, never verified, and keep the mapped outlines', () => {
    const s = spec(building(rect(20, 12), { levels: documented(2) }));
    const ring = rect(5, 4, 1, 1).map((p) => frame.toLonLat(p));
    const m = interiorFromMap(s, { source: 'OpenStreetMap', attribution: '© OSM', areas: [{ id: 'r', level: 0, kind: 'room', name: 'A1', polygon: { outer: ring, holes: [] } }], doors: [] } as never, frame);
    expect(m.classification).toBe('contributed');
    const f = interiors.derive(s, m, 0);
    expect(f.rooms).toHaveLength(1);
    expect(f.rooms[0]).toMatchObject({ name: 'A1' });
    expect(f.rooms[0].area).toBeCloseTo(20, 0);
  });
});

describe.each(SAMPLES)('interiors for real footprints: %s', (id) => {
  it('works for every fifth building', () => {
    const list = sampleSpecs(id).filter((s, i) => i % 5 === 0 && s.areaM2 > 30);
    let rooms = 0;
    let shut = 0;
    for (const s of list) {
      const m = interiors.withFloor(s, interiors.create(s), 0);
      const f = interiors.derive(s, m, 0);
      rooms += f.rooms.length;
      shut += f.rooms.filter((r) => !r.accessible && r.type !== 'void').length;
    }
    expect(rooms).toBeGreaterThan(list.length);
    expect(shut).toBe(0);
  });
});
