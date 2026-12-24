import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type Preset = 'low' | 'medium' | 'high' | 'ultra';
export type VoiceMode = 'ptt' | 'open';

export interface Settings {
  graphics: 'auto' | Preset;
  master: number;
  music: number;
  effects: number;
  voice: number;
  muted: boolean;
  voiceEnabled: boolean;
  voiceMode: VoiceMode;
  spatial: boolean;
  reverb: boolean;
  micId: string;
  mouse: number;
  touch: number;
  invertY: boolean;
  pttKey: string;
  reducedMotion: boolean;
  cameraEffects: boolean;
  distortion: boolean;
  subtitles: boolean;
  highContrast: boolean;
}

export const DEFAULTS: Settings = {
  graphics: 'auto',
  master: 0.85, music: 0.7, effects: 0.85, voice: 1, muted: false,
  voiceEnabled: true, voiceMode: 'ptt', spatial: true, reverb: true, micId: '',
  mouse: 1, touch: 1, invertY: false, pttKey: 'KeyV',
  reducedMotion: typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches,
  cameraEffects: true, distortion: true, subtitles: false,
  highContrast: typeof matchMedia !== 'undefined' && matchMedia('(prefers-contrast: more)').matches,
};

export const useSettings = create<Settings & { set: (s: Partial<Settings>) => void; reset: () => void }>()(
  persist((set) => ({ ...DEFAULTS, set: (s) => set(s), reset: () => set(DEFAULTS) }), {
    name: 'last-chamber.settings',
    version: 1,
    partialize: ({ set: _s, reset: _r, ...rest }) => rest,
  }),
);
export const settings = () => useSettings.getState();
