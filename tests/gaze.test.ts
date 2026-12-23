/** Gaze maths on synthetic numbers. Real-camera accuracy cannot be tested here. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fit, OneEuro, predict, type CalSample, type Model } from '../src/gaze/calibration';
import { AttentionTracker, classify, expectedMs, hit, summarizeSession, type Target } from '../src/gaze/attention';
import { Coverage, missed, verdicts } from '../src/gaze/coverage';
import { Drift, geometry, RoughMap } from '../src/gaze/rough';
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

// ── What was missed ─────────────────────────────────────────────────────────

const para = (id: string, n: number, section: string) => ({ id, kind: 'paragraph' as const, text: `${section} number ${id} says that the harbour of ${section} was founded in 18${id.replace(/\D/g, '').padStart(2, '0')} because ships needed shelter there. ${'More words follow here. '.repeat((n - 20) / 4)}`, words: n, section: ['Harbours', section] });
/** A page of ten passages, 400 px each, read in an 800 px window at the given pace. */
const page = { title: 'Harbours', blocks: Array.from({ length: 10 }, (_, i) => para(`p${i}`, 100, `Part ${Math.floor(i / 2)}`)) };
const at = (top: number) => page.blocks.map((b, i) => ({ id: b.id, kind: b.kind, words: b.words, rect: { left: 200, right: 900, top: i * 400 - top, bottom: i * 400 + 390 - top } })).filter((b) => b.rect.bottom > 0 && b.rect.top < 800);
const V = { w: 1200, h: 800 }, shown = (top: number) => new Set(at(top).map((b) => b.id));
const stay = (c: Coverage, top: number, ms: number, gaze?: { x: number; y: number; errorPx: number }) => { for (let t = 0; t < ms; t += 500) c.tick(500, at(top), V, gaze); };
const need = expectedMs(page.blocks[0]);

test('reading at a normal pace misses nothing, and reading time adds up to the time spent', () => {
  const c = new Coverage();
  for (let top = 0; top <= 3200; top += 40) stay(c, top, need / 10);
  const r = missed(page, (id) => c.seen.get(id), shown(3200));
  assert.equal(r.passages, 0, JSON.stringify(r.sections.map((s) => s.blockIds)));
  const sum = [...c.seen.values()].reduce((n, s) => n + s.readMs, 0);
  assert.ok(Math.abs(sum - c.total) < 1, `${sum} of ${c.total}`);
});

test('what was scrolled past is missed, without a camera; what is ahead or on screen is not', () => {
  const c = new Coverage();
  stay(c, 0, need * 2.2);
  stay(c, 800, 1500); // passes p2 and p3
  stay(c, 1600, need * 2.2);
  const r = missed(page, (id) => c.seen.get(id), shown(1600));
  assert.deepEqual(r.sections.flatMap((s) => s.blockIds).sort(), ['p2', 'p3']);
  assert.equal(r.sections[0].section, 'Part 1');
  assert.ok(page.blocks.find((b) => b.id === r.sections[0].blockId)!.text.includes(r.sections[0].quote), 'quotes the page');
  assert.equal(r.ahead, 4);
  // Going back to it shows it as unread until it had its time.
  assert.equal(verdicts(page.blocks, (id) => c.seen.get(id), shown(800)).get('p2'), 'skipped');
  stay(c, 800, need * 2.2);
  assert.equal(missed(page, (id) => c.seen.get(id), new Set()).sections.flatMap((s) => s.blockIds).includes('p2'), false);
});

test('jumping ahead lists what was never on screen, and "I know this" removes it', () => {
  const c = new Coverage();
  stay(c, 0, need * 2.2);
  stay(c, 3200, need);
  const r = missed(page, (id) => c.seen.get(id), shown(3200));
  assert.deepEqual(r.sections.flatMap((s) => s.blockIds).sort(), ['p2', 'p3', 'p4', 'p5', 'p6', 'p7']);
  assert.ok(r.sections.every((s) => s.shownMs === 0));
  assert.equal(missed(page, (id) => c.seen.get(id), shown(3200), new Set(['p2', 'p3'])).sections.length, 2);
});

