export type ProfileName = 'low' | 'balanced' | 'high';
export type QualityMode = 'auto' | ProfileName;

export interface QualityProfile {
  name: ProfileName;
  /** Limits on device pixels per CSS pixel. */
  maxPixelRatio: number;
  minPixelRatio: number;
  antialias: boolean;
  textureSize: number;
  anisotropy: number;
  shadows: boolean;
  shadowMapSize: number;
  /** Buildings within this distance get windows and parapets; beyond it, plain volumes. */
  detailDistance: number;
  drawDistance: number;
  maxBuildings: number;
  /** Lamps lit at once near the visitor. */
  lamps: number;
  furniture: boolean;
  windowFrames: boolean;
  ambientOcclusion: boolean;
  trees: number;
  workers: number;
  /** Frame rate ceiling. */
  maxFps: number;
  /** Cesium terrain and imagery error tolerance, in pixels: higher is coarser. */
  globeError: number;
  globeTileCache: number;
  /** Free the globe's GPU memory while a building is open. */
  releaseGlobe: boolean;
}

export const PROFILES: Record<ProfileName, QualityProfile> = {
  low: {
    name: 'low', maxPixelRatio: 1, minPixelRatio: 0.6, antialias: false, textureSize: 0, anisotropy: 1, shadows: false, shadowMapSize: 0, detailDistance: 60, drawDistance: 320,
    maxBuildings: 120, lamps: 0, furniture: true, windowFrames: false, ambientOcclusion: false, trees: 60, workers: 1, maxFps: 30, globeError: 4, globeTileCache: 40, releaseGlobe: true,
  },
  balanced: {
    name: 'balanced', maxPixelRatio: 1.5, minPixelRatio: 0.75, antialias: true, textureSize: 256, anisotropy: 4, shadows: true, shadowMapSize: 1024, detailDistance: 180, drawDistance: 800,
    maxBuildings: 600, lamps: 2, furniture: true, windowFrames: true, ambientOcclusion: false, trees: 500, workers: 2, maxFps: 60, globeError: 2, globeTileCache: 100, releaseGlobe: false,
  },
  high: {
    name: 'high', maxPixelRatio: 2, minPixelRatio: 1, antialias: true, textureSize: 512, anisotropy: 8, shadows: true, shadowMapSize: 2048, detailDistance: 420, drawDistance: 1800,
    maxBuildings: 2000, lamps: 4, furniture: true, windowFrames: true, ambientOcclusion: true, trees: 3000, workers: 3, maxFps: 120, globeError: 1.4, globeTileCache: 200, releaseGlobe: false,
  },
};

const ORDER: ProfileName[] = ['low', 'balanced', 'high'];

export interface DeviceHints {
  webgl: boolean;
  /** Unmasked renderer string, when the browser gives one. */
  renderer: string;
  maxTextureSize: number;
  cores: number;
  /** GB, rounded by the browser; absent on Safari and Firefox. */
  memory?: number;
  touch: boolean;
  /** CSS pixels on the long side. */
  screen: number;
  saveData: boolean;
}

/**
 * Starting profile from what the browser reveals. Screen size is deliberately not a sign of
 * power: a big tablet can have a weak GPU. The frame-time monitor corrects wrong guesses.
 */
export function guessProfile(d: DeviceHints): ProfileName {
  if (!d.webgl) return 'low';
  const r = d.renderer.toLowerCase();
  if (/swiftshader|llvmpipe|software|basic render|microsoft basic/.test(r)) return 'low';
  if (d.saveData || (d.memory !== undefined && d.memory <= 2) || d.cores <= 2 || d.maxTextureSize < 4096) return 'low';
  if (/mali-4|mali-t[67]|mali-g3|mali-g5[12]|adreno.{0,6} [2345]\d\d|powervr|videocore|gma |hd graphics [2345]\d{3}|hd graphics$/.test(r)) return 'low';
  if (d.touch) return d.memory !== undefined && d.memory < 4 ? 'low' : 'balanced';
  if (/apple m\d|apple gpu|rtx|radeon rx|radeon pro|geforce gtx 1[06]|arc a\d/.test(r)) return 'high';
  return 'balanced';
}

export function readDeviceHints(): DeviceHints {
  const hints: DeviceHints = {
    webgl: false, renderer: '', maxTextureSize: 0, cores: navigator.hardwareConcurrency || 4,
    memory: (navigator as { deviceMemory?: number }).deviceMemory, touch: matchMedia('(pointer: coarse)').matches,
    screen: Math.max(screen.width, screen.height), saveData: (navigator as { connection?: { saveData?: boolean } }).connection?.saveData === true,
  };
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (gl) {
      hints.webgl = true;
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      hints.renderer = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
      hints.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
      gl.getExtension('WEBGL_lose_context')?.loseContext(); // give the probe's context back
    }
  } catch {
    // Blocked or missing WebGL: the 2D interface takes over.
  }
  return hints;
}

