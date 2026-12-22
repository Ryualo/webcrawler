/** Gaze maths on synthetic numbers. Real-camera accuracy cannot be tested here. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fit, OneEuro, predict, type CalSample, type Model } from '../src/gaze/calibration';
import { AttentionTracker, classify, hit, overlooked, summarizeSession, type Target } from '../src/gaze/attention';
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
