import { create } from 'zustand';
import type { Temper } from '../director/director';
import type { FoundMemory, PlaceMemory } from '../director/memory';
import type { Capabilities } from '../graphics/capabilities';
import type { PresetName } from '../graphics/presets';
import type { Reading } from '../interact/stories';
import type { SaveMeta } from '../save/saves';
import { loadSettings, Settings } from './settings';

export type Screen = 'boot' | 'unsupported' | 'menu' | 'loading' | 'playing' | 'paused' | 'ended';
export type Panel = 'none' | 'world' | 'audio' | 'settings' | 'credits';

export interface Perf {
  fps: number; ms: number; worst: number; preset: PresetName; width: number; height: number; scale: number;
  calls: number; triangles: number; geometries: number; textures: number; chunks: number; pending: number; heap: number; workers: boolean; level: string;
}
export interface UIState {
  screen: Screen;
  panel: Panel;
  error: string;
  progress: number;
  settings: Settings;
  caps: Capabilities | null;
  preset: PresetName;
  saves: SaveMeta[];
  persistent: boolean;
  /** The world shown behind the menu, which ENTER WORLD will open. */
  next: { seedText: string; temper: Temper; timeFlows: boolean };
  fade: boolean;
  locked: boolean;
  fallback: boolean;
  clock: string;
  region: string;
  regionAt: number;
  prompt: { verb: string; title: string } | null;
  notice: { id: number; label: string; text: string } | null;
  reading: Reading | null;
  seated: boolean;
  journal: { places: PlaceMemory[]; found: FoundMemory[]; play: number; distance: number; region: string } | null;
  hint: string;
  perf: Perf | null;
  contextLost: boolean;
  saved: number;
}

export const useStore = create<UIState>(() => ({
  screen: 'boot', panel: 'none', error: '', progress: 0, settings: loadSettings(), caps: null, preset: 'medium', saves: [], persistent: true,
  next: { seedText: '', temper: 'natural', timeFlows: true }, fade: true, locked: false, fallback: false, clock: '', region: '', regionAt: 0, prompt: null, notice: null, reading: null,
  seated: false, journal: null, hint: '', perf: null, contextLost: false, saved: 0,
}));
export const set = useStore.setState;
export const get = useStore.getState;
