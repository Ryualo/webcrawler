import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { hashString } from '../../src/core/rng';
import { Director } from '../../src/director/director';
import type { Scene } from '../../src/director/anomalies';
import { emptyState, Memory } from '../../src/director/memory';
import { AdaptiveQuality } from '../../src/graphics/adaptive';
import { read } from '../../src/interact/stories';
import { parseSeed, SaveData, SaveStore } from '../../src/save/saves';

const feed = (q: AdaptiveQuality, ms: number, n: number, preset: 'low' | 'medium' | 'high' | 'ultra' = 'medium', auto = true, res = true) => {
  const out = [];
  let p = preset;
  for (let i = 0; i < n; i++) { const o = q.frame(ms, p, auto, res); if (o) { out.push(o); if (o.preset) p = o.preset; } }
  return out;
};

describe('adaptive quality', () => {
  it('leaves a smooth game alone', () => expect(feed(new AdaptiveQuality(), 16.7, 600)).toEqual([]));
  it('lowers resolution first and never below its floor', () => {
    const o = feed(new AdaptiveQuality(), 24, 600);
    expect(o.length).toBeGreaterThan(1);
    expect(o.every((x) => !x.preset)).toBe(true);
    expect(Math.min(...o.map((x) => x.scale))).toBeGreaterThanOrEqual(0.55);
  });
  it('steps the preset down when resolution is not enough, and stops at the lowest', () => {
    const o = feed(new AdaptiveQuality(), 90, 900, 'high');
    expect(o.filter((x) => x.preset).map((x) => x.preset)).toEqual(['medium', 'low']);
  });
  it('steps up after a long smooth spell, but not back to a preset that failed', () => {
    const q = new AdaptiveQuality();
    expect(feed(q, 16.6, 2200, 'medium').some((x) => x.preset === 'high')).toBe(true);
    const f = new AdaptiveQuality();
    feed(f, 90, 260, 'high');
    expect(feed(f, 12, 9000, 'medium').some((x) => x.preset === 'high')).toBe(false);
  });
  it('respects a fixed preset and a fixed resolution', () => expect(feed(new AdaptiveQuality(), 90, 900, 'high', false, false)).toEqual([]));
  it('ignores single hitches', () => {
    const q = new AdaptiveQuality();
    for (let i = 0; i < 600; i++) expect(q.frame(i % 45 === 0 ? 180 : 16.7, 'medium', true, true)).toBeNull();
  });
});

describe('director', () => {
  const scene = { x: 0, z: 0, fx: 0, fz: 1, biome: 0, interior: null, chunks: { get: () => undefined, each() {}, megas: new Map(), refresh() {}, gen: { classify: () => ({ biome: 0 }), isHub: () => false } }, hidden: () => true, unseen: () => true, echo() {}, shiftTime() {} } as unknown as Scene;
  it('does nothing to someone who has seen nothing', () => {
    const m = new Memory(emptyState());
    const d = new Director(m, 5, 'restless');
    for (let i = 0; i < 600; i++) { m.s.stats.play += 0.1; d.tick(0.5, scene); }
    expect(d.level).toBe(0);
    expect(m.s.anomalies).toEqual([]);
  });
  const traveller = () => {
    const s = emptyState();
    s.stats.play = 2400;
    for (let i = 0; i < 80; i++) s.chunks[`${i % 9},${Math.floor(i / 9)}`] = { n: 1 + (i % 2), t: 20, first: i, last: i };
    for (let i = 0; i < 30; i++) s.trees[`${20 + i},3#1`] = { cx: 5 + (i % 5), cz: 3, i, species: 0, t: 4, at: 10 };
    return new Memory(s);
  };
  it('grows bolder with familiarity, within the chosen temper', () => {
    const reach = (t: 'faint' | 'natural' | 'restless') => { let top = 0; for (let seed = 0; seed < 12; seed++) { const d = new Director(traveller(), seed, t); for (let i = 0; i < 200; i++) d.tick(1, scene); top = Math.max(top, d.level); } return top; };
    expect(reach('faint')).toBe(2);
    expect(reach('natural')).toBeGreaterThanOrEqual(3);
    expect(reach('restless')).toBe(4);
  });
  it('has quiet sessions', () => {
    const kinds = new Set(Array.from({ length: 60 }, (_, i) => new Director(traveller(), i * 7919, 'natural').session));
    expect(kinds).toEqual(new Set(['quiet', 'even', 'uneasy']));
  });
  it('builds every change from something in the history, and records it', () => {
    const m = traveller(), d = new Director(m, 3, 'natural');
    const a = d.attempt(scene, 'tree')!;
    expect(m.s.trees[a.source]).toBeDefined();
    expect(m.s.mods[`${a.cx},${a.cz}`]).toHaveLength(1);
    expect(m.s.anomalies).toHaveLength(1);
  });
  it('gives a displaced object something else to say', () => {
    const m = new Memory(emptyState());
    const o = { id: 'a', kind: 'bench' as const, x: 0, y: 0, z: 0, yaw: 0, seed: 11 };
    const texts = Array.from({ length: 12 }, (_, i) => read({ ...o, origin: 'b' }, m, i).text);
    expect(texts.some((t) => /remember|before|You know/.test(t))).toBe(true);
  });
  it('forgets the oldest impressions rather than growing for ever', () => {
    const m = new Memory(emptyState());
    for (let i = 0; i < 2000; i++) { m.s.stats.play = i; m.sawObject('o' + i, { kind: 'note', seed: i, cx: 0, cz: 0 }); }
    m.prune();
    expect(Object.keys(m.s.objects)).toHaveLength(500);
    expect(m.s.objects.o1999).toBeDefined();
  });
});

describe('saves', () => {
  const make = (id: string, updated: number): SaveData => ({ version: 1, id, seed: 1, seedText: id, created: 1, updated, play: 0, place: '', found: 0, places: 0, temper: 'natural', timeFlows: true, time: 12, player: { x: 1, y: 2, z: 3, yaw: 0, pitch: 0 }, interior: null, state: emptyState() });
  it('stores, lists newest first, overwrites only its own slot, deletes', async () => {
    const db = new SaveStore();
    expect(await db.open()).toBe(true);
    await db.put(make('a', 1)); await db.put(make('b', 5)); await db.put({ ...make('a', 9), play: 77 });
    expect((await db.list()).map((s) => s.id)).toEqual(['a', 'b']);
    expect((await db.get('a'))!.play).toBe(77);
    expect((await db.get('b'))!.player.z).toBe(3);
    await db.remove('a');
    expect((await db.list()).map((s) => s.id)).toEqual(['b']);
    expect(await db.get('a')).toBeNull();
  });
  it('ignores saves from another version', async () => {
    const db = new SaveStore();
    await db.open();
    await db.put({ ...make('old', 1), version: 99 });
    expect(await db.get('old')).toBeNull();
    expect((await db.list()).some((s) => s.id === 'old')).toBe(false);
  });
  it('reads any text as a seed', () => {
    expect(parseSeed('42', hashString)).toBe(42);
    expect(parseSeed('hello', hashString)).toBe(parseSeed(' hello ', hashString));
    expect(parseSeed('hello', hashString)).not.toBe(parseSeed('Hello', hashString));
  });
});
