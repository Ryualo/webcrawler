import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

type Placement = { at?: [number, number, number]; rot?: [number, number, number] };

/** Collects simple solids into one geometry, so a whole shelf of clutter is one draw call. */
export class Builder {
  private parts: THREE.BufferGeometry[] = [];
  constructor(private base = new THREE.Matrix4()) {}

  /** Everything added after this is relative to the given transform. */
  origin(at: [number, number, number], ry = 0) {
    this.base = new THREE.Matrix4().makeRotationY(ry).setPosition(...at);
    return this;
  }
  add(g: THREE.BufferGeometry, { at = [0, 0, 0], rot = [0, 0, 0] }: Placement = {}) {
    const p = g.index ? g.toNonIndexed() : g;
    if (p !== g) g.dispose();
    for (const k of Object.keys(p.attributes)) if (!['position', 'normal', 'uv'].includes(k)) p.deleteAttribute(k);
    p.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...rot)).setPosition(...at));
    p.applyMatrix4(this.base);
    this.parts.push(p);
    return this;
  }
  /** Box whose UVs are in metres, so textures keep their scale. */
  box(w: number, h: number, d: number, at: [number, number, number], rot?: [number, number, number]) {
    const g = new THREE.BoxGeometry(w, h, d);
    const uv = g.attributes.uv;
    const size = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
    for (let i = 0; i < uv.count; i++) {
      const [a, b] = size[Math.floor(i / 4)];
      uv.setXY(i, uv.getX(i) * a + at[0] * 0.37, uv.getY(i) * b + at[2] * 0.61);
    }
    return this.add(g, { at, rot });
  }
  cyl(r: number, len: number, at: [number, number, number], rot?: [number, number, number], seg = 10, r2 = r) {
    return this.add(new THREE.CylinderGeometry(r, r2, len, seg), { at, rot });
  }
  sphere(r: number, at: [number, number, number], seg = 10) {
    return this.add(new THREE.SphereGeometry(r, seg, Math.ceil(seg * 0.7)), { at });
  }
  tube(points: [number, number, number][], r: number, seg = 24, sides = 6) {
    return this.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), seg, r, sides));
  }
  build() {
    const g = mergeGeometries(this.parts, false)!;
    for (const p of this.parts) p.dispose();
    this.parts = [];
    g.computeBoundingSphere();
    return g;
  }
}
