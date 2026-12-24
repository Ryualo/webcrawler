import type { PresetName } from '../graphics/presets';

export interface Settings {
  graphics: 'auto' | PresetName;
  resolution: number;
  adaptive: boolean;
  fov: number;
  sensitivity: number;
  speed: number;
  headBob: boolean;
  master: number;
  ambient: number;
  notifications: boolean;
  clock: boolean;
  monitor: boolean;
}
export const DEFAULTS: Settings = {
  graphics: 'auto', resolution: 1, adaptive: true, fov: 72, sensitivity: 1, speed: 1, headBob: true, master: 0.8, ambient: 0.8, notifications: true, clock: true, monitor: false,
};
const KEY = 'infinite.settings';

export function loadSettings(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>;
    const out: Record<string, unknown> = { ...DEFAULTS };
    for (const [k, v] of Object.entries(DEFAULTS)) if (typeof raw[k] === typeof v) out[k] = raw[k];
    if (!['auto', 'low', 'medium', 'high', 'ultra'].includes(out.graphics as string)) out.graphics = 'auto';
    return out as unknown as Settings;
  } catch { return { ...DEFAULTS }; }
}
export function storeSettings(s: Settings) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode: settings last for this visit */ } }
