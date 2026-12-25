import { describe, expect, it } from 'vitest';
import { pointInPolygon } from '@/core/polygon';
import type { BuildingCategory, Pt } from '@/core/types';
import { innerPolygon } from '@/interior/engine';
import { CollisionWorld, move, WALKER, type Body, type Motion } from '@/navigation/collision';
import { InteriorNavigationEngine } from '@/navigation/engine';
import { toBuilding, toScene, type BuildingSpec } from '@/reconstruction/spec';
import { building, documented, rect, sampleSpecs, spec, walkable } from '../helpers';

const body = (x = 0, y = 0, z = 0): Body => ({ x, y, z, radius: WALKER.radius, height: WALKER.height, step: WALKER.step });
const still = (): Motion => ({ vx: 0, vy: 0, vz: 0, grounded: true });
const ground = (w: CollisionWorld) => w.addSurface((_x, _y, out) => void out.push(0));
const wall = (a: Pt, b: Pt, more = {}) => ({ a, b, z0: 0, z1: 3, r: 0.06, ...more });

describe('collision', () => {
  it('stops at a wall however fast you run', () => {
    for (const speed of [1, 8, 60]) {
      const w = new CollisionWorld();
      ground(w);
      w.add([wall([2, -5], [2, 5])]);
      const b = body();
      const m = { ...still(), vx: speed };
      for (let i = 0; i < 120; i++) move(w, b, m, 1 / 60);
      expect(b.x).toBeLessThanOrEqual(2 - 0.06 - WALKER.radius + 0.002);
      expect(b.x).toBeGreaterThan(1.5);
    }
  });
  it('slides along a wall hit at an angle', () => {
    const w = new CollisionWorld();
    ground(w);
    w.add([wall([2, -50], [2, 50])]);
    const b = body();
    for (let i = 0; i < 120; i++) move(w, b, { ...still(), vx: 3, vy: 3 }, 1 / 60);
    expect(b.y).toBeGreaterThan(5);
    expect(b.x).toBeLessThan(2);
  });
  it('does not leave through a corner', () => {
    const w = new CollisionWorld();
    ground(w);
    w.add([wall([0, 0], [4, 0]), wall([4, 0], [4, 4]), wall([4, 4], [0, 4]), wall([0, 4], [0, 0])]);
    const b = body(2, 2);
    for (let k = 0; k < 40; k++) {
      const a = k * 1.7;
      for (let i = 0; i < 40; i++) move(w, b, { ...still(), vx: Math.cos(a) * 9, vy: Math.sin(a) * 9 }, 1 / 30);
      expect(b.x > 0 && b.x < 4 && b.y > 0 && b.y < 4).toBe(true);
    }
  });
  it('lets an open door through and a closed one not', () => {
    const w = new CollisionWorld();
    ground(w);
    const door = { ...wall([2, -0.5], [2, 0.5]), active: true };
    w.add([wall([2, -5], [2, -0.5]), wall([2, 0.5], [2, 5]), door]);
    const go = () => {
      const b = body();
      for (let i = 0; i < 120; i++) move(w, b, { ...still(), vx: 2 }, 1 / 60);
      return b.x;
    };
    expect(go()).toBeLessThan(2);
    door.active = false;
    expect(go()).toBeGreaterThan(3);
  });
  it('walks under a lintel and steps over a low sill', () => {
    const w = new CollisionWorld();
    ground(w);
    w.add([wall([2, -5], [2, 5], { z0: 2.1 }), wall([4, -5], [4, 5], { z1: 0.3 })]);
    const b = body();
    for (let i = 0; i < 180; i++) move(w, b, { ...still(), vx: 2 }, 1 / 60);
    expect(b.x).toBeGreaterThan(5);
  });
  it('falls under gravity and lands', () => {
    const w = new CollisionWorld();
    ground(w);
    const b = body(0, 0, 3);
    const m = { ...still(), grounded: false };
    for (let i = 0; i < 20; i++) move(w, b, m, 1 / 60);
    expect(b.z).toBeLessThan(3);
    expect(b.z).toBeGreaterThan(0);
    for (let i = 0; i < 100; i++) move(w, b, m, 1 / 60);
    expect(b.z).toBe(0);
    expect(m.grounded).toBe(true);
  });
  it('forgets barriers that are taken away', () => {
    const w = new CollisionWorld();
    const undo = w.add([wall([0, -1], [0, 1])]);
    expect(w.blocked(body(0.1))).toBe(true);
    undo();
    expect(w.blocked(body(0.1))).toBe(false);
    expect(w.barrierCells).toBe(0);
  });
});

/** Explores on foot from a starting spot: every step obeys collision, step height and headroom like the real walker. */
function explore(s: BuildingSpec, start: Pt): Map<number, Set<string>> {
  const { world, walk, floors } = walkable(s);
  const cell = 0.15;
  const seen = new Set<string>();
  const queue: [number, number, number][] = [[start[0], start[1], s.floors[0].elevation]];
  const found = new Map<number, Set<string>>(floors.map((f) => [f.index, new Set()]));
  while (queue.length) {
    const [x, y, z] = queue.pop()!;
    const k = `${Math.round((x - start[0]) / cell)}/${Math.round((y - start[1]) / cell)}/${Math.round(z / 0.4)}`;
    if (seen.has(k)) continue;
    seen.add(k);
    if (!walk.contains(x, y)) continue;
    const level = floors.find((f) => Math.abs(f.elevation - z) < 0.05);
    if (level) for (const r of level.rooms) if (pointInPolygon(toBuilding(s.frame, [x, y]), r.polygon)) found.get(level.index)!.add(r.id);
    for (const [dx, dy] of [[cell, 0], [-cell, 0], [0, cell], [0, -cell]]) {
      const next = world.support(x + dx, y + dy, z, WALKER.step);
      if (next === null || z - next > 0.5) continue;
      const b = body(x + dx, y + dy, next); // pushed aside by walls, as when walking
      if (!world.blocked(b)) queue.push([b.x, b.y, next]);
      else if (world.resolve(b) && Math.hypot(b.x - x, b.y - y) < cell * 1.5) queue.push([b.x, b.y, next]);
    }
  }
  return found;
}

