import { create } from 'zustand';
import type { Preset } from './settings';

export interface Quality {
  preset: Preset;
  dpr: number;
  shadows: number;
  dust: number;
  lightCone: boolean;
  post: boolean;
  msaa: number;
  bloom: boolean;
  normals: boolean;
  lod: 'low' | 'full';
  anisotropy: number;
  ownBody: boolean;
  detail: boolean;
}

export const PRESETS: Record<Preset, Quality> = {
  low: { preset: 'low', dpr: 0.85, shadows: 0, dust: 50, lightCone: false, post: false, msaa: 0, bloom: false, normals: false, lod: 'low', anisotropy: 1, ownBody: true, detail: false },
  medium: { preset: 'medium', dpr: 1.25, shadows: 1024, dust: 180, lightCone: true, post: false, msaa: 0, bloom: false, normals: true, lod: 'full', anisotropy: 4, ownBody: true, detail: true },
  high: { preset: 'high', dpr: 1.6, shadows: 2048, dust: 420, lightCone: true, post: true, msaa: 2, bloom: true, normals: true, lod: 'full', anisotropy: 8, ownBody: true, detail: true },
  ultra: { preset: 'ultra', dpr: 2, shadows: 4096, dust: 800, lightCone: true, post: true, msaa: 4, bloom: true, normals: true, lod: 'full', anisotropy: 16, ownBody: true, detail: true },
};
export const ORDER: Preset[] = ['low', 'medium', 'high', 'ultra'];

export const isTouch = () => typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

export type WebGLSupport = { ok: true; renderer: string } | { ok: false };

let probed: WebGLSupport | null = null;
export function probeWebGL(): WebGLSupport {
  if (probed) return probed;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return (probed = { ok: false });
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return (probed = { ok: true, renderer });
  } catch {
    return (probed = { ok: false });
  }
}

/** A cautious first guess. The adaptive controller corrects it from real frame times. */
export function detectPreset(): Preset {
  const p = probeWebGL();
  const r = p.ok ? p.renderer.toLowerCase() : '';
  const cores = navigator.hardwareConcurrency || 4;
  const memory = (navigator as { deviceMemory?: number }).deviceMemory ?? 8;
  if (/swiftshader|llvmpipe|software|basic render/.test(r)) return 'low';
  if (isTouch()) return cores >= 6 && memory >= 6 && !/adreno \(tm\) [3-5]|mali-[gt][3-6]\d\b|powervr/.test(r) ? 'medium' : 'low';
  if (memory <= 4 || cores <= 2) return 'low';
  if (/nvidia|geforce|rtx|radeon (rx|pro)|apple m\d|arc/.test(r)) return 'high';
  return 'medium';
}

/** Automatic mode's current choice. Only ever steps down within a session. */
export const useAuto = create<{ preset: Preset; stepDown: () => boolean }>((set, get) => ({
  preset: typeof document === 'undefined' ? 'medium' : detectPreset(),
  stepDown: () => {
    const i = ORDER.indexOf(get().preset);
    if (i === 0) return false;
    set({ preset: ORDER[i - 1] });
    return true;
  },
}));
