import * as THREE from 'three';
import { clamp01, damp, lerp, smoothstep } from '../core/math';
import { Biome, BIOME_COUNT, Theme } from '../core/types';

type C3 = [number, number, number];
interface Key { zenith: C3; horizon: C3; sun: C3; glow: C3; up: C3; side: C3; down: C3; cloudLit: C3; cloudDark: C3; exposure: number }

/** Colour script by sun elevation. Linear values. */
const KEYS: [number, Key][] = [
  [-0.3, { zenith: [0.012, 0.022, 0.052], horizon: [0.045, 0.072, 0.12], sun: [0.16, 0.23, 0.36], glow: [0.03, 0.045, 0.075], up: [0.055, 0.085, 0.145], side: [0.03, 0.045, 0.075], down: [0.02, 0.026, 0.036], cloudLit: [0.055, 0.08, 0.125], cloudDark: [0.018, 0.027, 0.048], exposure: 2.1 }],
  [-0.06, { zenith: [0.05, 0.085, 0.19], horizon: [0.36, 0.25, 0.29], sun: [0.35, 0.16, 0.14], glow: [0.5, 0.2, 0.13], up: [0.16, 0.19, 0.3], side: [0.17, 0.13, 0.15], down: [0.06, 0.052, 0.056], cloudLit: [0.55, 0.28, 0.27], cloudDark: [0.1, 0.095, 0.15], exposure: 1.45 }],
  [0.06, { zenith: [0.13, 0.21, 0.39], horizon: [0.8, 0.52, 0.36], sun: [2.6, 1.2, 0.5], glow: [1.05, 0.48, 0.18], up: [0.3, 0.33, 0.43], side: [0.3, 0.22, 0.17], down: [0.13, 0.1, 0.075], cloudLit: [1.2, 0.72, 0.48], cloudDark: [0.3, 0.26, 0.31], exposure: 0.98 }],
  [0.24, { zenith: [0.15, 0.27, 0.47], horizon: [0.76, 0.66, 0.53], sun: [3.2, 2.12, 1.2], glow: [0.66, 0.42, 0.22], up: [0.38, 0.45, 0.55], side: [0.27, 0.25, 0.22], down: [0.18, 0.15, 0.11], cloudLit: [1.25, 1.02, 0.8], cloudDark: [0.42, 0.42, 0.46], exposure: 0.82 }],
  [0.65, { zenith: [0.14, 0.3, 0.56], horizon: [0.62, 0.7, 0.74], sun: [3.2, 2.75, 2.15], glow: [0.35, 0.31, 0.24], up: [0.43, 0.53, 0.66], side: [0.25, 0.27, 0.28], down: [0.19, 0.17, 0.13], cloudLit: [1.25, 1.2, 1.12], cloudDark: [0.5, 0.54, 0.6], exposure: 0.7 }],
];

export interface Mood {
  fogDensity: number;
  fogFalloff: number;
  fogBase: number;
  haze: number;
  cloud: number;
  tint: C3; // on fog and horizon
  sunScale: number;
  leaves: number;
  dust: number;
  wind: number;
  ripple: number;
  lift: C3;
  gain: C3;
  sat: number;
}