test('gaze sharpens the result by no more than its error allows', () => {
  const sharp = new Coverage(), rough = new Coverage();
  stay(sharp, 0, need, { x: 500, y: 200, errorPx: 80 });
  stay(rough, 0, need, { x: 500, y: 200, errorPx: 400 });
  const s = (c: Coverage, id: string) => c.seen.get(id)!.readMs / need;
  assert.ok(s(sharp, 'p0') > 0.9 && s(sharp, 'p1') < 0.15, `${s(sharp, 'p0')} ${s(sharp, 'p1')}`);
  assert.ok(s(rough, 'p1') > 0.2, String(s(rough, 'p1')));
});

// ── Training ────────────────────────────────────────────────────────────────

/** An eye with a bend in it, as webcams see: the miss differs from corner to corner. */
const bent = (x: number, y: number, noise: number, shift = 0) => { const v = eye(x + shift + 0.05 * Math.sin(y * 5), y + shift + 0.05 * Math.sin(x * 6), noise); return v; };
const round = (pts: number[][], noise: number, shift = 0): CalSample[] => pts.flatMap(([x, y], point) => { const wobble = [rnd() * noise, rnd() * noise]; return Array.from({ length: 16 }, () => { const v = bent(x, y, noise / 2, shift); v[0] += wobble[0]; v[1] += wobble[1]; return { v, x, y, point }; }); });
const MAIN = [[0.5, 0.5], [0.06, 0.08], [0.94, 0.08], [0.94, 0.92], [0.06, 0.92], [0.5, 0.08], [0.94, 0.5], [0.5, 0.92], [0.06, 0.5], [0.28, 0.3], [0.72, 0.3], [0.72, 0.7], [0.28, 0.7]];
const MORE = [[0.5, 0.42], [0.17, 0.18], [0.83, 0.18], [0.83, 0.82], [0.17, 0.82], [0.38, 0.12], [0.62, 0.12], [0.94, 0.3], [0.94, 0.7], [0.62, 0.9], [0.38, 0.9], [0.06, 0.7], [0.06, 0.3]];
const spotsAll = [0.15, 0.35, 0.55, 0.75, 0.9].flatMap((x) => [0.15, 0.35, 0.55, 0.75, 0.9].map((y) => [x, y]));
const missOf = (at: (v: number[]) => { x: number; y: number }, shift = 0) => spotsAll.reduce((n, [x, y]) => { const p = at(bent(x, y, 0, shift)); return n + Math.hypot((p.x - x) * 1440, (p.y - y) * 900); }, 0) / spotsAll.length;

test('training again adds to the last round and is more exact than starting over', () => {
  let once = 0, twice = 0;
  for (let i = 0; i < 12; i++) {
    const a = fit(round(MAIN, 0.012), screen) as Model, more = round(MORE, 0.012), alone = fit(more, screen) as Model, b = fit(more, screen, a.samples) as Model;
    once += (missOf((v) => predict(a, v)) + missOf((v) => predict(alone, v))) / 2;
    twice += missOf((v) => predict(b, v));
  }
  assert.ok(twice < once * 0.9, `${Math.round(once / 12)} px once, ${Math.round(twice / 12)} px twice`);
  console.log(`# simulated training: ${Math.round(once / 12)} px after one round, ${Math.round(twice / 12)} px after two`);
});

test('an earlier round from another seat is dropped, and old rounds do not pile up', () => {
  const a = fit(round(MAIN, 0.004, 0.5), screen) as Model, b = fit(round(MORE, 0.004), screen, a.samples) as Model;
  assert.equal(b.report.points, 13);
  let m = b;
  for (let i = 0; i < 6; i++) m = fit(round(i % 2 ? MORE : MAIN, 0.004), screen, m.samples) as Model;
  assert.ok(new Set(m.samples!.map((x) => x.point)).size <= 52);
});

test('clicks correct a calibrated map where they were made, and measure its error', () => {
  const m = fit(round(MAIN, 0.004), screen) as Model, d = new Drift(), moved = 0.06;
  const before = missOf((v) => predict(m, v), moved);
  assert.equal(d.errorPx(screen), null);
  for (let i = 0; i < 30; i++) { const x = 0.1 + 0.08 * ((i * 7) % 11), y = 0.1 + 0.08 * ((i * 4) % 11); d.learn(predict(m, bent(x, y, 0.002, moved)), { x, y }); }
  const after = missOf((v) => d.fix(predict(m, v)), moved);
  assert.ok(after < before * 0.5, `${Math.round(before)} px before, ${Math.round(after)} px after`);
  assert.ok(d.errorPx(screen)! < before);
  console.log(`# simulated clicks after moving: ${Math.round(before)} px before, ${Math.round(after)} px after 30`);
});
