import { describe, expect, it, vi } from 'vitest';
import { guessProfile, PROFILES, RenderingQualityManager, type DeviceHints } from '@/quality/RenderingQualityManager';

const device = (d: Partial<DeviceHints>): DeviceHints => ({ webgl: true, renderer: 'ANGLE (Intel Iris Xe)', maxTextureSize: 16384, cores: 8, memory: 8, touch: false, screen: 1920, saveData: false, ...d });
/** Plays frames of one length and returns the clock. */
const play = (m: RenderingQualityManager, ms: number, frames: number, from = 0) => {
  let t = from;
  for (let i = 0; i < frames; i++) m.frame(ms, (t += ms));
  return t;
};

describe('first guess', () => {
  it('is low for software rendering, little memory, data saving and no WebGL', () => {
    for (const d of [{ renderer: 'Google SwiftShader' }, { memory: 2 }, { saveData: true }, { webgl: false }, { cores: 2 }]) expect(guessProfile(device(d))).toBe('low');
  });
  it('is high only for GPUs known to be fast', () => {
    expect(guessProfile(device({ renderer: 'NVIDIA GeForce RTX 4070' }))).toBe('high');
    expect(guessProfile(device({}))).toBe('balanced');
  });
  it('does not take a large screen for a fast GPU', () => {
    expect(guessProfile(device({ renderer: 'Mali-G52', touch: true, screen: 2800, memory: 4 }))).toBe('low');
    expect(guessProfile(device({ touch: true, screen: 2800, renderer: '' }))).toBe('balanced');
  });
});

describe('profiles', () => {
  it('get steadily heavier', () => {
    const [l, b, h] = [PROFILES.low, PROFILES.balanced, PROFILES.high];
    for (const k of ['maxPixelRatio', 'textureSize', 'detailDistance', 'drawDistance', 'maxBuildings', 'lamps', 'workers', 'maxFps', 'globeTileCache'] as const) {
      expect(l[k]).toBeLessThan(b[k]);
      expect(b[k]).toBeLessThan(h[k]);
    }
    expect([l.shadows, b.shadows, h.shadows]).toEqual([false, true, true]);
  });
});

describe('adapting', () => {
  it('drops resolution before it drops a profile', () => {
    const m = new RenderingQualityManager('high', () => 2);
    const seen: string[] = [];
    m.subscribe((s, change) => seen.push(`${change}:${s.profile.name}`));
    play(m, 60, 3000);
    expect(seen[0]).toBe('resolution:high');
    expect(m.current.profile.name).toBe('low');
    expect(m.current.pixelRatio).toBeGreaterThanOrEqual(PROFILES.low.minPixelRatio);
  });
  it('restores resolution when frames are quick again', () => {
    const m = new RenderingQualityManager('balanced', () => 1.5, 'balanced');
    const t = play(m, 40, 120);
    const lowered = m.current.pixelRatio;
    expect(lowered).toBeLessThan(1.5);
    play(m, 16, 2500, t);
    expect(m.current.pixelRatio).toBeGreaterThan(lowered);
  });
  it('does not climb back to a profile that proved too slow', () => {
    const m = new RenderingQualityManager('balanced', () => 1);
    const t = play(m, 80, 1500);
    expect(m.current.profile.name).toBe('low');
    play(m, 16, 6000, t);
    expect(m.current.profile.name).toBe('low');
  });
  it('climbs on a device that was underrated', () => {
    const m = new RenderingQualityManager('low', () => 1);
    play(m, 16, 6000);
    expect(m.current.profile.name).not.toBe('low');
  });
  it('leaves a profile the user picked alone', () => {
    const m = new RenderingQualityManager('high', () => 1, 'high');
    play(m, 90, 4000);
    expect(m.current.profile.name).toBe('high');
  });
  it('ignores pauses', () => {
    const m = new RenderingQualityManager('high', () => 2);
    for (let i = 0; i < 500; i++) m.frame(5000, i * 5000);
    expect(m.current).toMatchObject({ fps: null, pixelRatio: 2 });
  });
  it('switches at once and tells listeners once', () => {
    const m = new RenderingQualityManager('high', () => 3);
    const l = vi.fn();
    const stop = m.subscribe(l);
    m.setMode('low');
    m.setMode('low');
    expect(l).toHaveBeenCalledTimes(1);
    expect(m.current).toMatchObject({ mode: 'low', pixelRatio: 1 });
    stop();
    m.setMode('auto');
    expect(l).toHaveBeenCalledTimes(1);
    expect(m.current.profile.name).toBe('high');
  });
});