const MOODS: Mood[] = [
  // Gardens: warm, soft, still.
  { fogDensity: 0.0038, fogFalloff: 0.055, fogBase: 0, haze: 0.00052, cloud: 0.4, tint: [1.05, 0.97, 0.9], sunScale: 1.05, leaves: 0.55, dust: 0.75, wind: 0.55, ripple: 0.55, lift: [0.012, 0.004, 0.012], gain: [1.05, 1.0, 0.94], sat: 1.12 },
  // Architecture: pale valley mist, cool shade.
  { fogDensity: 0.0072, fogFalloff: 0.07, fogBase: 4, haze: 0.0005, cloud: 0.48, tint: [0.98, 1.0, 1.02], sunScale: 1, leaves: 0.12, dust: 0.45, wind: 0.6, ripple: 0.8, lift: [0.004, 0.01, 0.018], gain: [1.03, 1.0, 0.96], sat: 0.98 },
  // Flooded: green-grey and close.
  { fogDensity: 0.0105, fogFalloff: 0.052, fogBase: 0, haze: 0.0008, cloud: 0.66, tint: [0.9, 1.0, 0.96], sunScale: 0.8, leaves: 0.04, dust: 0.3, wind: 0.35, ripple: 0.42, lift: [0.0, 0.014, 0.014], gain: [0.98, 1.02, 0.97], sat: 0.95 },
  // Fields: enormous, clear.
  { fogDensity: 0.0036, fogFalloff: 0.038, fogBase: 4, haze: 0.0004, cloud: 0.46, tint: [1.0, 1.0, 1.0], sunScale: 1.08, leaves: 0, dust: 0.6, wind: 1, ripple: 0.9, lift: [0.004, 0.006, 0.014], gain: [1.05, 1.01, 0.93], sat: 1.08 },
  // City: bleached.
  { fogDensity: 0.005, fogFalloff: 0.03, fogBase: 3, haze: 0.00062, cloud: 0.56, tint: [1.0, 0.985, 0.96], sunScale: 0.95, leaves: 0.05, dust: 0.4, wind: 0.5, ripple: 0.7, lift: [0.006, 0.01, 0.018], gain: [1.02, 1.0, 0.96], sat: 0.92 },
];

interface Indoor { up: C3; side: C3; down: C3; haze: C3; fog: number; pane: C3; exposure: number; lift: C3; gain: C3 }
const THEMES: Record<Theme, Indoor> = {
  library: { up: [0.07, 0.056, 0.042], side: [0.075, 0.055, 0.038], down: [0.05, 0.036, 0.024], haze: [0.13, 0.09, 0.055], fog: 0.0035, pane: [2.4, 1.75, 1.05], exposure: 1.35, lift: [0.014, 0.008, 0.004], gain: [1.06, 1.0, 0.9] },
  museum: { up: [0.2, 0.21, 0.22], side: [0.17, 0.17, 0.17], down: [0.15, 0.145, 0.135], haze: [0.4, 0.41, 0.42], fog: 0.003, pane: [1.9, 2.0, 2.1], exposure: 0.8, lift: [0.006, 0.01, 0.014], gain: [1.0, 1.0, 1.0] },
  hotel: { up: [0.075, 0.066, 0.055], side: [0.07, 0.055, 0.042], down: [0.05, 0.036, 0.028], haze: [0.12, 0.085, 0.055], fog: 0.0035, pane: [1.3, 1.6, 1.75], exposure: 1.4, lift: [0.01, 0.006, 0.01], gain: [1.06, 0.99, 0.92] },
  hall: { up: [0.066, 0.072, 0.08], side: [0.045, 0.048, 0.051], down: [0.032, 0.031, 0.029], haze: [0.13, 0.138, 0.14], fog: 0.0052, pane: [2.3, 2.3, 2.1], exposure: 1.2, lift: [0.002, 0.012, 0.018], gain: [1.04, 1.01, 0.95] },
  cistern: { up: [0.042, 0.045, 0.048], side: [0.05, 0.042, 0.036], down: [0.036, 0.031, 0.026], haze: [0.05, 0.045, 0.04], fog: 0.011, pane: [2.6, 2.75, 2.7], exposure: 1.7, lift: [0.004, 0.012, 0.016], gain: [1.05, 1.0, 0.92] },
  conservatory: { up: [0.24, 0.27, 0.26], side: [0.18, 0.19, 0.16], down: [0.12, 0.12, 0.09], haze: [0.5, 0.52, 0.45], fog: 0.0045, pane: [2.2, 2.25, 1.95], exposure: 0.98, lift: [0.004, 0.012, 0.008], gain: [1.04, 1.01, 0.94] },
  stairwell: { up: [0.07, 0.075, 0.083], side: [0.044, 0.044, 0.045], down: [0.03, 0.028, 0.026], haze: [0.115, 0.122, 0.13], fog: 0.006, pane: [2.6, 2.65, 2.6], exposure: 1.35, lift: [0.002, 0.01, 0.016], gain: [1.04, 1.0, 0.95] },
};

