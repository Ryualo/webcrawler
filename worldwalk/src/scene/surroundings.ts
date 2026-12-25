import * as THREE from 'three';
import type { LocalFrame } from '@/core/geo';
import { cleanPolygon, intersect, rectPolygon } from '@/core/polygon';
import { Rng } from '@/core/rng';
import type { AreaContext, GeoPolygon, Pt } from '@/core/types';
import { toScenePolygon } from '@/reconstruction/engine';
import { MeshWriter } from '@/reconstruction/mesh';
import { toGeometry } from './materials';

const ROAD_WIDTH: Record<string, number> = {
  motorway: 14, trunk: 12, primary: 10, secondary: 8.5, tertiary: 7.5, residential: 6, living_street: 5, unclassified: 5.5, service: 3.5, pedestrian: 5,
  footway: 1.8, cycleway: 2, path: 1.4, steps: 1.8, track: 2.6, bridleway: 1.6,
};
const PATHS = new Set(['footway', 'cycleway', 'path', 'steps', 'track', 'bridleway', 'pedestrian']);

const LAYER = { ground: -10, green: -9, water: -8, road: -7, path: -6 };

/**
 * Ground, water, parks, streets and trees. The flat layers skip depth writes and are painted
 * in a fixed order, so they never flicker against each other however far away they are.
 */
export class Surroundings {
  readonly group = new THREE.Group();
  private readonly materials: THREE.Material[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];

  constructor(radius: number) {
    const g = new THREE.CircleGeometry(radius * 6, 64);
    this.flat(g, '#3a3f3b', LAYER.ground);
    this.group.name = 'surroundings';
  }

  private flat(g: THREE.BufferGeometry, colour: string, order: number): void {
    const m = new THREE.MeshLambertMaterial({ color: colour, depthWrite: false });
    const mesh = new THREE.Mesh(g, m);
    mesh.renderOrder = order;
    mesh.receiveShadow = true;
    // Opaque objects are sorted by render order first, so this really is painted first.
    this.materials.push(m);
    this.geometries.push(g);
    this.group.add(mesh);
  }

  add(context: AreaContext, frame: LocalFrame, centre: Pt, radius: number, maxTrees: number, occupied: (p: Pt) => boolean): void {
    const box = rectPolygon({ u0: centre[0] - radius, u1: centre[0] + radius, v0: centre[1] - radius, v1: centre[1] + radius });
    const areas = (list: GeoPolygon[], colour: string, order: number) => {
      const w = new MeshWriter();
      for (const p of list) {
        const local = cleanPolygon(toScenePolygon(p, frame), 0.1, 0.05);
        if (!local) continue;
        try {
          for (const piece of intersect(local, box)) w.polygon(piece, 0, true, '#ffffff');
        } catch {
          // A self-crossing outline in decorative data is not worth failing over.
        }
      }
      if (!w.empty) this.flat(toGeometry(w.toArrays()), colour, order);
    };
    areas(context.green, '#4a5a41', LAYER.green);
    areas(context.water, '#34505f', LAYER.water);

    const roads = new MeshWriter();
    const paths = new MeshWriter();
    for (const r of context.roads) {
      const half = (ROAD_WIDTH[r.roadClass] ?? 4) / 2;
      ribbon(PATHS.has(r.roadClass) ? paths : roads, r.line.map((p) => frame.toLocal(p)), half);
    }
    if (!roads.empty) this.flat(toGeometry(roads.toArrays()), '#555b5c', LAYER.road);
    if (!paths.empty) this.flat(toGeometry(paths.toArrays()), '#6f6b61', LAYER.path);

    const spots = context.trees.map((t) => frame.toLocal(t)).filter((p) => !occupied(p)).slice(0, maxTrees);
    if (spots.length) this.trees(spots);
  }

  private trees(spots: Pt[]): void {
    const trunk = new THREE.CylinderGeometry(0.12, 0.2, 1, 5).rotateX(Math.PI / 2).translate(0, 0, 0.5);
    const crown = new THREE.IcosahedronGeometry(1, 1);
    const wood = new THREE.MeshLambertMaterial({ color: '#5a4836' });
    const leaf = new THREE.MeshLambertMaterial({ color: '#ffffff' });
    this.materials.push(wood, leaf);
    this.geometries.push(trunk, crown);
    const trunks = new THREE.InstancedMesh(trunk, wood, spots.length);
    const crowns = new THREE.InstancedMesh(crown, leaf, spots.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const colour = new THREE.Color();
    const rng = new Rng(97);
    spots.forEach(([x, y], i) => {
      const h = rng.range(5, 9);
      const r = h * rng.range(0.24, 0.32);
      trunks.setMatrixAt(i, m.compose(new THREE.Vector3(x, y, 0), q, new THREE.Vector3(1, 1, h * 0.55)));
      crowns.setMatrixAt(i, m.compose(new THREE.Vector3(x, y, h - r * 1.1), q, new THREE.Vector3(r, r, r * 1.25)));
      crowns.setColorAt(i, colour.setHSL(rng.range(0.24, 0.31), 0.24, rng.range(0.26, 0.36)));
    });
    for (const t of [trunks, crowns]) {
      t.castShadow = true;
      this.group.add(t);
    }
  }

  dispose(): void {
    this.group.traverse((o) => (o as THREE.InstancedMesh).isInstancedMesh && (o as THREE.InstancedMesh).dispose());
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    this.group.removeFromParent();
  }
}

/** A flat strip along a line, mitred at bends. */
function ribbon(w: MeshWriter, line: Pt[], half: number): void {
  if (line.length < 2) return;
  const sides = line.map((p, i): [Pt, Pt] => {
    const a = line[Math.max(0, i - 1)];
    const b = line[Math.min(line.length - 1, i + 1)];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const n: Pt = [(-(b[1] - a[1]) / l) * half, ((b[0] - a[0]) / l) * half];
    return [[p[0] + n[0], p[1] + n[1]], [p[0] - n[0], p[1] - n[1]]];
  });
  for (let i = 0; i + 1 < sides.length; i++) {
    const [l0, r0] = sides[i];
    const [l1, r1] = sides[i + 1];
    w.quad([...r0, 0], [...r1, 0], [...l1, 0], [...l0, 0], '#ffffff');
  }
}
