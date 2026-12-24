import { describe, expect, it } from 'vitest';
import { Bucket, ConnectionLimits } from '../../server/security/bucket';
import { cleanName, parseClientMessage } from '../../server/security/validate';
import { randomCode, randomToken, sameHash, sha256 } from '../../server/security/tokens';
import { iceServers } from '../../server/signaling/ice';
import { isCode, normalizeCode } from '../../shared/protocol';
import { type EnvState, SLOT, anomalyActive, clockSeconds, clockTick, lampLevel, soundsInSlot } from '../../shared/timeline';
import { decodeMuLaw, encodeMuLaw } from '../../src/voice/mulaw';

const env: EnvState = {
  seed: 12345, startedAt: 0,
  stages: [{ stage: 'early', at: 0 }, { stage: 'middle', at: 60_000 }, { stage: 'late', at: 120_000 }, { stage: 'final', at: 240_000 }],
  anomalies: [{ id: 'clockReverse', at: 70_000 }],
};

describe('environment timeline', () => {
  it('is identical for two clients', () => {
    const copy = structuredClone(env);
    for (let t = 0; t < 300_000; t += 333) expect(lampLevel(env, t)).toBe(lampLevel(copy, t));
    for (let s = 0; s < 75; s++) expect(soundsInSlot(env, s)).toEqual(soundsInSlot(copy, s));
  });
  it('flickers more as the match goes on', () => {
    const dips = (a: number, b: number) => {
      let n = 0;
      for (let t = a; t < b; t += 20) if (lampLevel(env, t) < 0.6) n++;
      return n / (b - a);
    };
    expect(dips(0, 60_000)).toBeLessThan(dips(121_000, 239_000));
  });
  it('goes dark when something changes, and recovers', () => {
    expect(lampLevel(env, 70_000)).toBeLessThan(0.05);
    expect(lampLevel(env, 72_000)).toBeGreaterThan(0.2);
    expect(anomalyActive(env, 'clockReverse', 69_999)).toBe(false);
    expect(anomalyActive(env, 'clockReverse', 70_001)).toBe(true);
  });
  it('keeps the lamp readable outside of blackouts and flickers', () => {
    let dark = 0;
    for (let t = 0; t < 300_000; t += 50) if (lampLevel(env, t) < 0.2) dark++;
    expect(dark / 6_000).toBeLessThan(0.03);
  });
  it('places sounds inside their slot', () => {
    for (let s = 0; s < 200; s++) for (const e of soundsInSlot(env, s)) expect(Math.floor(e.at / SLOT)).toBe(s);
  });
  it('runs the clock forward, then back', () => {
    expect(clockSeconds(env, 60_000)).toBe(60);
    expect(clockSeconds(env, 75_000)).toBe(65);
    expect(clockTick(null, 5)).toEqual({ at: 5_000, gain: 1 });
  });
});

describe('room codes and tokens', () => {
  it('generates readable, valid codes', () => {
    for (let i = 0; i < 200; i++) expect(isCode(randomCode())).toBe(true);
    expect(normalizeCode(' ab-c 2 34x9')).toBe('ABC234');
    expect(isCode('ABC10O')).toBe(false);
  });
  it('hashes and compares tokens', async () => {
    const t = randomToken();
    expect(t.length).toBeGreaterThan(40);
    expect(sameHash(await sha256(t), await sha256(t))).toBe(true);
    expect(sameHash(await sha256(t), await sha256(t + 'x'))).toBe(false);
  });
});

describe('message validation', () => {
  const p = (o: unknown) => parseClientMessage(JSON.stringify(o));
  it('accepts known shapes and strips unknown fields', () => {
    expect(p({ t: 'act', action: 'face', turnNo: 3, id: 'x', winner: 0 })).toEqual({ t: 'act', action: 'face', turnNo: 3, id: 'x' });
    expect(p({ t: 'pose', yaw: 99, pitch: -99 })).toEqual({ t: 'pose', yaw: 2.2, pitch: -1.3 });
  });
  it.each([
    'nope', '[]', '{}', '{"t":"act","action":"win","turnNo":1,"id":"a"}', '{"t":"act","action":"face","turnNo":1.5,"id":"a"}',
    '{"t":"chat","text":"   "}', '{"t":"react","reaction":"constructor"}', '{"t":"appearance","appearance":{"body":"x"}}',
    '{"t":"signal","data":{"description":{"type":"offer","sdp":"v=0\\r\\nm=video 9 X\\r\\n"}}}', 'null',
  ])('rejects %s', (raw) => expect(parseClientMessage(raw)).toBeNull());
  it('strips spoofing characters and caps length', () => {
    expect(cleanName('  A\u202eB\u0000\u200bC  ')).toBe('A B C');
    expect(cleanName('')).toBe('Stranger');
    expect([...cleanName('x'.repeat(99))]).toHaveLength(16);
    expect((p({ t: 'chat', text: 'y'.repeat(5000) }) as { text: string }).text).toHaveLength(280);
  });
  it('rejects oversized messages', () => expect(parseClientMessage(JSON.stringify({ t: 'chat', text: 'z'.repeat(20_000) }))).toBeNull());
});

describe('rate limits', () => {
  it('refills over time', () => {
    const b = new Bucket(2, 1, 0);
    expect([b.take(0), b.take(0), b.take(0), b.take(1_000), b.take(1_000)]).toEqual([true, true, false, true, false]);
  });
  it('flags a flood', () => {
    const l = new ConnectionLimits();
    for (let i = 0; i < 500; i++) l.allow('chat', 0);
    expect(l.flooding).toBe(true);
  });
});

describe('ICE configuration', () => {
  const base = {} as Parameters<typeof iceServers>[0];
  it('offers STUN alone by default', async () => {
    const s = await iceServers(base, 'p');
    expect(s).toHaveLength(1);
    expect(s[0].credential).toBeUndefined();
  });
  it('signs short-lived coturn credentials', async () => {
    const s = await iceServers({ ...base, TURN_URLS: 'turn:t.example:3478, turns:t.example:5349', TURN_SECRET: 'k' }, 'ABC234-0');
    expect(s[1].urls).toEqual(['turn:t.example:3478', 'turns:t.example:5349']);
    const { createHmac } = await import('node:crypto');
    expect(s[1].credential).toBe(createHmac('sha1', 'k').update(s[1].username!).digest('base64'));
    expect(Number(s[1].username!.split(':')[0])).toBeGreaterThan(Date.now() / 1000 + 3600);
  });
});

describe('relay codec', () => {
  it('round-trips audio closely', () => {
    const x = Float32Array.from({ length: 640 }, (_, i) => Math.sin(i / 9) * 0.6);
    const y = decodeMuLaw(encodeMuLaw(x));
    const err = Math.sqrt(x.reduce((a, v, i) => a + (v - y[i]) ** 2, 0) / x.length);
    expect(err).toBeLessThan(0.02);
  });
});
