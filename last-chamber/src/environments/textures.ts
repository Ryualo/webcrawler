import { useLoader, useThree } from '@react-three/fiber';
import { useMemo } from 'react';
import * as THREE from 'three';
import { useQuality } from '../hooks/useQuality';
import { patient } from './patient';

export interface TexOptions {
  srgb?: boolean;
  repeat?: [number, number];
  flipY?: boolean;
}

/** Loads (and caches) textures from /textures. The cache owns them; components never dispose shared maps. */
export function useTex(names: string[], opts: TexOptions[] = []): THREE.Texture[] {
  const { anisotropy } = useQuality();
  const max = useThree((s) => s.gl.capabilities.getMaxAnisotropy());
  const list = useLoader(THREE.TextureLoader, names.map((n) => (n.startsWith('/') ? n : `/textures/${n}.webp`)), patient);
  return useMemo(() => {
    list.forEach((t, i) => {
      const o = opts[i] ?? {};
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.colorSpace = o.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      if (o.repeat) t.repeat.set(...o.repeat);
      if (o.flipY !== undefined) t.flipY = o.flipY;
      t.anisotropy = Math.min(anisotropy, max);
      t.needsUpdate = true;
    });
    return list;
    // Options are literals at every call site.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, anisotropy, max]);
}

/** A texture drawn once with 2D canvas: signs, photographs, the clock face. */
export function canvasTexture(w: number, h: number, draw: (c: CanvasRenderingContext2D, w: number, h: number) => void) {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const c = cv.getContext('2d')!;
  draw(c, w, h);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Deterministic noise for drawn textures, so both players see the same scratches. */
export function lcg(seed: number) {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1_664_525) + 1_013_904_223) >>> 0) / 4_294_967_296;
}
