import * as THREE from 'three';
import { isCancelled } from '@/core/errors';
import type { Pt } from '@/core/types';
import type { WorkerPool } from '@/core/workerPool';
import type { QualityProfile } from '@/quality/RenderingQualityManager';
import type { ChunkDetail, ChunkMesh } from '@/reconstruction/chunk';
import type { BuildingSpec } from '@/reconstruction/spec';
import { toGeometry, type AssetManager } from './materials';

const SIZE = 110;

interface Chunk {
  key: string;
  centre: Pt;
  specs: BuildingSpec[];
  mesh: THREE.Mesh | null;
  ranges: ChunkMesh['ranges'];
  /** Untouched index buffer, so hidden buildings can be put back. */
  index: Uint32Array | Uint16Array | null;
  detail: ChunkDetail | null;
  pending: AbortController | null;
  pendingDetail: ChunkDetail | null;
  /** Contents changed since the mesh was built. */
  stale: boolean;
}

/** Streams building chunks in and out around the viewer, at a level of detail that fits the distance. */
export class ChunkStreamer {
  readonly group = new THREE.Group();
  private readonly chunks = new Map<string, Chunk>();
  private readonly hidden = new Set<string>();
  private readonly known = new Set<string>();

  constructor(
    private readonly pool: WorkerPool,
    private readonly assets: AssetManager,
    private readonly changed: () => void,
  ) {
    this.group.name = 'buildings';
  }

  add(specs: BuildingSpec[]): void {
    for (const s of specs) {
      if (this.known.has(s.id)) continue;
      this.known.add(s.id);
      const [i, j] = s.frame.origin.map((v) => Math.floor(v / SIZE));
      const key = `${i},${j}`;
      let c = this.chunks.get(key);
      if (!c) {
        c = { key, centre: [(i + 0.5) * SIZE, (j + 0.5) * SIZE], specs: [], mesh: null, ranges: [], index: null, detail: null, pending: null, pendingDetail: null, stale: false };
        this.chunks.set(key, c);
      }
      c.specs.push(s);
      c.stale = true;
    }
  }

  /** Swaps in a changed version of one building. */
  replace(spec: BuildingSpec): void {
    for (const c of this.chunks.values()) {
      const i = c.specs.findIndex((s) => s.id === spec.id);
      if (i >= 0) {
        c.specs[i] = spec;
        c.stale = true;
      }
    }
  }

  setHidden(id: string, hide: boolean): void {
    if (hide) this.hidden.add(id);
    else this.hidden.delete(id);
    for (const c of this.chunks.values()) if (c.ranges.some((r) => r.id === id)) this.applyHidden(c);
  }

  private applyHidden(c: Chunk): void {
    if (!c.mesh || !c.index) return;
    const attribute = c.mesh.geometry.index!;
    (attribute.array as Uint32Array).set(c.index);
    for (const r of c.ranges) if (this.hidden.has(r.id)) attribute.array.fill(0, r.start, r.start + r.count); // degenerate triangles draw nothing
    attribute.needsUpdate = true;
    this.changed();
  }

  /** Call as the viewer moves. Cheap when nothing needs to change. */
  update(viewer: Pt, profile: QualityProfile): { loading: number; shown: number } {
    const ordered = [...this.chunks.values()].map((c) => ({ c, d: Math.max(0, Math.hypot(c.centre[0] - viewer[0], c.centre[1] - viewer[1]) - SIZE * 0.7) })).sort((a, b) => a.d - b.d);
    let budget = profile.maxBuildings;
    let loading = 0;
    let shown = 0;
    let building = [...this.chunks.values()].filter((c) => c.pending).length;
    for (const { c, d } of ordered) {
      budget -= c.specs.length;
      const wanted = d > profile.drawDistance || (budget < 0 && shown > 0) ? null : d < profile.detailDistance ? 1 : 0;
      // A little slack on the way out stops chunks flickering at the boundary.
      if (wanted === null) {
        if (c.mesh && d > profile.drawDistance * 1.15) this.unload(c);
        else if (budget < 0) this.unload(c);
        continue;
      }
      shown += c.specs.length;
      const keep = c.detail === 1 && wanted === 0 && d < profile.detailDistance * 1.3;
      const good = !c.stale && (c.detail === wanted || keep);
      if (good || (c.pending && c.pendingDetail === wanted && !c.stale)) {
        if (c.pending) loading++;
        continue;
      }
      loading++;
      if (building >= profile.workers + 1) continue;
      building++;
      void this.build(c, wanted, profile);
    }
    return { loading, shown };
  }

  private async build(c: Chunk, detail: ChunkDetail, profile: QualityProfile): Promise<void> {
    c.pending?.abort();
    const controller = new AbortController();
    c.pending = controller;
    c.pendingDetail = detail;
    c.stale = false;
    try {
      const result = await this.pool.run('buildChunk', [c.specs, detail, c.centre], { signal: controller.signal });
      if (controller.signal.aborted) return;
      this.drop(c);
      const mesh = new THREE.Mesh(toGeometry(result.mesh), this.assets.massing);
      mesh.position.set(c.centre[0], c.centre[1], 0);
      mesh.castShadow = profile.name === 'high';
      mesh.receiveShadow = profile.shadows;
      mesh.userData.chunk = c.key;
      c.mesh = mesh;
      c.ranges = result.ranges;
      c.index = (mesh.geometry.index!.array as Uint32Array).slice();
      c.detail = detail;
      this.group.add(mesh);
      if (c.ranges.some((r) => this.hidden.has(r.id))) this.applyHidden(c);
    } catch (error) {
      if (isCancelled(error)) return;
      console.warn('A group of buildings could not be drawn.', error);
      c.detail = detail; // counts as done, so it is not retried forever
    } finally {
      if (c.pending === controller) {
        c.pending = null;
        c.pendingDetail = null;
        // Only now is a slot free: the next group starts on the frame this asks for.
        this.changed();
      }
    }
  }

  private drop(c: Chunk): void {
    c.detail = null;
    if (!c.mesh) return;
    c.mesh.geometry.dispose();
    c.mesh.removeFromParent();
    c.mesh = null;
    c.index = null;
    c.ranges = [];
  }

  private unload(c: Chunk): void {
    c.pending?.abort();
    if (c.mesh) {
      this.drop(c);
      this.changed();
    }
  }

  /** The building a ray hits, if any. */
  pick(ray: THREE.Raycaster): { id: string; distance: number } | null {
    for (const hit of ray.intersectObjects(this.group.children, false)) {
      const c = this.chunks.get(hit.object.userData.chunk as string);
      const at = (hit.faceIndex ?? 0) * 3;
      const r = c?.ranges.find((x) => at >= x.start && at < x.start + x.count);
      if (r) return { id: r.id, distance: hit.distance };
    }
    return null;
  }

  /** Forces every mesh to be rebuilt, e.g. after a profile change or a lost context. */
  refresh(): void {
    for (const c of this.chunks.values()) {
      c.pending?.abort();
      this.drop(c);
    }
  }

  dispose(): void {
    this.refresh();
    this.chunks.clear();
    this.known.clear();
    this.group.removeFromParent();
  }
}
