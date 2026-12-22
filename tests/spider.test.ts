import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Behavior, POSES, type Signals } from '../src/spider/behavior';
import { solveLeg, SpiderBody, type MotionInput } from '../src/spider/body';
import { perch, restingSpot, overlap } from '../src/spider/navigator';

const go = (target: { x: number; y: number } | null, o: Partial<MotionInput> = {}): MotionInput => ({ target, maxSpeed: 340, faceWhenStill: null, spread: 1, raise: 0, tap: 0, time: 0, ...o });

test('accelerates, brakes and arrives without overshoot', () => {
  const b = new SpiderBody({ x: 0, y: 0 });
  const v: number[] = [];
  let maxX = 0;
  for (let i = 0; i < 240; i++) {
    b.step(1 / 60, go({ x: 500, y: 0 }));
    v.push(b.speed);
    maxX = Math.max(maxX, b.pos.x);
  }
  assert.ok(Math.abs(b.pos.x - 500) < 3, String(b.pos.x));
  assert.ok(maxX < 503);
  assert.ok(v[2] < v[8] && Math.max(...v) > 250 && v[239] < 5);
  for (let i = 1; i < v.length; i++) assert.ok(Math.abs(v[i] - v[i - 1]) < 340 * 4.6 / 60 + 1 || v[i] < 60);
});

test('at least four feet stay planted while walking, and planted feet do not slide', () => {
  const b = new SpiderBody({ x: 0, y: 0 });
  let steps = 0;
  for (let i = 0; i < 200; i++) {
    const before = b.legs.map((l) => ({ ...l.foot, s: l.swinging }));
    b.step(1 / 60, go({ x: 900, y: 300 }));
    assert.ok(b.legs.filter((l) => !l.swinging).length >= 4, `frame ${i}`);
    b.legs.forEach((l, k) => {
      if (!before[k].s && !l.swinging) assert.deepEqual([l.foot.x, l.foot.y], [before[k].x, before[k].y]);
      if (!before[k].s && l.swinging) steps++;
    });
  }
  assert.ok(steps > 30, `${steps} steps`);
});

test('legs keep their length and faces the way it walks', () => {
  const b = new SpiderBody({ x: 0, y: 0 });
  for (let i = 0; i < 90; i++) b.step(1 / 60, go({ x: 2000, y: 0 }));
  assert.ok(Math.abs(b.heading + Math.PI / 2) < 0.15, String(b.heading));
  for (const l of b.legs) assert.ok(Math.abs(Math.hypot(l.knee.x - l.hip.x, l.knee.y - l.hip.y) - l.spec.femur) < 0.01);
  const far = solveLeg({ x: 0, y: 0 }, { x: 999, y: 0 }, 40, 50, 1, 0);
  assert.ok(Math.hypot(far.foot.x, far.foot.y) <= 90);
});

test('stands still when idle', () => {
  const b = new SpiderBody({ x: 100, y: 100 });
  for (let i = 0; i < 120; i++) b.step(1 / 60, go({ x: 100, y: 100 }));
  assert.ok(b.legs.every((l) => !l.swinging));
});

const sig = (o: Partial<Signals> = {}): Signals => ({ crawling: false, exploring: false, reading: false, following: false, thinking: false, analyzing: false, highlighting: false, interacting: false, quietMs: 0, sleepAfterMs: 1000, ...o });

test('all thirteen states are reachable and look different', () => {
  const seen = new Set<string>();
  for (const s of [sig(), sig({ quietMs: 5000 }), ...(['exploring', 'crawling', 'reading', 'following', 'thinking', 'analyzing', 'highlighting', 'interacting'] as const).map((k) => sig({ [k]: true }))]) {
    const b = new Behavior();
    b.update(s, 10_000, 0.016);
    seen.add(b.state);
  }
  for (const m of ['discovering', 'learning', 'warning'] as const) {
    const b = new Behavior();
    b.happen(m, 10_000);
    b.update(sig(), 10_001, 0.016);
    seen.add(b.state);
    b.update(sig(), 20_000, 0.016);
    assert.equal(b.state, 'idle');
  }
  assert.equal(seen.size, 13);
  assert.equal(new Set(Object.values(POSES).map((p) => JSON.stringify(p))).size, 13);
});

test('short signals do not make the state flicker', () => {
  const b = new Behavior();
  b.update(sig({ thinking: true }), 1000, 0.016);
  b.update(sig(), 1100, 0.016);
  assert.equal(b.state, 'thinking');
  b.update(sig(), 1800, 0.016);
  assert.equal(b.state, 'idle');
});

test('stands beside text, not on it, and clear of fixed bars', () => {
  const text = { left: 300, right: 900, top: 200, bottom: 500 }, screen = { width: 1200, height: 800 };
  const p = perch(text, { x: 60, y: 700 }, screen, [text], []);
  const box = { left: p.x - 58, right: p.x + 58, top: p.y - 58, bottom: p.y + 58 };
  assert.equal(overlap(box, text), 0);
  const rail = { left: 900, right: 1200, top: 0, bottom: 800 };
  assert.ok(perch(text, { x: 1100, y: 300 }, screen, [text], [rail]).x < 300);
  assert.ok(restingSpot(screen, [{ left: 0, right: 300, top: 600, bottom: 800 }]).x > 600);
});
