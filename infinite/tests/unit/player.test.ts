import { describe, expect, it } from 'vitest';
import { COL_BOX, COL_CYL, COL_RAMP } from '../../src/core/types';
import { PlayerController, World } from '../../src/player/controller';
import { floorAt, pushOut, RADIUS } from '../../src/player/collision';
import type { Input } from '../../src/player/input';

const input = (...keys: string[]) => ({ take: () => [0, 0], held: (...k: string[]) => k.some((c) => keys.includes(c)) }) as unknown as Input;
const world = (cols: number[], ground: World['ground'] = () => 0): World => ({ sets: [{ data: new Float32Array(cols), ox: 0, oy: 0, oz: 0 }], ground, outdoors: true });
const run = (p: PlayerController, w: World, sec: number, dt = 1 / 60, ...keys: string[]) => { for (let t = 0; t < sec; t += dt) p.update(dt, input(...keys), w); };
const start = (z = 0) => { const p = new PlayerController(); p.teleport(0, 0, z, 0, 0); return p; };

describe('collision', () => {
  it('stops at a wall at any frame rate', () => {
    const wall = [COL_BOX, 0, 1.5, 5, 4, 1.5, 0.1, 0, 1];
    for (const dt of [1 / 144, 1 / 60, 1 / 20, 1 / 10]) {
      const p = start();
      p.speedScale = 1.6;
      run(p, world(wall), 4, dt, 'KeyW', 'ShiftLeft');
      expect(p.body.z).toBeLessThan(4.9 - RADIUS + 0.03);
      expect(p.body.z).toBeGreaterThan(4);
    }
  });
  it('slides along a wall met at an angle', () => {
    const p = start();
    p.yaw = 0.7;
    run(p, world([COL_BOX, 0, 1.5, 3, 60, 1.5, 0.1, 0, 1]), 4, 1 / 60, 'KeyW');
    expect(p.body.x).toBeGreaterThan(5);
    expect(p.body.z).toBeLessThan(2.6);
  });
  it('handles rotated boxes and cylinders', () => {
    const s = Math.sin(0.6), c = Math.cos(0.6);
    const b = { x: 0.2, y: 0, z: 0.1 };
    expect(pushOut([COL_BOX, 0, 1, 0, 1, 1, 0.5, s, c], b)).toBe(true);
    const lx = b.x * c - b.z * s, lz = b.x * s + b.z * c;
    expect(Math.abs(lx) > 1 + RADIUS - 0.01 || Math.abs(lz) > 0.5 + RADIUS - 0.01).toBe(true);
    const q = { x: 0.3, y: 0, z: 0 };
    pushOut([COL_CYL, 0, 1, 0, 0.5, 1, 0.5, 0, 1], q);
    expect(q.x).toBeCloseTo(0.5 + RADIUS, 4);
  });
  it('climbs kerbs but not tables, and walks up and down ramps', () => {
    const p = start();
    run(p, world([COL_BOX, 0, 0.15, 4, 3, 0.15, 2, 0, 1]), 1.4, 1 / 60, 'KeyW');
    expect(p.body.y).toBeCloseTo(0.3, 2);
    const q = start();
    run(q, world([COL_BOX, 0, 0.45, 4, 3, 0.45, 2, 0, 1]), 2, 1 / 60, 'KeyW');
    expect(q.body.z).toBeLessThan(2);
    const ramp = [COL_RAMP + 0.5, 0, 1.5, 6, 2, 1.5, 4, 0, 1, COL_BOX, 0, 1.5, 12, 2, 1.5, 2, 0, 1];
    const r = start();
    run(r, world(ramp), 3.4, 1 / 60, 'KeyW');
    expect(r.body.y).toBeCloseTo(3, 1);
    r.yaw = Math.PI;
    for (let i = 0; i < 120; i++) { r.update(1 / 60, input('KeyW'), world(ramp)); expect(r.body.grounded).toBe(true); }
  });
  it('bumps its head instead of passing through ceilings', () => {
    const p = start();
    run(p, world([COL_BOX, 0, 2.2, 0, 3, 0.1, 3, 0, 1]), 0.5, 1 / 60, 'Space');
    expect(p.body.y).toBeLessThan(0.4);
  });
  it('waits at the edge of ground that does not exist yet', () => {
    const p = start();
    run(p, world([], (_x, z) => (z < 3 ? 0 : null)), 3, 1 / 60, 'KeyW');
    expect(p.body.z).toBeLessThan(3);
    expect(p.body.y).toBe(0);
  });
  it('finds the highest floor within a step', () => {
    const c = [COL_BOX, 0, 0.1, 0, 1, 0.1, 1, 0, 1, COL_BOX, 0, 3, 0, 1, 0.1, 1, 0, 1];
    expect(floorAt(c, 0, 0, 0)).toBeCloseTo(0.2);
    expect(floorAt(c, 0, 3.1, 0)).toBeCloseTo(3.1);
  });
});

describe('controller', () => {
  it('reaches a similar speed at any frame rate', () => {
    const d = [1 / 144, 1 / 60, 1 / 25].map((dt) => { const p = start(); run(p, world([]), 3, dt, 'KeyW'); return p.body.z; });
    expect(Math.max(...d) - Math.min(...d)).toBeLessThan(0.45);
  });
  it('is slower in water, and diagonal movement is not faster', () => {
    const dry = start(), wet = start(), diag = start();
    wet.teleport(0, -0.7, 0, 0, 0);
    run(dry, world([]), 2, 1 / 60, 'KeyW');
    run(wet, world([], () => -0.7), 2, 1 / 60, 'KeyW');
    run(diag, world([]), 2, 1 / 60, 'KeyW', 'KeyD');
    expect(wet.body.z).toBeLessThan(dry.body.z * 0.8);
    expect(Math.hypot(diag.body.x, diag.body.z)).toBeCloseTo(dry.body.z, 0);
  });
});