const mix3 = (a: C3, b: C3, t: number): C3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/** Uniform objects shared by reference between every material. */
export function createSharedUniforms() {
  const v3 = () => ({ value: new THREE.Vector3() });
  return {
    uTime: { value: 0 },
    uNoise: { value: null as THREE.Texture | null },
    uOriginMod: { value: new THREE.Vector2() },
    uWind: { value: new THREE.Vector4(0.8, 0.6, 0.5, 0) },
    uSunDir: { value: new THREE.Vector3(0.4, 0.5, 0.3).normalize() },
    uSunCol: v3(), uZenith: v3(), uHorizon: v3(), uGlow: v3(),
    uFog: { value: new THREE.Vector4() },
    uIndoor: { value: 0 },
    uAmbUp: v3(), uAmbDown: v3(), uAmbSide: v3(),
    uNight: { value: 0 },
    uPane: v3(),
    uCloudLit: v3(), uCloudDark: v3(),
    uCloud: { value: new THREE.Vector4(0.45, 0, 0, 0) },
    uShadow0: { value: null as THREE.Texture | null },
    uShadow1: { value: null as THREE.Texture | null },
    uShadowMat0: { value: new THREE.Matrix4() },
    uShadowMat1: { value: new THREE.Matrix4() },
    uShadowInfo: { value: new THREE.Vector4(0.05, 40, 0.1, 100) },
    uLightPos: { value: [] as THREE.Vector4[] },
    uLightCol: { value: [] as THREE.Vector4[] },
    uGround: { value: null as THREE.Texture | null },
    uGroundInfo: { value: new THREE.Vector4(0, 0, 2, 0) },
    uTexA: { value: null as THREE.Texture | null },
    uTexB: { value: null as THREE.Texture | null },
  };
}
export type Shared = ReturnType<typeof createSharedUniforms>;

/** Turns time of day, region and room into light. */
export class Environment {
  /** Hours, 0..24. */
  time = 16.6;
  readonly mood: Mood = { ...MOODS[0], tint: [...MOODS[0].tint], lift: [...MOODS[0].lift], gain: [...MOODS[0].gain] };
  exposure = 1;
  lift = new THREE.Vector3();
  gain = new THREE.Vector3(1, 1, 1);
  sat = 1;
  bloom = 0.5;
  night = 0;
  /** Added by the director when the world is ill at ease; barely perceptible. */
  strain = 0;
  sunElevation = 0;
  private indoorT = 0;
  private first = true;

  constructor(private u: Shared) {}

  snap() { this.first = true; }