export interface QualityState {
  mode: QualityMode;
  profile: QualityProfile;
  /** Current pixel ratio, after adapting to frame times. */
  pixelRatio: number;
  fps: number | null;
}

type Listener = (state: QualityState, change: 'profile' | 'resolution') => void;

/**
 * Chooses a profile, then keeps frame times on target: first by resolution, which is cheap
 * and reversible, and only then (in automatic mode) by changing profile.
 */
export class RenderingQualityManager {
  private state: QualityState;
  private readonly listeners = new Set<Listener>();
  private samples: number[] = [];
  private slow = 0;
  private fast = 0;
  private settleUntil = 0;
  /** Profiles that proved too slow here are not retried in this session. */
  private ceiling: ProfileName = 'high';

  constructor(
    private readonly guess: ProfileName,
    private readonly devicePixelRatio: () => number = () => window.devicePixelRatio || 1,
    mode: QualityMode = 'auto',
  ) {
    const profile = PROFILES[mode === 'auto' ? guess : mode];
    this.state = { mode, profile, pixelRatio: this.startRatio(profile), fps: null };
  }

  get current(): QualityState {
    return this.state;
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  setMode(mode: QualityMode): void {
    if (mode === this.state.mode) return;
    this.ceiling = 'high';
    this.apply(mode, mode === 'auto' ? this.guess : mode);
  }

  /** The window moved to another screen or was rotated. */
  refreshPixelRatio(): void {
    this.update({ pixelRatio: Math.min(this.state.pixelRatio, this.startRatio(this.state.profile)) }, 'resolution');
  }

  private startRatio(p: QualityProfile): number {
    return Math.max(p.minPixelRatio, Math.min(this.devicePixelRatio(), p.maxPixelRatio));
  }

  private apply(mode: QualityMode, name: ProfileName): void {
    const profile = PROFILES[name];
    this.samples = [];
    this.slow = this.fast = 0;
    this.settleUntil = 0;
    this.update({ mode, profile, pixelRatio: this.startRatio(profile) }, 'profile');
  }

  private update(change: Partial<QualityState>, kind: 'profile' | 'resolution'): void {
    this.state = { ...this.state, ...change };
    for (const l of this.listeners) l(this.state, kind);
  }

  /**
   * Feed the time between consecutive frames of continuous motion. Idle gaps and
   * loading hitches must not be reported, or they would look like a slow GPU.
   */
  frame(ms: number, now = performance.now()): void {
    if (ms <= 0 || ms > 1000 || now < this.settleUntil) return;
    this.samples.push(ms);
    if (this.samples.length < 45) return;
    const sorted = this.samples.sort((a, b) => a - b);
    const typical = sorted[Math.floor(sorted.length * 0.7)];
    this.samples = [];
    this.state = { ...this.state, fps: Math.round(1000 / typical) };
    const target = 1000 / Math.min(this.state.profile.maxFps, 60);
    if (typical > target * 1.45) {
      this.slow++;
      this.fast = 0;
    } else if (typical < target * 1.12) {
      this.fast++;
      this.slow = 0;
    } else this.slow = this.fast = 0;

    const { profile, pixelRatio, mode } = this.state;
    if (this.slow >= 2) {
      this.slow = 0;
      this.settleUntil = now + 1500;
      if (pixelRatio > profile.minPixelRatio + 0.01) {
        this.update({ pixelRatio: Math.max(profile.minPixelRatio, pixelRatio * 0.82) }, 'resolution');
      } else if (mode === 'auto' && profile.name !== 'low') {
        const lower = ORDER[ORDER.indexOf(profile.name) - 1];
        this.ceiling = lower;
        this.apply('auto', lower);
        this.settleUntil = now + 3000;
      }
    } else if (this.fast >= 5) {
      this.fast = 0;
      const full = this.startRatio(profile);
      if (pixelRatio < full - 0.01) {
        this.settleUntil = now + 1500;
        this.update({ pixelRatio: Math.min(full, pixelRatio * 1.12) }, 'resolution');
      } else if (mode === 'auto' && ORDER.indexOf(profile.name) < ORDER.indexOf(this.ceiling)) {
        this.apply('auto', ORDER[ORDER.indexOf(profile.name) + 1]);
        this.settleUntil = now + 3000;
      }
    }
  }
}
