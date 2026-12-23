/** Gaze maths on synthetic numbers. Real-camera accuracy cannot be tested here. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fit, OneEuro, predict, type CalSample, type Model } from '../src/gaze/calibration';
import { AttentionTracker, classify, hit, overlooked, summarizeSession, type Target } from '../src/gaze/attention';
import { geometry, RoughMap } from '../src/gaze/rough';
import { fixationsOf, spread } from '../src/ui/heat';
import { AutoScroll, type ScrollInput } from '../src/gaze/autoscroll';

const screen = { w: 1440, h: 900 };
let seed = 1;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
/** An eye that turns linearly with the target, plus measurement noise. */
const eye = (x: number, y: number, noise: number) => [(x - 0.5) * 0.16 + rnd() * noise, (y - 0.5) * 0.07 + rnd() * noise, 0.3, 0.02 * rnd(), 0.02 * rnd(), 0.01 * rnd(), 0.01 * rnd(), 0.25];
const grid = [0.08, 0.5, 0.92].flatMap((y) => [0.08, 0.5, 0.92].map((x) => [x, y]));
const data = (noise: number): CalSample[] => grid.flatMap(([x, y], point) => Array.from({ length: 18 }, () => ({ v: eye(x, y, noise), x, y, point })));

test('calibration recovers an eye-to-screen mapping at unseen points', () => {
  const m = fit(data(0.002), screen) as Model;
  assert.ok(m.report, JSON.stringify(m));
  const p = predict(m, eye(0.3, 0.7, 0));
  assert.ok(Math.hypot((p.x - 0.3) * 1440, (p.y - 0.7) * 900) < 60);
  assert.equal(m.report.quality, 'good');
});

test('eyes that never moved give a poor calibration, not a confident one', () => {
  const s = data(0).map((d) => ({ ...d, v: eye(0.5, 0.5, 0.002) }));
  assert.equal((fit(s, screen) as Model).report.quality, 'poor');
  assert.ok('error' in fit(s.filter((x) => x.point < 3), screen));
});

test('smoothing removes jitter yet follows a jump', () => {
  const f = new OneEuro();
  let spread = 0;
  for (let i = 0; i < 60; i++) {
    const v = f.next(500 + rnd() * 30, i * 50);
    if (i > 30) spread = Math.max(spread, Math.abs(v - 500));
  }
  assert.ok(spread < 15, String(spread));
  let v = 0;
  for (let i = 60; i < 70; i++) v = f.next(1000, i * 50);
  assert.ok(v > 930, String(v));
});

const T = (id: string, top: number, words = 60, kind: any = 'paragraph'): Target => ({ id, kind, title: id, words, rect: { left: 200, right: 800, top, bottom: top + 100 } });
const track = (o = {}) => new AttentionTracker({ id: 's', url: 'u', title: 't', now: 0, errorPx: 80, pageWidth: 1000 }, { dwellMs: 300, minConfidence: 0.45, ...o });

test('attention maps to the nearest block within the known error', () => {
  const t = [T('a', 0), T('b', 200)];
  assert.equal(hit(500, 250, t, 80)!.id, 'b');
  assert.equal(hit(500, 130, t, 80)!.id, 'a');
  assert.equal(hit(1400, 700, t, 80), null);
});

test('dwell, uncertainty and loss are counted separately; saccades do not count', () => {
  const a = track(), targets = [T('a', 0), T('b', 200)];
  a.register([{ id: 'a', kind: 'paragraph', text: 'A', words: 60 }, { id: 'b', kind: 'paragraph', text: 'B', words: 60 }]);
  let t = 1000;
  const feed = (n: number, y: number | null, c = 0.8) => {
    for (let i = 0; i < n; i++) a.sample({ t: (t += 50), face: y !== null, x: y === null ? null : 500, y, confidence: c }, targets, { x: 0, y: 0 });
  };
  feed(200, 50);
  feed(2, 250);
  feed(40, 50, 0.1);
  feed(40, null);
  const [A, B] = a.session.blocks;
  assert.ok(A.ms > 9000 && A.visits === 1);
  assert.equal(B.ms, 0);
  assert.equal(a.session.uncertainMs, 2000);
  assert.equal(a.session.lostMs, 2000);
  assert.equal(classify(A), 'read');
  assert.equal(classify(B), 'limited');
});

test('overlooked sections are only named when tracking was good enough', () => {
  const a = track(), targets = [T('a', 0), T('b', 200)];
  a.register([{ id: 'a', kind: 'paragraph', text: 'A', words: 60 }, { id: 'b', kind: 'paragraph', text: 'B', words: 60 }]);
  for (let t = 0; t < 10_000; t += 50) a.sample({ t: t + 1, face: true, x: 500, y: 50, confidence: 0.8 }, targets, { x: 0, y: 0 });
  assert.equal(overlooked(a.session).length, 0);
  for (let t = 10_000; t < 20_000; t += 50) a.sample({ t: t + 1, face: true, x: 500, y: 50, confidence: 0.8 }, targets, { x: 0, y: 0 });
  assert.deepEqual(overlooked(a.session).map((b) => b.id), ['b']);
  assert.ok(summarizeSession(a.session).reliability > 0.95);
  a.session.lostMs += 100_000;
  assert.equal(overlooked(a.session).length, 0);
});