  update(dt: number, weights: Float32Array, indoor: Theme | null, fogScale: number) {
    const { u, mood } = this;
    const k = this.first ? 1 : damp(0.6, dt);
    this.first = false;
    // Regional mood, eased so that borders are never felt as such.
    for (const key of ['fogDensity', 'fogFalloff', 'fogBase', 'haze', 'cloud', 'sunScale', 'leaves', 'dust', 'wind', 'ripple', 'sat'] as const) {
      let v = 0;
      for (let i = 0; i < BIOME_COUNT; i++) v += weights[i] * MOODS[i][key];
      mood[key] = lerp(mood[key], v, k);
    }
    for (const key of ['tint', 'lift', 'gain'] as const)
      for (let c = 0; c < 3; c++) {
        let v = 0;
        for (let i = 0; i < BIOME_COUNT; i++) v += weights[i] * MOODS[i][key][c];
        mood[key][c] = lerp(mood[key][c], v, k);
      }

    // The sun lingers low: mornings and evenings are long here.
    const h = this.time;
    const a = ((h - 6) / 12) * Math.PI;
    const raw = Math.sin(a);
    const el = raw > 0 ? 0.03 + 0.8 * raw ** 1.45 : raw * 0.5;
    this.sunElevation = el;
    const isNight = el < -0.07;
    const az = 0.55 + ((h - 12) / 12) * 2.0;
    const e = isNight ? 0.5 + 0.2 * raw : Math.max(el, 0.02);
    const dir = u.uSunDir.value;
    dir.set(Math.sin(az + (isNight ? 2.6 : 0)) * Math.cos(e), Math.sin(e), -Math.cos(az + (isNight ? 2.6 : 0)) * Math.cos(e)).normalize();

    let i = 0;
    while (i < KEYS.length - 2 && KEYS[i + 1][0] < el) i++;
    const t = clamp01((el - KEYS[i][0]) / (KEYS[i + 1][0] - KEYS[i][0]));
    const A = KEYS[i][1], B = KEYS[i + 1][1];
    const c = (n: Exclude<keyof Key, 'exposure'>) => mix3(A[n], B[n], t);
    this.night = 1 - smoothstep(-0.05, 0.1, el);

    const set = (v: THREE.Vector3, x: C3, s = 1, m?: C3) => v.set(x[0] * s * (m ? m[0] : 1), x[1] * s * (m ? m[1] : 1), x[2] * s * (m ? m[2] : 1));
    const overcast = clamp01((mood.cloud - 0.5) * 2.2);
    let horizon = c('horizon');
    // The more cloud, the more the horizon drains of colour.
    const g = horizon[0] * 0.3 + horizon[1] * 0.55 + horizon[2] * 0.15;
    horizon = mix3(horizon, [g, g, g], 0.18 + overcast * 0.4);

    u.uNight.value = this.night;
    this.indoorT = indoor ? 1 : 0;
    u.uIndoor.value = this.indoorT;
    const day = 1 - this.night * 0.86;
    if (indoor) {
      const q = THEMES[indoor];
      const d = 0.4 + 0.6 * day;
      set(u.uAmbUp.value, q.up, d); set(u.uAmbSide.value, q.side, d); set(u.uAmbDown.value, q.down, d);
      set(u.uHorizon.value, q.haze, d); set(u.uZenith.value, q.haze, d * 0.5);
      set(u.uSunCol.value, [0, 0, 0]); set(u.uGlow.value, [0, 0, 0]);
      u.uFog.value.set(0, 0.0001, 0, q.fog);
      const warm: C3 = el < 0.2 && el > -0.05 ? [1.15, 0.86, 0.62] : this.night > 0.5 ? [0.5, 0.75, 1.2] : [1, 1, 1];
      set(u.uPane.value, q.pane, day, warm);
    } else {
      set(u.uZenith.value, c('zenith')); set(u.uHorizon.value, horizon, 1, mood.tint); set(u.uGlow.value, c('glow'), 1 - overcast * 0.6);
      set(u.uSunCol.value, c('sun'), mood.sunScale * (1 - overcast * 0.45));
      set(u.uAmbUp.value, c('up'), 1 + overcast * 0.15); set(u.uAmbSide.value, c('side'), 1, mood.tint); set(u.uAmbDown.value, c('down'));
      const f = fogScale * (1 + this.night * 0.25 + this.strain * 0.35);
      u.uFog.value.set(mood.fogDensity * f, mood.fogFalloff, mood.fogBase, mood.haze * fogScale);
      set(u.uPane.value, [1.4, 1.4, 1.35], day);
    }
    set(u.uCloudLit.value, c('cloudLit')); set(u.uCloudDark.value, c('cloudDark'));
    const wt = u.uTime.value;
    u.uCloud.value.set(mood.cloud, wt * 0.00042, wt * 0.00021, this.night);
    u.uWind.value.set(0.82, 0.57, mood.wind * (indoor ? 0.1 : 1), 0);

    // Eyes take a moment to adjust, which also hides the change of light at thresholds.
    const q = indoor ? THEMES[indoor] : null;
    const ex = q ? q.exposure : lerp(A.exposure, B.exposure, t);
    const kk = k >= 1 ? 1 : damp(1.5, dt);
    this.exposure = lerp(this.exposure, ex, kk);
    const L = q ? q.lift : mood.lift, G = q ? q.gain : mood.gain;
    this.lift.lerp(new THREE.Vector3(...L), kk);
    this.gain.lerp(new THREE.Vector3(...G), kk);
    this.sat = lerp(this.sat, (q ? 1.02 : mood.sat) * (1 - this.strain * 0.18), kk);
    this.bloom = lerp(this.bloom, q ? 0.75 : 0.5 + this.night * 0.35, kk);
  }
}

export const biomeOf = (w: Float32Array): Biome => { let b = 0; for (let i = 1; i < BIOME_COUNT; i++) if (w[i] > w[b]) b = i; return b; };
