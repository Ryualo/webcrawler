import { hash01, hashInt, Rng } from '../core/rng';
import { clamp, clamp01, smoothstep } from '../core/math';
import {
  Biome, BIOME_COUNT, CHUNK, ChunkData, ChunkMod, COL_BOX, COL_STRIDE, FarFieldData, GRID, STEP, WorldObject,
} from '../core/types';
import { Builder, FACE, L } from './arch/builder';
import { Ctx, TREE, TreeSpec } from './arch/context';
import { planFields } from './arch/fields';
import { planGardens } from './arch/gardens';
import { DECK, planMonolith } from './arch/monolith';
import { buildObject } from './arch/props';
import { PathSeg, PlanEnv, Site } from './arch/site';
import { planUrban, urbanMassing } from './arch/urban';
import { dominant } from './biomes';
import { applyPads, CITY_LEVEL, Terrain } from './terrain';

const isUrban = (b: Biome) => b === Biome.City || b === Biome.Flooded;

/** Pure function of (seed, chunk, mods). Runs in workers. */
export class WorldGen {
  readonly terrain: Terrain;
  constructor(readonly seed: number) {
    this.terrain = new Terrain(seed);
  }

  classify(cx: number, cz: number): { biome: Biome; w: Float32Array; region: number } {
    const w = new Float32Array(BIOME_COUNT);
    const cell = this.terrain.biomes.weights((cx + 0.5) * CHUNK, (cz + 0.5) * CHUNK, w);
    let biome = dominant(w);
    // Cities stop where the ground stops being level.
    if (isUrban(biome) && w[biome] < 0.62) biome = Biome.Fields;
    return { biome, w, region: cell.seed };
  }

  isHub(cx: number, cz: number): boolean {
    if (hash01(this.seed, cx, cz, 300) > 0.46) return false;
    const c = this.classify(cx, cz);
    if (c.biome !== Biome.Monolith || c.w[Biome.Monolith] < 0.6) return false;
    return this.terrain.height((cx + 0.5) * CHUNK, (cz + 0.5) * CHUNK) < DECK - 4;
  }

