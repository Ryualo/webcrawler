import * as THREE from 'three';
import { CHUNK, ChunkData, ChunkMod, FarFieldData, GRID, MegaData, MegaInfo } from '../core/types';
import { staticMesh, toGeometry } from '../engine/geometry';
import type { Materials } from '../engine/materials';
import type { TreeSource } from '../engine/vegetation';
import type { Preset } from '../graphics/presets';
import { sampleGrid, terrainIndex, WorldGen } from './chunkGen';
import { MEGA_CELL, megaAt } from './arch/mega';
import type { WorkerPool } from './workerPool';

export interface Chunk extends TreeSource {
  data: ChunkData;
  root: THREE.Group;
  terrain: THREE.Mesh;
  arch: THREE.Mesh | null;
  caster: THREE.Mesh | null;
  lod: number;
  modKey: string;
}
export interface Mega { data: MegaData; info: MegaInfo; mesh: THREE.Mesh; offset: { x: number; z: number } }

const key = (cx: number, cz: number) => cx + ',' + cz;

/** Streams the open world: chunks near the player, giants on the horizon, and the land in between. */
export class ChunkManager {
  readonly group = new THREE.Group();
  readonly casters = new THREE.Group();
  readonly gen: WorldGen;
  readonly megas = new Map<string, Mega>();
  private chunks = new Map<string, Chunk>();
  private loading = new Set<string>();
  private ready: { data: ChunkData; modKey: string }[] = [];
  private swap: { data: ChunkData; modKey: string }[] = [];
  private index: THREE.BufferAttribute;
  private lodRange: [number, number][] = [];
  private farMesh: THREE.Mesh | null = null;
  private farBoxes: THREE.Mesh | null = null;
  private farAt: [number, number] | null = null;
  private farBusy = false;
  private megaBusy = new Set<string>();
  private disposed = false;
  private wantTimer = 0;
  private boxGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  changed = true;
  stats = { generated: 0, unloaded: 0 };