const S = (o: Partial<ScrollInput> = {}): ScrollInput => ({ now: 10_000, enabled: true, y: 0.8, dwellMs: 200, blockDone: false, lastManualAt: 0, selecting: false, interacting: false, mediaPlaying: false, atEnd: false, resumeDelayMs: 2500, ...o });

test('auto-scroll moves only on evidence', () => {
  const run = (o: Partial<ScrollInput>) => {
    const a = new AutoScroll();
    a.decide(S(o));
    return a.decide(S({ ...o, now: 10_700 }));
  };
  assert.equal(run({}).move, true);
  for (const [o, why] of [[{ y: null }, 'lost'], [{ enabled: false }, 'off'], [{ y: 0.3 }, 'reading'], [{ dwellMs: 1500 }, 'reading'], [{ selecting: true }, 'selecting'], [{ interacting: true }, 'interacting'], [{ mediaPlaying: true }, 'media'], [{ lastManualAt: 9000 }, 'manual'], [{ atEnd: true }, 'end']] as const)
    assert.deepEqual(run(o), { move: false, why });
  const a = new AutoScroll();
  a.decide(S());
  assert.equal(a.decide(S({ now: 10_700 })).move, true);
  assert.equal(a.decide(S({ now: 10_750, y: null })).move, false);
  assert.equal(a.decide(S({ now: 10_800 })).move, false);
});

/** Features of a face that looks at a point of the screen, from the camera's side: image x runs the other way. */
const looking = (x: number, y: number, bias = 0, noise = 0) => {
  const d = 600, ax = Math.atan(((x - 0.5) * 1440 * 0.23) / d) + bias, ay = Math.atan((y * 900 * 0.23) / d) + bias;
  // Two thirds of the turn is the head's, the rest the eyes'.
  return [-0.4 * Math.sin(ax / 3) + rnd() * noise, 0.3 * Math.sin(ay / 3) + rnd() * noise, 0.25, (-ax * 2) / 3 + rnd() * noise, (ay * 2) / 3 + rnd() * noise, 0, 0, 106 / d];
};

test('without calibration, geometry gets directions right', () => {
  const at = (x: number, y: number) => geometry(looking(x, y), screen);
  assert.ok(at(0.9, 0.5).x - at(0.1, 0.5).x > 0.5, 'right is right');
  assert.ok(at(0.5, 0.9).y - at(0.5, 0.1).y > 0.5, 'down is down');
});

test('a rough estimate stays on the screen and tightens with clicks, measuring its own error', () => {
  const m = new RoughMap();
  let p = { x: 0, y: 0 };
  for (let i = 0; i < 200; i++) p = m.next(geometry(looking(0.5 + 0.3 * Math.sin(i / 9), 0.5 + 0.35 * Math.cos(i / 13), 0.2, 0.01), screen), 50);
  assert.ok(p.x > 0 && p.x < 1 && p.y > 0 && p.y < 1);
  assert.equal(m.errorPx, null, 'no error is claimed before it was measured');
  for (let i = 0; i < 12; i++) {
    const x = 0.15 + 0.07 * ((i * 5) % 11), y = 0.12 + 0.075 * ((i * 7) % 11);
    m.learn(geometry(looking(x, y, 0.2, 0.01), screen), { x, y }, screen);
  }
  assert.ok(m.errorPx! > 0 && m.errorPx! < 200, String(m.errorPx));
  p = m.next(geometry(looking(0.8, 0.2, 0.2), screen), 50);
  assert.ok(Math.hypot((p.x - 0.8) * 1440, (p.y - 0.2) * 900) < 200, JSON.stringify(p));
});

test('fixations are kept in page positions, in order, and add up to the tracked time', () => {
  const a = track(), targets = [T('a', 0), T('b', 200)];
  let t = 1000;
  for (const [x, y, n] of [[300, 60, 20], [600, 60, 30], [400, 260, 40]]) for (let i = 0; i < n; i++) a.sample({ t: (t += 50), face: true, x: x + rnd() * 12, y: y + rnd() * 12, confidence: 0.8 }, targets, { x: 0, y: 500 });
  const f = a.session.fixations!;
  assert.equal(f.length, 3, JSON.stringify(f));
  assert.ok(Math.abs(f[1].x - 600) < 25 && Math.abs(f[1].y - 560) < 25);
  assert.ok(f[0].at < f[1].at && f[1].at < f[2].at && f[2].ms > f[0].ms);
  const sum = f.reduce((n, x) => n + x.ms, 0);
  assert.ok(sum > a.session.trackedMs * 0.85 && sum <= a.session.trackedMs, `${sum} of ${a.session.trackedMs}`);
  assert.ok(spread(300) > spread(90), 'a larger error draws wider spots');
  assert.equal(fixationsOf({ heat: { cell: 48, width: 100, bins: { '1,2': 700 } } })[0].y, 120);
});

test('rough tracking never names overlooked passages', () => {
  const a = track(), targets = [T('a', 0), T('b', 200)];
  a.register([{ id: 'a', kind: 'paragraph', text: 'A', words: 60 }, { id: 'b', kind: 'paragraph', text: 'B', words: 60 }]);
  for (let t = 0; t < 20_000; t += 50) a.sample({ t: t + 1, face: true, x: 500, y: 50, confidence: 0.8 }, targets, { x: 0, y: 0 });
  assert.equal(overlooked(a.session).length, 1);
  a.session.rough = true;
  assert.equal(overlooked(a.session).length, 0);
});