  private env(cx: number, cz: number, sx: number, sz: number): PlanEnv {
    const { biome, region } = this.classify(cx, cz);
    const x0 = cx * CHUNK, z0 = cz * CHUNK;
    const edge = (ax: number, az: number, horizontal: number) => hash01(this.seed, ax, az, 310 + horizontal) < 0.62;
    const hub = biome === Biome.Monolith && this.isHub(cx, cz);
    const N: [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]];
    const w = new Float32Array(BIOME_COUNT);
    let level = isUrban(biome);
    if (level)
      for (const [ox, oz] of [[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0], [0, 0.5], [1, 0.5], [0.5, 1]]) {
        this.terrain.biomes.weights(x0 + ox * CHUNK, z0 + oz * CHUNK, w);
        if (w[biome] < 0.97) level = false;
      }
    return {
      seed: this.seed,
      cx: sx,
      cz: sz,
      biome,
      region,
      raw: (x, z) => this.terrain.height(x0 + x, z0 + z),
      paths: [edge(cx, cz, 0), edge(cx + 1, cz, 1), edge(cx, cz + 1, 0), edge(cx, cz, 1)],
      bridges: hub ? (N.map(([dx, dz]) => {
        const a = dx > 0 ? cx + 1 : cx, b = dz > 0 ? cz + 1 : cz;
        return hash01(this.seed, a, b, dx ? 321 : 320) < 0.85 && this.isHub(cx + dx, cz + dz);
      }) as [boolean, boolean, boolean, boolean]) : [false, false, false, false],
      hub,
      level,
    };
  }

  generate(cx: number, cz: number, mods: ChunkMod[]): ChunkData {
    const id = `${cx},${cz}`;
    const dup = mods.find((m) => m.t === 'duplicate');
    const env = this.env(cx, cz, dup ? dup.cx : cx, dup ? dup.cz : cz);
    const { biome } = env;
    const x0 = cx * CHUNK, z0 = cz * CHUNK;
    const urban = isUrban(biome);

    let sites: Site[] =
      urban ? planUrban(env) : biome === Biome.Monolith ? planMonolith(env) : biome === Biome.Gardens ? planGardens(env) : planFields(env);
    sites.forEach((s, i) => {
      const sid = `${id}:${i}`;
      for (const m of mods) {
        if (m.t === 'rebuild' && m.sid === sid) s.seed = hashInt(s.seed, m.n, 1717);
        if (m.t === 'feature' && m.sid === sid) s.feature = m.n;
      }
    });

    // --- ground --------------------------------------------------------------------------------
    const pads = sites.filter((s) => s.pad).map((s) => s.pad!);
    const w = new Float32Array(BIOME_COUNT);
    const ext = GRID + 2;
    const H = new Float32Array(ext * ext);
    const A = new Uint8Array(GRID * GRID * 4);
    const B = new Uint8Array(GRID * GRID * 4);
    const paths = this.planPaths(env, sites);
    for (let j = 0; j < ext; j++)
      for (let i = 0; i < ext; i++) {
        const lx = (i - 1) * STEP, lz = (j - 1) * STEP;
        const h = this.terrain.height(x0 + lx, z0 + lz, w);
        H[j * ext + i] = applyPads(h, lx, lz, pads);
        if (i === 0 || j === 0 || i > GRID || j > GRID) continue;
        const k = ((j - 1) * GRID + (i - 1)) * 4;
        A[k] = w[Biome.Gardens] * 255;
        A[k + 1] = w[Biome.Monolith] * 255;
        A[k + 2] = w[Biome.Flooded] * 255;
        A[k + 3] = w[Biome.City] * 255;
      }
    const heights = new Float32Array(GRID * GRID);
    for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) heights[j * GRID + i] = H[(j + 1) * ext + i + 1];
    const ground = (x: number, z: number) => sampleGrid(heights, x, z);

    // --- structures ----------------------------------------------------------------------------
    const b = new Builder();
    const c: Ctx = { b, id, trees: [], objects: [], passages: [], lights: [], emitters: [], places: [], structures: [], slots: [], ground };
    sites.forEach((s, i) => {
      const sid = `${id}:${i}`;
      s.y = s.pad && s.kind !== 'pool' ? s.pad.y : s.kind === 'street' ? CITY_LEVEL : s.kind === 'pool' ? s.pad!.y : ground(s.x, s.z);
      const absent = s.mutable && mods.some((m) => m.t === 'absent' && m.sid === sid);
      const before = c.objects.length;
      if (!absent) {
        b.push(s.x, s.y, s.z, s.yaw);
        b.room = 0;
        b.sky = 1;
        b.uvOff = (s.seed % 97) * 0.13;
        s.build(c, s);
        b.pop();
        b.uvOff = 0;
      }
      for (let k = before; k < c.objects.length; k++) c.objects[k].id = `${id}:${c.objects[k].id}`;
      if (s.kind === 'street' || s.kind === 'yard' || s.kind === 'meadow') return;
      if (!absent) c.structures.push({ id: sid, kind: s.kind, name: s.name, x: x0 + s.x, y: s.y, z: z0 + s.z, r: s.r, seed: s.seed, enterable: s.enterable, mutable: s.mutable });
      if (s.notable && s.name) c.places.push({ id: sid, name: s.name, kind: s.kind, x: x0 + s.x, y: s.y, z: z0 + s.z, r: s.r });
    });
    this.layPaths(c, paths, id);

    // --- trees ---------------------------------------------------------------------------------
    const trees = c.trees;
    for (const m of mods) if (m.t === 'tree' && trees[m.index]) { trees[m.index].species = m.species; trees[m.index].scale *= m.scale; }

    // --- objects, including those that have come from elsewhere ----------------------------------
    const slots = this.findSlots(c, ground, hashInt(this.seed, cx, cz, 888), heights);
    const removed = new Set(mods.filter((m) => m.t === 'removeObject').map((m) => m.id));
    const objects: WorldObject[] = c.objects.filter((o) => !removed.has(o.id));
    for (const m of mods) {
      if (m.t !== 'addObject' || slots.length === 0 || removed.has(m.id)) continue;
      const k = (m.slot % (slots.length / 4)) * 4;
      objects.push({ id: m.id, kind: m.kind, seed: m.seed, x: slots[k], y: slots[k + 1], z: slots[k + 2], yaw: slots[k + 3], origin: m.origin });
    }
    b.room = 0;
    b.sky = 1;
    b.ceilY = 1e4;
    for (const o of objects) buildObject(b, o);

    this.paintGround(B, A, heights, H, ext, x0, z0, env, paths, trees, b.colliders);
    const mesh = terrainMesh(H, ext);

    // Chunk-local to world.
    const off = (o: { x: number; z: number }) => { o.x += x0; o.z += z0; };
    objects.forEach(off);
    c.passages.forEach(off);
    c.lights.forEach(off);
    c.emitters.forEach(off);
    const col = b.finishColliders();
    for (let i = 0; i < col.length; i += COL_STRIDE) { col[i + 1] += x0; col[i + 3] += z0; }
    const T = new Float32Array(trees.length * 7);
    trees.forEach((t, i) => T.set([t.x + x0, t.y, t.z + z0, t.yaw, t.scale, t.species, t.tint], i * 7));
    const S = new Float32Array(slots);
    for (let i = 0; i < S.length; i += 4) { S[i] += x0; S[i + 2] += z0; }
    let minY = Infinity, maxY = -Infinity;
    for (const h of heights) { if (h < minY) minY = h; if (h > maxY) maxY = h; }

    return {
      cx, cz, biome, urban, heights, ...mesh, terrainA: withSkirt(A), terrainB: withSkirt(B), minY, maxY,
      arch: b.empty ? null : b.finish(),
      colliders: col, trees: T, objects, structures: c.structures, places: c.places, passages: c.passages, lights: c.lights, emitters: c.emitters, slots: S,
    };
  }

  // --- paths -------------------------------------------------------------------------------------

  private planPaths(env: PlanEnv, sites: Site[]): PathSeg[] {
    if (isUrban(env.biome)) return [];
    const out: PathSeg[] = [];
    const main = sites.find((s) => s.kind !== 'meadow');
    const mid: [number, number] = main ? [main.x, main.z] : [32, 32];
    const slabs = env.biome === Biome.Gardens;
    const ends: [number, number][] = [[32, 0], [64, 32], [32, 64], [0, 32]];
    ends.forEach(([ex, ez], i) => {
      if (!env.paths[i]) return;
      // Bend a little on the way in.
      const bx = (ex + mid[0]) / 2 + (hash01(env.seed, env.cx, env.cz, 330 + i) - 0.5) * 12;
      const bz = (ez + mid[1]) / 2 + (hash01(env.seed, env.cx, env.cz, 340 + i) - 0.5) * 12;
      const n = 7;
      let px = ex, pz = ez;
      for (let k = 1; k <= n; k++) {
        const t = k / n;
        const x = (1 - t) * (1 - t) * ex + 2 * t * (1 - t) * bx + t * t * mid[0];
        const z = (1 - t) * (1 - t) * ez + 2 * t * (1 - t) * bz + t * t * mid[1];
        if (main?.pad && Math.abs(x - main.pad.x) < main.pad.hw && Math.abs(z - main.pad.z) < main.pad.hd) break;
        out.push({ x0: px, z0: pz, x1: x, z1: z, w: slabs ? 1.1 : 1.3, slabs });
        px = x;
        pz = z;
      }
    });
    return out;
  }

  private layPaths(c: Ctx, paths: PathSeg[], id: string) {
    const { b } = c;
    const rng = new Rng(hashInt(this.seed, paths.length, id.length, 5));
    let carry = 0;
    for (const p of paths) {
      if (!p.slabs) continue;
      const dx = p.x1 - p.x0, dz = p.z1 - p.z0, len = Math.hypot(dx, dz);
      const yaw = Math.atan2(dx, dz);
      let t = carry;
      for (; t < len; t += 1.25) {
        const x = p.x0 + (dx * t) / len, z = p.z0 + (dz * t) / len;
        const g = c.ground(x, z);
        const y = g < 0 ? 0.1 : g + 0.045;
        b.push(x, 0, z, yaw + rng.float(-0.07, 0.07));
        b.baseY = y - 0.3;
        const k = rng.float(0.92, 1.05);
        b.set(L.PAVING, [0.64 * k, 0.61 * k, 0.57 * k], 0.2);
        b.box(-1 - rng.float(0, 0.15), y - (g < 0 ? 1.4 : 0.35), -0.55, 1 + rng.float(0, 0.15), y, 0.55, FACE.NY);
        b.pop();
      }
      carry = t - len;
    }
  }

  private findSlots(c: Ctx, ground: (x: number, z: number) => number, seed: number, heights: Float32Array): number[] {
    const rng = new Rng(seed);
    const col = c.b.colliders;
    const out: number[] = [];
    void heights;
    for (let i = 0; i < 60 && out.length < 24; i++) {
      const x = rng.float(9, 55), z = rng.float(9, 55);
      const y = ground(x, z);
      if (y < 0.12) continue;
      if (Math.abs(ground(x + 1, z) - y) + Math.abs(ground(x, z + 1) - y) > 0.35) continue;
      let ok = true;
      for (let k = 0; k < col.length && ok; k += COL_STRIDE) {
        const dx = x - col[k + 1], dz = z - col[k + 3];
        if (col[k + 2] - col[k + 5] > y + 2.6 || col[k + 2] + col[k + 5] < y + 0.05) continue;
        const lx = Math.abs(dx * col[k + 8] - dz * col[k + 7]), lz = Math.abs(dx * col[k + 7] + dz * col[k + 8]);
        if (lx < col[k + 4] + 1.6 && lz < col[k + 6] + 1.6) ok = false;
      }
      for (const t of c.trees) if (Math.hypot(t.x - x, t.z - z) < 1.8) ok = false;
      if (ok) out.push(x, y, z, rng.float(0, 6.28));
    }
    return out;
  }

  /** Grass, worn paths, fallen leaves and contact shading per terrain vertex. */
  private paintGround(B: Uint8Array, A: Uint8Array, heights: Float32Array, H: Float32Array, ext: number, x0: number, z0: number, env: PlanEnv, paths: PathSeg[], trees: TreeSpec[], col: number[]) {
    const n = GRID * GRID;
    const block = new Float32Array(n).fill(1);
    const shade = new Float32Array(n).fill(1);
    for (let k = 0; k < col.length; k += COL_STRIDE) {
      const type = Math.floor(col[k]);
      const cx = col[k + 1], cz = col[k + 3], hx = col[k + 4], hz = type === COL_BOX || type === 2 ? col[k + 6] : hx;
      const lo = col[k + 2] - col[k + 5], hi = col[k + 2] + col[k + 5];
      const R = Math.hypot(hx, hz) + 4;
      const i0 = clamp(Math.floor((cx - R) / STEP), 0, GRID - 1), i1 = clamp(Math.ceil((cx + R) / STEP), 0, GRID - 1);
      const j0 = clamp(Math.floor((cz - R) / STEP), 0, GRID - 1), j1 = clamp(Math.ceil((cz + R) / STEP), 0, GRID - 1);
      const s = col[k + 7], co = col[k + 8];
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          const q = j * GRID + i;
          const g = heights[q];
          if (lo > g + 5 || hi < g - 0.02) continue;
          const dx = i * STEP - cx, dz = j * STEP - cz;
          const d = Math.hypot(Math.max(0, Math.abs(dx * co - dz * s) - hx), Math.max(0, Math.abs(dx * s + dz * co) - hz));
          if (lo < g + 0.6 && d < 1.3) block[q] = Math.min(block[q], clamp01(d - 0.3));
          const tall = clamp01((hi - g) / 4);
          shade[q] = Math.min(shade[q], 1 - 0.55 * tall * (1 - smoothstep(0, 3.6, d)));
        }
    }
    const { terrain } = this;
    for (let j = 0; j < GRID; j++)
      for (let i = 0; i < GRID; i++) {
        const q = j * GRID + i, k = q * 4;
        const lx = i * STEP, lz = j * STEP;
        const h = heights[q];
        const e = (j + 1) * ext + i + 1;
        const slope = Math.hypot(H[e + 1] - H[e - 1], H[e + ext] - H[e - ext]) / (4 * STEP) * 2;
        const wg = A[k] / 255, wm = A[k + 1] / 255, wf = A[k + 2] / 255, wc = A[k + 3] / 255, wo = Math.max(0, 1 - wg - wm - wf - wc);
        const patch = terrain.noise((x0 + lx) / 19, (z0 + lz) / 19);
        const patch2 = terrain.noise((x0 + lx) / 61 + 9, (z0 + lz) / 61);
        let grass = wg * (0.62 + patch * 0.5) + wo * (0.92 + patch * 0.3) + wm * smoothstep(-0.1, 0.35, patch + patch2 * 0.6) * 0.7 + wf * 0.7 + wc * 0.62;
        if (env.level && env.biome === Biome.City && Math.max(Math.abs(lx - 32), Math.abs(lz - 32)) > 23.5) grass = 0;
        grass *= smoothstep(0.02, 0.35, h) * (1 - smoothstep(0.55, 0.95, slope));
        let path = 0;
        for (const p of paths) {
          const dx = p.x1 - p.x0, dz = p.z1 - p.z0;
          const t = clamp01(((lx - p.x0) * dx + (lz - p.z0) * dz) / (dx * dx + dz * dz));
          const d = Math.hypot(lx - p.x0 - dx * t, lz - p.z0 - dz * t);
          path = Math.max(path, 1 - smoothstep(p.w * 0.5, p.w + 1.7, d));
        }
        let litter = 0;
        for (const t of trees) {
          if (t.species !== TREE.RED && t.species !== TREE.OCHRE) continue;
          const d = Math.hypot(t.x - lx, t.z - lz);
          litter = Math.max(litter, (1 - smoothstep(1, 6.5 * t.scale, d)) * (t.species === TREE.RED ? 1 : 0.6));
        }
        grass *= block[q] * (1 - path * 0.95) * (1 - litter * 0.45);
        B[k] = clamp01(grass) * 255;
        B[k + 1] = path * 255;
        B[k + 2] = clamp01(litter * (0.75 + patch * 0.6)) * 255;
        B[k + 3] = shade[q] * 255;
      }
  }

  // --- the horizon ---------------------------------------------------------------------------------

  /** Coarse terrain and building masses far beyond the loaded chunks. Vertices are centre-relative. */
  farField(cx: number, cz: number, extent: number, n: number, boxRadius: number): FarFieldData {
    const X = (cx + 0.5) * CHUNK, Z = (cz + 0.5) * CHUNK;
    const w = new Float32Array(BIOME_COUNT);
    const coord = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = (i / (n - 1)) * 2 - 1;
      coord[i] = Math.sign(t) * (Math.abs(t) * 0.35 + Math.abs(t) ** 2.4 * 0.65) * extent;
    }
    const position = new Float32Array(n * n * 3), normal = new Int8Array(n * n * 4), a = new Uint8Array(n * n * 4), bb = new Uint8Array(n * n * 4);
    const hs = new Float32Array(n * n);
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const q = j * n + i;
        hs[q] = this.terrain.height(X + coord[i], Z + coord[j], w);
        position.set([coord[i], hs[q] - 0.6, coord[j]], q * 3);
        a.set([w[0] * 255, w[1] * 255, w[2] * 255, w[4] * 255], q * 4);
        bb.set([200 * (hs[q] > 0.1 ? 1 : 0), 0, w[0] * 70, 235], q * 4);
      }
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const l = Math.max(0, i - 1), r = Math.min(n - 1, i + 1), u = Math.max(0, j - 1), d = Math.min(n - 1, j + 1);
        const nx = -(hs[j * n + r] - hs[j * n + l]) / (coord[r] - coord[l]);
        const nz = -(hs[d * n + i] - hs[u * n + i]) / (coord[d] - coord[u]);
        const m = Math.hypot(nx, 1, nz);
        normal.set([(nx / m) * 127, 127 / m, (nz / m) * 127, 0], (j * n + i) * 4);
      }
    const index = new Uint32Array((n - 1) * (n - 1) * 6);
    let k = 0;
    for (let j = 0; j < n - 1; j++)
      for (let i = 0; i < n - 1; i++) {
        const q = j * n + i;
        index.set([q, q + n, q + 1, q + 1, q + n, q + n + 1], k);
        k += 6;
      }
    const boxes: number[] = [];
    for (let j = -boxRadius; j <= boxRadius; j++)
      for (let i = -boxRadius; i <= boxRadius; i++) {
        if (i * i + j * j > boxRadius * boxRadius) continue;
        const c = this.classify(cx + i, cz + j);
        if (!isUrban(c.biome)) continue;
        const flooded = c.biome === Biome.Flooded;
        const m = urbanMassing(this.seed, cx + i, cz + j, flooded);
        for (let q = 0; q < m.length; q += 5)
          boxes.push((cx + i) * CHUNK + m[q] - X, flooded ? -1 : CITY_LEVEL - 1, (cz + j) * CHUNK + m[q + 1] - Z, m[q + 2], m[q + 3], m[q + 4], hash01(c.region, i, j), flooded ? 1 : 0);
      }
    return { cx, cz, position, normal, a, b: bb, index, boxes: new Float32Array(boxes) };
  }
}

