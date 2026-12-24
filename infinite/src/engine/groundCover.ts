import * as THREE from 'three';
import { Rng } from '../core/rng';
import { CHUNK, GRID, STEP } from '../core/types';
import type { Preset } from '../graphics/presets';
import type { ChunkManager } from '../world/chunkManager';
import type { Shared } from './environment';
import type { Materials } from './materials';

const BLADE_H = [0.3, 0.36, 0.5, 0.72, 0.24]; // gardens, architecture, flooded, fields, city

/** Heights and turf around the player as a texture. Grass blades and water depth both read it. */
export class GroundMap {
  private n = 96;
  private data = new Float32Array(this.n * this.n * 4);
  private tex = new THREE.DataTexture(this.data, this.n, this.n, THREE.RGBAFormat, THREE.FloatType);
  private gx = 1e9;
  private gz = 1e9;
  dirty = true;

  constructor(private u: Shared) {
    this.tex.magFilter = this.tex.minFilter = THREE.NearestFilter;
    u.uGround.value = this.tex;
  }

  update(px: number, pz: number, ox: number, oz: number, chunks: ChunkManager) {
    const gx = Math.round(px / STEP / 4) * 4, gz = Math.round(pz / STEP / 4) * 4;
    const { n, data } = this;
    if (gx !== this.gx || gz !== this.gz || this.dirty) {
      this.gx = gx;
      this.gz = gz;
      this.dirty = false;
      const x0 = gx - n / 2, z0 = gz - n / 2, side = GRID - 1;
      for (let j = 0; j < n; j++) {
        const wz = z0 + j, cz = Math.floor(wz / side), lz = wz - cz * side;
        for (let i = 0; i < n; ) {
          const wx = x0 + i, cx = Math.floor(wx / side);
          const c = chunks.get(cx, cz)?.data;
          for (let lx = wx - cx * side; lx < side && i < n; lx++, i++) {
            const k = (j * n + i) * 4;
            if (!c) { data[k] = -0.7; data[k + 1] = 0; data[k + 2] = 0; data[k + 3] = 0; continue; }
            const q = lz * GRID + lx, a = c.terrainA, w = q * 4;
            const g = a[w] / 255, m = a[w + 1] / 255, f = a[w + 2] / 255, ci = a[w + 3] / 255, o = Math.max(0, 1 - g - m - f - ci);
            data[k] = c.heights[q];
            data[k + 1] = c.terrainB[w] / 255;
            data[k + 2] = g * BLADE_H[0] + m * BLADE_H[1] + f * BLADE_H[2] + o * BLADE_H[3] + ci * BLADE_H[4];
            data[k + 3] = Math.round(g * 63) * 262144 + Math.round(m * 63) * 4096 + Math.round(f * 63) * 64 + Math.round(ci * 63);
          }
        }
      }
      this.tex.needsUpdate = true;
    }
    this.u.uGroundInfo.value.set((this.gx - n / 2) * STEP - ox, (this.gz - n / 2) * STEP - oz, STEP, n);
  }
  invalidate() { this.dirty = true; }
}

export class Grass {
  mesh: THREE.Mesh | null = null;

  build(m: Materials, p: Preset) {
    this.dispose();
    const g = new THREE.InstancedBufferGeometry();
    const pos: number[] = [], idx: number[] = [];
    const seg = p.grass > 10000 ? 2 : 1;
    for (let b = 0; b < 3; b++) {
      const base = pos.length / 3;
      for (let i = 0; i < seg; i++) pos.push(-1, i / seg, b, 1, i / seg, b);
      pos.push(0, 1, b);
      for (let i = 0; i < seg - 1; i++) { const k = base + i * 2; idx.push(k, k + 1, k + 2, k + 2, k + 1, k + 3); }
      const k = base + (seg - 1) * 2;
      idx.push(k, k + 1, k + 2);
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    const rng = new Rng(4), r = new Float32Array(p.grass * 4);
    for (let i = 0; i < r.length; i++) r[i] = rng.next();
    g.setAttribute('iRnd', new THREE.InstancedBufferAttribute(r, 4));
    g.instanceCount = p.grass;
    this.mesh = new THREE.Mesh(g, m.grass);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    m.own.uGrass.value.x = p.grassTile;
  }

  /** Centre the patch ahead of the viewer: nobody looks at the grass behind them. */
  update(cam: THREE.PerspectiveCamera, m: Materials) {
    const d = cam.getWorldDirection(new THREE.Vector3());
    const l = Math.hypot(d.x, d.z) || 1;
    const s = m.own.uGrass.value.x * 0.34 * Math.min(1, l * 1.5);
    m.own.uGrass.value.y = cam.position.x + (d.x / l) * s;
    m.own.uGrass.value.z = cam.position.z + (d.z / l) * s;
  }

  dispose() { this.mesh?.geometry.dispose(); this.mesh?.removeFromParent(); this.mesh = null; }
}

export class Particles {
  mesh: THREE.Mesh | null = null;
  build(m: Materials, p: Preset) {
    this.dispose();
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const rng = new Rng(9), r = new Float32Array(p.particles * 4);
    for (let i = 0; i < r.length; i++) r[i] = rng.next();
    g.setAttribute('iRnd', new THREE.InstancedBufferAttribute(r, 4));
    g.instanceCount = p.particles;
    this.mesh = new THREE.Mesh(g, m.particles);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = 20;
  }
  dispose() { this.mesh?.geometry.dispose(); this.mesh?.removeFromParent(); this.mesh = null; }
}

/** Mask of loaded chunks, used to cut the distant terrain out from under them. */
export class LoadedMask {
  private n = 32;
  private data = new Uint8Array(this.n * this.n);
  private tex = new THREE.DataTexture(this.data, this.n, this.n, THREE.RedFormat, THREE.UnsignedByteType);
  constructor(private m: Materials) {
    this.tex.magFilter = this.tex.minFilter = THREE.NearestFilter;
    m.own.uLoaded.value = this.tex;
  }
  update(pcx: number, pcz: number, ox: number, oz: number, chunks: ChunkManager) {
    const { n, data } = this;
    const x0 = pcx - n / 2, z0 = pcz - n / 2;
    data.fill(0);
    chunks.each((c) => {
      const i = c.cx - x0, j = c.cz - z0;
      if (i >= 0 && j >= 0 && i < n && j < n) data[j * n + i] = 255;
    });
    this.tex.needsUpdate = true;
    this.setOrigin(pcx, pcz, ox, oz);
  }
  setOrigin(pcx: number, pcz: number, ox: number, oz: number) {
    this.m.own.uLoadedInfo.value.set((pcx - this.n / 2) * CHUNK - ox, (pcz - this.n / 2) * CHUNK - oz, 1 / (this.n * CHUNK), CHUNK);
  }
}