  constructor(
    readonly seed: number,
    private pool: WorkerPool,
    private mats: Materials,
    private preset: Preset,
    private modsFor: (cx: number, cz: number) => ChunkMod[],
    private megaShift: (id: string) => { x: number; z: number },
  ) {
    this.gen = new WorldGen(seed);
    const parts = [1, 2, 4].map(terrainIndex);
    const all = new Uint16Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) { all.set(p, o); this.lodRange.push([o, p.length]); o += p.length; }
    this.index = new THREE.BufferAttribute(all, 1);
  }

  get(cx: number, cz: number) { return this.chunks.get(key(cx, cz)); }
  at(x: number, z: number) { return this.get(Math.floor(x / CHUNK), Math.floor(z / CHUNK)); }
  each(fn: (c: ChunkData) => void) { for (const c of this.chunks.values()) fn(c.data); }
  values() { return this.chunks.values(); }
  get count() { return this.chunks.size; }
  get busy() { return this.loading.size; }

  ground(x: number, z: number): number | null {
    const c = this.at(x, z);
    return c ? sampleGrid(c.data.heights, x - c.data.cx * CHUNK, z - c.data.cz * CHUNK) : null;
  }

  setPreset(p: Preset) {
    this.preset = p;
    for (const c of this.chunks.values()) {
      c.terrain.material = this.mats.terrain;
      if (c.arch) c.arch.material = this.mats.arch;
      if (c.caster) c.caster.material = this.mats.depth;
    }
    for (const m of this.megas.values()) m.mesh.material = this.mats.arch;
    if (this.farMesh) this.farMesh.material = this.mats.far;
    if (this.farBoxes) this.farBoxes.material = this.mats.farBox;
    this.farAt = null;
    this.wantTimer = 0;
  }

  /** Fraction of the inner ring that is present; drives the loading screen. */
  progress(x: number, z: number, r = 2): number {
    const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
    let n = 0, t = 0;
    for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) { t++; if (this.get(cx + i, cz + j)) n++; }
    return n / t;
  }

  /**
   * @param foci world positions that must stay loaded: the player first, then any doors that might open onto here
   * @param hidden whether a chunk can currently be changed without anyone noticing
   */
  update(dt: number, foci: { x: number; z: number; r: number }[], fwd: { x: number; z: number }, hidden: (cx: number, cz: number) => boolean, budget: number) {
    this.wantTimer -= dt;
    if (this.wantTimer <= 0) {
      this.wantTimer = 0.25;
      this.want(foci, fwd);
    }
    // Rebuilt chunks wait until nobody is looking.
    for (let i = this.swap.length - 1; i >= 0; i--) {
      const s = this.swap[i];
      if (!hidden(s.data.cx, s.data.cz)) continue;
      this.swap.splice(i, 1);
      if (this.chunks.has(key(s.data.cx, s.data.cz))) { this.remove(key(s.data.cx, s.data.cz)); this.add(s.data, s.modKey); }
    }
    for (let i = 0; i < budget && this.ready.length; i++) {
      const r = this.ready.shift()!;
      const k = key(r.data.cx, r.data.cz);
      const old = this.chunks.get(k);
      if (old) {
        if (old.modKey !== r.modKey) this.swap.push(r);
        continue;
      }
      this.add(r.data, r.modKey);
    }
  }

  private want(foci: { x: number; z: number; r: number }[], fwd: { x: number; z: number }) {
    const wanted = new Map<string, { cx: number; cz: number; p: number }>();
    foci.forEach((f, fi) => {
      const cx = Math.floor(f.x / CHUNK), cz = Math.floor(f.z / CHUNK), r = f.r;
      const n = Math.ceil(r);
      for (let j = -n; j <= n; j++)
        for (let i = -n; i <= n; i++) {
          const d = Math.hypot(i, j);
          if (d > r + 0.3) continue;
          const ahead = d > 0 ? (i * fwd.x + j * fwd.z) / d : 1;
          const p = d - ahead * 1.4 + (fi ? 3 : 0) - (d < 1.6 ? 20 : 0);
          const k = key(cx + i, cz + j), o = wanted.get(k);
          if (!o || o.p > p) wanted.set(k, { cx: cx + i, cz: cz + j, p });
        }
    });
    // Unload with a margin so that walking along a border does not thrash.
    for (const [k, c] of this.chunks) {
      if (wanted.has(k)) continue;
      const far = foci.every((f) => Math.hypot(c.data.cx + 0.5 - f.x / CHUNK, c.data.cz + 0.5 - f.z / CHUNK) > f.r + 1.6);
      if (far) { this.remove(k); this.stats.unloaded++; }
    }
    this.pool.cancel((j) => j.k === 'chunk' && j.seed === this.seed && !wanted.has(key(j.cx, j.cz)) && !this.chunks.has(key(j.cx, j.cz)));
    for (const [k, w] of wanted) if (!this.chunks.has(k) && !this.loading.has(k)) this.request(w.cx, w.cz, w.p);
  }

  private request(cx: number, cz: number, priority: number) {
    const k = key(cx, cz);
    this.loading.add(k);
    const mods = this.modsFor(cx, cz);
    const modKey = JSON.stringify(mods);
    this.pool.run({ k: 'chunk', seed: this.seed, cx, cz, mods }, priority).then(
      (data) => { this.loading.delete(k); if (!this.disposed) { this.ready.push({ data, modKey }); this.stats.generated++; } },
      (e: Error) => { this.loading.delete(k); if (e.message !== 'cancelled') console.error('chunk', k, e); },
    );
  }

  /** The director changed something here. The new version appears once it is out of sight. */
  refresh(cx: number, cz: number) {
    if (this.chunks.has(key(cx, cz))) this.request(cx, cz, 5);
  }

  private add(d: ChunkData, modKey: string) {
    const root = new THREE.Group();
    root.matrixAutoUpdate = false;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(d.terrainPos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(d.terrainNormal, 4, true));
    g.setAttribute('ta', new THREE.BufferAttribute(d.terrainA, 4, true));
    g.setAttribute('tb', new THREE.BufferAttribute(d.terrainB, 4, true));
    g.setIndex(this.index);
    g.boundingBox = new THREE.Box3(new THREE.Vector3(0, d.minY - 1.6, 0), new THREE.Vector3(CHUNK, d.maxY, CHUNK));
    g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
    const terrain = staticMesh(g, this.mats.terrain);
    root.add(terrain);
    let arch: THREE.Mesh | null = null, caster: THREE.Mesh | null = null;
    if (d.arch) {
      const ag = toGeometry(d.arch);
      arch = staticMesh(ag, this.mats.arch);
      root.add(arch);
      caster = staticMesh(ag, this.mats.depth);
      this.casters.add(caster);
    }
    const top = Math.max(d.maxY, d.arch ? d.arch.bounds[4] : 0);
    const c: Chunk = {
      data: d, root, terrain, arch, caster, lod: -1, modKey, trees: d.trees,
      cx: (d.cx + 0.5) * CHUNK, cy: (d.minY + Math.min(top, d.maxY + 14)) / 2, cz: (d.cz + 0.5) * CHUNK, r: 52,
    };
    this.setLod(c, 0);
    this.group.add(root);
    this.chunks.set(key(d.cx, d.cz), c);
    this.place(c);
    this.changed = true;
  }

  private setLod(c: Chunk, lod: number) {
    if (c.lod === lod) return;
    c.lod = lod;
    c.terrain.geometry.setDrawRange(this.lodRange[lod][0], this.lodRange[lod][1]);
  }

  private remove(k: string) {
    const c = this.chunks.get(k);
    if (!c) return;
    this.chunks.delete(k);
    this.group.remove(c.root);
    if (c.caster) this.casters.remove(c.caster);
    // The index buffer is shared by every chunk and must survive.
    c.terrain.geometry.setIndex(null);
    c.terrain.geometry.dispose();
    c.arch?.geometry.dispose();
    this.changed = true;
  }

  private ox = 0;
  private oz = 0;
  private place(c: Chunk) {
    const x = c.data.cx * CHUNK - this.ox, z = c.data.cz * CHUNK - this.oz;
    c.root.matrix.makeTranslation(x, 0, z);
    c.root.updateMatrixWorld(true);
    if (c.caster) { c.caster.matrix.makeTranslation(x, 0, z); c.caster.matrixWorld.copy(c.caster.matrix); }
  }

  /** Move the render origin. Keeps coordinates small however far the player walks. */
  setOrigin(ox: number, oz: number) {
    this.ox = ox;
    this.oz = oz;
    for (const c of this.chunks.values()) this.place(c);
    for (const m of this.megas.values()) this.placeMega(m);
    this.placeFar();
  }

  updateLod(x: number, z: number) {
    const [a, b] = this.preset.terrainLod;
    for (const c of this.chunks.values()) {
      const d = Math.hypot(c.cx - x, c.cz - z) - 45;
      this.setLod(c, d < a ? 0 : d < b ? 1 : 2);
    }
  }

  // --- giants ---------------------------------------------------------------------------------------

  updateMegas(x: number, z: number) {
    const ix = Math.round(x / MEGA_CELL), iz = Math.round(z / MEGA_CELL);
    const R = 2;
    for (const [id, m] of this.megas) {
      if (Math.hypot(m.info.x - x, m.info.z - z) < (R + 1.2) * MEGA_CELL) continue;
      this.group.remove(m.mesh);
      m.mesh.geometry.dispose();
      this.megas.delete(id);
    }
    for (let j = -R; j <= R; j++)
      for (let i = -R; i <= R; i++) {
        const id = `m:${ix + i},${iz + j}`;
        if (this.megas.has(id) || this.megaBusy.has(id)) continue;
        const info = megaAt(this.seed, ix + i, iz + j, this.gen.terrain);
        if (!info) continue;
        this.megaBusy.add(id);
        this.pool.run({ k: 'mega', info }, 2).then((data) => {
          this.megaBusy.delete(id);
          if (this.disposed) return;
          const mesh = staticMesh(toGeometry(data.arch), this.mats.arch);
          const m: Mega = { data, info, mesh, offset: this.megaShift(id) };
          this.megas.set(id, m);
          this.group.add(mesh);
          this.placeMega(m);
        }, () => this.megaBusy.delete(id));
      }
  }
  megaPos(m: Mega) { return { x: m.info.x + m.offset.x, z: m.info.z + m.offset.z }; }
  placeMega(m: Mega) {
    const p = this.megaPos(m);
    m.mesh.matrix.makeTranslation(p.x - this.ox, this.gen.terrain.height(p.x, p.z), p.z - this.oz);
    m.mesh.matrixWorld.copy(m.mesh.matrix);
  }

  // --- the land beyond --------------------------------------------------------------------------------

  updateFar(x: number, z: number) {
    const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
    if (this.farBusy || (this.farAt && Math.max(Math.abs(cx - this.farAt[0]), Math.abs(cz - this.farAt[1])) < 3)) return;
    this.farBusy = true;
    const p = this.preset;
    this.pool.run({ k: 'far', seed: this.seed, cx, cz, extent: p.farExtent, n: p.farGrid, boxes: p.farBoxes }, -5).then((d) => {
      this.farBusy = false;
      if (!this.disposed) this.setFar(d);
    }, () => { this.farBusy = false; });
    this.farAt = [cx, cz];
  }

  private setFar(d: FarFieldData) {
    this.clearFar();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(d.position, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(d.normal, 4, true));
    g.setAttribute('ta', new THREE.BufferAttribute(d.a, 4, true));
    g.setAttribute('tb', new THREE.BufferAttribute(d.b, 4, true));
    g.setIndex(new THREE.BufferAttribute(d.index, 1));
    this.farMesh = staticMesh(g, this.mats.far);
    this.farMesh.frustumCulled = false;
    this.farMesh.userData.at = [(d.cx + 0.5) * CHUNK, (d.cz + 0.5) * CHUNK];
    this.group.add(this.farMesh);
    const n = d.boxes.length / 8;
    if (n) {
      const ig = new THREE.InstancedBufferGeometry();
      ig.index = this.boxGeo.index;
      ig.setAttribute('position', this.boxGeo.getAttribute('position'));
      ig.setAttribute('normal', this.boxGeo.getAttribute('normal'));
      const buf = new THREE.InstancedInterleavedBuffer(d.boxes, 8);
      ig.setAttribute('iA', new THREE.InterleavedBufferAttribute(buf, 4, 0));
      ig.setAttribute('iB', new THREE.InterleavedBufferAttribute(buf, 4, 4));
      ig.instanceCount = n;
      this.farBoxes = staticMesh(ig, this.mats.farBox);
      this.farBoxes.frustumCulled = false;
      this.farBoxes.userData.at = this.farMesh.userData.at;
      this.group.add(this.farBoxes);
    }
    this.placeFar();
  }
  private placeFar() {
    for (const m of [this.farMesh, this.farBoxes]) {
      if (!m) continue;
      const [x, z] = m.userData.at as [number, number];
      m.matrix.makeTranslation(x - this.ox, 0, z - this.oz);
      m.matrixWorld.copy(m.matrix);
    }
  }
  private clearFar() {
    if (this.farMesh) { this.group.remove(this.farMesh); this.farMesh.geometry.dispose(); }
    if (this.farBoxes) {
      this.group.remove(this.farBoxes);
      const g = this.farBoxes.geometry;
      g.index = null; g.deleteAttribute('position'); g.deleteAttribute('normal');
      g.dispose();
    }
    this.farMesh = this.farBoxes = null;
  }
  get farReady() { return !!this.farMesh; }

  /** Lowest ground among loaded chunks within a radius: is there any water worth drawing? */
  waterNear(x: number, z: number, r: number): boolean {
    for (const c of this.chunks.values()) if (c.data.minY < 0 && Math.hypot(c.cx - x, c.cz - z) < r) return true;
    return false;
  }

  dispose() {
    this.disposed = true;
    this.pool.cancel((j) => j.k === 'chunk' || j.k === 'far' || j.k === 'mega');
    for (const k of [...this.chunks.keys()]) this.remove(k);
    for (const m of this.megas.values()) { this.group.remove(m.mesh); m.mesh.geometry.dispose(); }
    this.megas.clear();
    this.clearFar();
    this.boxGeo.dispose();
  }
}
export { GRID };