/** Interpolates exactly as the two triangles of each terrain cell do. */
export function sampleGrid(h: Float32Array, x: number, z: number): number {
  const u = clamp(x / STEP, 0, GRID - 1.0001), v = clamp(z / STEP, 0, GRID - 1.0001);
  const i = Math.floor(u), j = Math.floor(v);
  const fx = u - i, fz = v - j;
  const a = h[j * GRID + i], b = h[j * GRID + i + 1], c = h[(j + 1) * GRID + i], d = h[(j + 1) * GRID + i + 1];
  // Diagonal runs from (1,0) to (0,1).
  return fx + fz <= 1 ? a + (b - a) * fx + (c - a) * fz : d + (c - d) * (1 - fx) + (b - d) * (1 - fz);
}

const SK = GRID * 4;

function terrainMesh(H: Float32Array, ext: number) {
  const n = GRID * GRID;
  const pos = new Float32Array((n + SK) * 3);
  const nor = new Int8Array((n + SK) * 4);
  for (let j = 0; j < GRID; j++)
    for (let i = 0; i < GRID; i++) {
      const e = (j + 1) * ext + i + 1, q = j * GRID + i;
      const nx = H[e - 1] - H[e + 1], nz = H[e - ext] - H[e + ext], ny = 2 * STEP;
      const l = Math.hypot(nx, ny, nz);
      pos.set([i * STEP, H[e], j * STEP], q * 3);
      nor.set([(nx / l) * 127, (ny / l) * 127, (nz / l) * 127, 0], q * 4);
    }
  skirtSource((q, k) => {
    pos.set([pos[q * 3], pos[q * 3 + 1] - 1.6, pos[q * 3 + 2]], (n + k) * 3);
    nor.set(nor.subarray(q * 4, q * 4 + 4), (n + k) * 4);
  });
  return { terrainPos: pos, terrainNormal: nor };
}