function start(s: BuildingSpec): Pt {
  const e = s.entrances[0];
  const { a, b, length } = s.edges[e.edge];
  const t = e.offset / length;
  const n: Pt = [-(b[1] - a[1]) / length, (b[0] - a[0]) / length];
  return toScene(s.frame, [a[0] + (b[0] - a[0]) * t + n[0] * 0.85, a[1] + (b[1] - a[1]) * t + n[1] * 0.85]);
}

describe('walking through generated buildings', () => {
  const made: [string, Pt[], number, BuildingCategory][] = [
    ['terraced house', rect(6, 11), 3, 'residential'], ['apartment block', rect(40, 14), 3, 'residential'], ['office', rect(34, 26), 3, 'office'],
    ['school', [[0, 0], [40, 0], [40, 14], [15, 14], [15, 32], [0, 32]], 2, 'educational'], ['shop', rect(18, 14), 2, 'retail'], ['workshop', rect(30, 22), 2, 'industrial'],
  ];
  it.each(made)('reaches every room of the %s on foot, stairs included', (_n, outer, floors, category) => {
    const s = spec(building(outer, { levels: documented(floors) }), { category });
    const found = explore(s, start(s));
    const { floors: derived } = walkable(s);
    for (const f of derived) {
      const missed = f.rooms.filter((r) => r.type !== 'void' && r.type !== 'stairs' && r.type !== 'elevator' && !found.get(f.index)!.has(r.id));
      expect(missed.map((r) => `${f.index}: ${r.name}`)).toEqual([]);
    }
  });
  it('reaches upper floors of real buildings', () => {
    const list = ['amsterdam-jordaan', 'freiburg-vauban', 'paris-vosges'].flatMap((id) => sampleSpecs(id).filter((s) => s.floors.length > 1 && s.floors.length < 7 && s.areaM2 > 60 && s.areaM2 < 700 && s.minHeight === 0).filter((_, i) => i % 24 === 3));
    expect(list.length).toBeGreaterThan(8);
    const stuck = list.filter((s) => !explore(s, start(s)).get(s.floors.length - 1)!.size).map((s) => s.id);
    expect(stuck).toEqual([]);
  });
  it('arrives on each floor in a clear spot inside the building', () => {
    const s = spec(building(rect(34, 26), { levels: documented(4) }), { category: 'office' });
    const { walk, world } = walkable(s);
    for (const f of s.floors) {
      const p = walk.arrival(f.index)!;
      expect(pointInPolygon(toBuilding(s.frame, p), innerPolygon(s).polygon)).toBe(true);
      expect(world.blocked(body(p[0], p[1], f.elevation))).toBe(false);
      expect(walk.floorAt(f.elevation)).toBe(f.index);
      expect(walk.roomAt(p[0], p[1], f.index)?.type).not.toBe('stairs');
    }
  });
});

describe('the walker', () => {
  const make = () => {
    const n = new InteriorNavigationEngine();
    ground(n.world);
    return n;
  };
  it('walks the way it faces', () => {
    const n = make();
    n.teleport(0, 0, 0, 0);
    Object.assign(n.input, { strafe: 0, forward: 1, fast: false });
    for (let i = 0; i < 60; i++) n.update(1 / 60);
    expect(n.body.y).toBeGreaterThan(1);
    expect(Math.abs(n.body.x)).toBeLessThan(0.01);
  });
  it('strafes right with positive input', () => {
    const n = make();
    n.teleport(0, 0, 0, 0);
    Object.assign(n.input, { strafe: 1, forward: 0, fast: false });
    for (let i = 0; i < 60; i++) n.update(1 / 60);
    expect(n.body.x).toBeGreaterThan(1);
  });
  it('is no faster diagonally', () => {
    const run = (strafe: number) => {
      const n = make();
      n.teleport(0, 0, 0, 0);
      Object.assign(n.input, { strafe, forward: 1, fast: false });
      for (let i = 0; i < 120; i++) n.update(1 / 60);
      return Math.hypot(n.body.x, n.body.y);
    };
    expect(run(1)).toBeCloseTo(run(0), 1);
  });
  it('stays within the loaded area and cannot look past straight up', () => {
    const n = make();
    n.setBounds(0, 0, 5);
    n.teleport(0, 0, 0, 0);
    Object.assign(n.input, { strafe: 0, forward: 1, fast: true });
    for (let i = 0; i < 600; i++) n.update(1 / 60);
    expect(n.body.y).toBeLessThanOrEqual(5.001);
    n.look(0, 50);
    expect(n.pitch).toBeLessThan(Math.PI / 2);
  });
});
