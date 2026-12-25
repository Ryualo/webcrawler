import { insetPolygon, lerpPt, ringsOf } from '@/core/polygon';
import type { Pt } from '@/core/types';
import { openingsOn } from './facade';
import { MeshWriter, shade, type MeshArrays, type Vec3 } from './mesh';
import { writeParapet, writeRoof } from './roof';
import { toScene, type BuildingSpec, type Massing } from './spec';

/** Buildings are drawn many at a time. Level 0 is plain volumes, level 1 adds windows, doors and parapets. */
export type ChunkDetail = 0 | 1;

export interface ChunkMesh {
  mesh: MeshArrays;
  /** Index range of each building, for picking and for hiding one building without a rebuild. */
  ranges: { id: string; start: number; count: number }[];
}

const GLASS = '#3f525c';
const DOOR = '#4a3a30';

function writeMassing(w: MeshWriter, m: Massing, detail: ChunkDetail): void {
  for (const r of ringsOf(m.footprint)) {
    for (let i = 0; i < r.length; i++) w.wall(r[i], r[(i + 1) % r.length], m.base, m.eave, m.wallColour);
  }
  if (m.base > 0.5) w.polygon(m.footprint, m.base, false, shade(m.wallColour, 0.6));
  writeRoof(w, m.footprint, m.eave, m.roof, m.wallColour, m.roofColour);
  if (detail && m.roof.shape === 'flat') {
    const inner = insetPolygon(m.footprint, 0.25);
    if (inner) writeParapet(w, m.footprint, inner, m.eave, m.wallColour);
  }
}

/** Windows as flat panes a finger's width off the wall: cheap, and right from any distance. */
export function writeFlatOpenings(w: MeshWriter, spec: BuildingSpec, floorIndex: number): void {
  const floor = spec.floors[floorIndex];
  spec.edges.forEach((e, k) => {
    if (e.length < 1.2) return;
    const dir: Pt = [(e.b[0] - e.a[0]) / e.length, (e.b[1] - e.a[1]) / e.length];
    const off: Pt = [dir[1] * 0.03, -dir[0] * 0.03];
    for (const o of openingsOn(spec, floor, k)) {
      const at = (d: number): Pt => {
        const p = lerpPt(e.a, e.b, d / e.length);
        return [p[0] + off[0], p[1] + off[1]];
      };
      const [a, b] = [at(o.offset - o.width / 2), at(o.offset + o.width / 2)];
      const z0 = floor.elevation + o.sill;
      w.wall(a, b, z0, z0 + o.height, o.kind === 'door' ? DOOR : GLASS);
    }
  });
}

export function outlineMassing(spec: BuildingSpec): Massing {
  return { footprint: spec.footprint, base: spec.minHeight, eave: spec.eave, roof: spec.roof, wallColour: spec.wallColour, roofColour: spec.roofColour };
}

export function writeBuilding(w: MeshWriter, spec: BuildingSpec, detail: ChunkDetail): void {
  if (spec.parts.length) {
    for (const p of spec.parts) writeMassing(w, p, detail);
    return;
  }
  writeMassing(w, outlineMassing(spec), detail);
  if (detail) for (const f of spec.floors) writeFlatOpenings(w, spec, f.index);
}

/** One mesh for many buildings, in scene coordinates relative to origin. */
export function buildChunk(specs: BuildingSpec[], detail: ChunkDetail, origin: Pt): ChunkMesh {
  const all: MeshArrays[] = [];
  const ranges: ChunkMesh['ranges'] = [];
  let start = 0;
  for (const spec of specs) {
    const w = new MeshWriter();
    writeBuilding(w, spec, detail);
    const mesh = w.toArrays();
    place(mesh, spec, origin);
    all.push(mesh);
    ranges.push({ id: spec.id, start, count: mesh.index.length });
    start += mesh.index.length;
  }
  return { mesh: concat(all), ranges };
}

/** Moves a mesh from building space into the scene. */
function place(mesh: MeshArrays, spec: BuildingSpec, origin: Pt): void {
  const c = Math.cos(spec.frame.angle);
  const s = Math.sin(spec.frame.angle);
  const { position: p, normal: n } = mesh;
  for (let i = 0; i < p.length; i += 3) {
    const q = toScene(spec.frame, [p[i], p[i + 1]]);
    p[i] = q[0] - origin[0];
    p[i + 1] = q[1] - origin[1];
    const v: Vec3 = [n[i], n[i + 1], n[i + 2]];
    n[i] = v[0] * c - v[1] * s;
    n[i + 1] = v[0] * s + v[1] * c;
  }
}

export function concat(meshes: MeshArrays[]): MeshArrays {
  const vertices = meshes.reduce((t, m) => t + m.position.length / 3, 0);
  const indices = meshes.reduce((t, m) => t + m.index.length, 0);
  const out: MeshArrays = {
    position: new Float32Array(vertices * 3), normal: new Float32Array(vertices * 3), uv: new Float32Array(vertices * 2),
    color: new Uint8Array(vertices * 4), index: new Uint32Array(indices),
  };
  let v = 0;
  let k = 0;
  for (const m of meshes) {
    out.position.set(m.position, v * 3);
    out.normal.set(m.normal, v * 3);
    out.uv.set(m.uv, v * 2);
    out.color.set(m.color, v * 4);
    for (let i = 0; i < m.index.length; i++) out.index[k + i] = m.index[i] + v;
    v += m.position.length / 3;
    k += m.index.length;
  }
  return out;
}
