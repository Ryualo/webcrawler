import * as THREE from 'three';
import { Rng } from '../core/rng';
import type { WorkerPool } from '../world/workerPool';
import { LAYERS } from './textureGen';

function arrayTexture(size: number, anisotropy: number) {
  const t = new THREE.DataArrayTexture(new Uint8Array(size * size * 4 * LAYERS), size, size, LAYERS);
  t.format = THREE.RGBAFormat;
  t.type = THREE.UnsignedByteType;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

export async function loadSurfaceTextures(pool: WorkerPool, size: number, anisotropy: number, progress: (f: number) => void) {
  const a = arrayTexture(size, anisotropy), b = arrayTexture(size, anisotropy);
  let done = 0;
  await Promise.all(
    Array.from({ length: LAYERS }, async (_, i) => {
      const r = await pool.run({ k: 'texture', layer: i, size }, -10);
      (a.image.data as Uint8Array).set(r.a, i * size * size * 4);
      (b.image.data as Uint8Array).set(r.b, i * size * size * 4);
      progress(++done / LAYERS);
    }),
  );
  a.needsUpdate = b.needsUpdate = true;
  return { a, b };
}

export async function loadNoise(pool: WorkerPool) {
  const size = 256;
  const t = new THREE.DataTexture((await pool.run({ k: 'noise', size }, -20)) as Uint8Array<ArrayBuffer>, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** A spray of leaves. R: per-leaf brightness, G: hue shift, A: cutout. */
export function leafTexture(): THREE.Texture {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const rng = new Rng(77);
  const leaf = (x: number, y: number, r: number, a: number, k: number, h: number) => {
    g.save();
    g.translate(x, y);
    g.rotate(a);
    const col = `rgb(${k},${h},128)`;
    g.fillStyle = col;
    g.beginPath();
    // Five soft points.
    for (let i = 0; i <= 10; i++) {
      const t = (i / 10) * Math.PI * 2, q = r * (i % 2 ? 0.52 : 1) * (i === 5 ? 1.15 : 1);
      const px = Math.sin(t) * q * 0.86, py = -Math.cos(t) * q;
      if (i) g.lineTo(px, py);
      else g.moveTo(px, py);
    }
    g.fill();
    g.strokeStyle = `rgb(${Math.max(0, k - 45)},${h},128)`;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(0, r);
    g.lineTo(0, -r * 0.8);
    g.stroke();
    g.restore();
  };
  g.strokeStyle = 'rgb(60,128,128)';
  g.lineWidth = 2;
  for (let i = 0; i < 5; i++) {
    const a = rng.float(-1.1, 1.1);
    g.beginPath();
    g.moveTo(S / 2, S * 0.92);
    g.quadraticCurveTo(S / 2 + Math.sin(a) * 40, S * 0.6, S / 2 + Math.sin(a) * 95, S * 0.52 - Math.cos(a) * 70);
    g.stroke();
  }
  for (let i = 0; i < 74; i++) {
    const a = rng.float(0, 6.28), d = Math.sqrt(rng.next()) * 98;
    leaf(S / 2 + Math.cos(a) * d, S / 2 + Math.sin(a) * d * 0.92, rng.float(12, 20), rng.float(0, 6.28), Math.round(70 + (i / 74) * 130 + rng.float(-25, 25)), Math.round(rng.float(60, 200)));
  }
  // Bleed colour into transparent texels so that mipmaps do not darken the edges.
  const img = g.getImageData(0, 0, S, S);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] < 8) { d[i] = 120; d[i + 1] = 128; d[i + 2] = 128; }
  const t = new THREE.DataTexture(new Uint8Array(d.buffer as ArrayBuffer), S, S, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.flipY = false;
  t.needsUpdate = true;
  return t;
}