function skirtSource(fn: (vertex: number, k: number) => void) {
  for (let i = 0; i < GRID; i++) {
    fn(i, i);
    fn((GRID - 1) * GRID + i, GRID + i);
    fn(i * GRID, GRID * 2 + i);
    fn(i * GRID + GRID - 1, GRID * 3 + i);
  }
}

function withSkirt(a: Uint8Array): Uint8Array {
  const n = GRID * GRID;
  const out = new Uint8Array((n + SK) * 4);
  out.set(a);
  skirtSource((q, k) => out.set(a.subarray(q * 4, q * 4 + 4), (n + k) * 4));
  return out;
}

/** Shared by every chunk. `lod` skips vertices: 1 = 2 m, 2 = 4 m, 4 = 8 m. */
export function terrainIndex(lod: number): Uint16Array {
  const out: number[] = [];
  const n = GRID * GRID;
  for (let j = 0; j < GRID - 1; j += lod)
    for (let i = 0; i < GRID - 1; i += lod) {
      const a = j * GRID + i, b = a + lod, c = a + lod * GRID, d = c + lod;
      out.push(a, c, b, b, c, d);
    }
  for (let i = 0; i < GRID - 1; i += lod) {
    const e = i + lod;
    const top = [i, e, n + i, n + e];
    out.push(top[0], top[1], top[2], top[1], top[3], top[2]);
    const q = (GRID - 1) * GRID;
    out.push(q + i, n + GRID + i, q + e, q + e, n + GRID + i, n + GRID + e);
    out.push(i * GRID, n + GRID * 2 + i, e * GRID, e * GRID, n + GRID * 2 + i, n + GRID * 2 + e);
    const r = GRID - 1;
    out.push(i * GRID + r, e * GRID + r, n + GRID * 3 + i, e * GRID + r, n + GRID * 3 + e, n + GRID * 3 + i);
  }
  return new Uint16Array(out);
}
