import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Behavior, POSES, type Signals } from '../src/spider/behavior';
import { shapeLeg, SpiderBody, type MotionInput } from '../src/spider/body';
import { besideReader, gutters, perch, restingSpot, route, overlap } from '../src/spider/navigator';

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
  const far = shapeLeg({ x: 0, y: 0 }, { x: 999, y: 0 }, 90, 10, 0);
  assert.ok(Math.hypot(far.foot.x, far.foot.y) <= 90.01, 'a leg never stretches past its length');
});

test('every leg takes its share of the steps at any speed', () => {
  for (const maxSpeed of [60, 200, 340, 700]) {
    const b = new SpiderBody({ x: 0, y: 0 });
    let gap = 0;
    for (let i = 0; i < 360; i++) {
      b.step(1 / 60, go({ x: 90_000, y: 30_000 }, { maxSpeed }));
      for (const l of b.legs) gap = Math.max(gap, Math.hypot(l.foot.x - l.tip.x, l.foot.y - l.tip.y));
    }
    const n = b.legs.map((l) => l.steps);
    assert.ok(Math.min(...n) >= 4 && Math.max(...n) - Math.min(...n) <= 2, `${maxSpeed}: ${n}`);
    assert.ok(gap < 24, `drawn feet drift ${gap} from where they stand`);
  }
});

test('when the page scrolls under it, it steps to keep its feet', () => {
  const b = new SpiderBody({ x: 0, y: 0 });
  for (let i = 0; i < 200; i++) {
    b.surfaceMoved(0, 6);
    b.step(1 / 60, go({ x: 0, y: 0 }));
  }
  assert.ok(b.legs.every((l) => l.steps > 2), String(b.legs.map((l) => l.steps)));
  assert.ok(Math.hypot(b.pos.x, b.pos.y) < 5);
});

test('goes round text along the margin and keeps company beside the reader', () => {
  const text = [{ left: 300, right: 900, top: 100, bottom: 400 }, { left: 300, right: 900, top: 420, bottom: 760 }], screen = { width: 1280, height: 800 };
  const way = route({ x: 1100, y: 120 }, { x: 260, y: 700 }, text, screen);
  assert.ok(way.length > 1, 'no straight line across the text');
  for (const p of way.slice(0, -1)) assert.ok(p.x > 900 || p.x < 300, JSON.stringify(p));
  const side = besideReader(text[1], { x: 1000, y: 200 }, screen, text, [])!;
  assert.ok(side.x > 900 && side.y > 420 && side.y < 760, JSON.stringify(side));
  assert.deepEqual(gutters([{ left: 0, right: 1280, top: 0, bottom: 800 }], screen, 0), []);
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
