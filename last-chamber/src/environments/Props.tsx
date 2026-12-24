import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { useQuality } from '../hooks/useQuality';
import { Builder } from './builder';
import { L, side } from './layout';
import { useTex } from './textures';

/** Chair geometry pieces, in chair space (occupant faces +z). */
export function chairParts(frame: Builder, seat: Builder, at: [number, number, number], ry: number) {
  frame.origin(at, ry);
  seat.origin(at, ry);
  const r = 0.0125;
  for (const x of [-0.19, 0.19]) {
    frame.cyl(r, 0.43, [x, 0.215, 0.2], [0.05, 0, 0]);
    frame.tube([[x, 0, -0.24], [x, 0.24, -0.2], [x, 0.46, -0.17], [x, 0.72, -0.2], [x, 0.94, -0.25]], r, 14, 7);
    frame.cyl(r * 0.8, 0.4, [x, 0.2, 0], [Math.PI / 2 - 0.02, 0, 0]);
    frame.cyl(r, 0.38, [x, 0.42, 0.01], [Math.PI / 2, 0, 0]);
  }
  frame.cyl(r * 0.8, 0.38, [0, 0.2, 0], [0, 0, Math.PI / 2]);
  frame.cyl(r, 0.38, [0, 0.42, 0.2], [0, 0, Math.PI / 2]);
  seat.box(0.41, 0.024, 0.41, [0, 0.445, 0.015]);
  seat.box(0.4, 0.15, 0.016, [0, 0.84, -0.232], [-0.14, 0, 0]);
  seat.box(0.4, 0.07, 0.016, [0, 0.66, -0.2], [-0.1, 0, 0]);
}

/** Everything in the room that never moves, merged into three draw calls. */
export function StaticProps() {
  const q = useQuality();
  const [ma, mrm, mn, wa, wn, wr] = useTex(['metal_a', 'metal_rm', 'metal_n', 'wood_a', 'wood_n', 'wood_r'], [{ srgb: true }, {}, {}, { srgb: true }]);
  const geo = useMemo(() => {
    const metal = new Builder(), wood = new Builder(), dull = new Builder();
    // table
    const t = L.table;
    wood.box(t.w, t.thick, t.l, [0, t.top - t.thick / 2, 0]);
    metal.box(t.w - 0.1, 0.05, 0.03, [0, t.top - 0.07, t.l / 2 - 0.07]).box(t.w - 0.1, 0.05, 0.03, [0, t.top - 0.07, -t.l / 2 + 0.07]);
    for (const x of [-1, 1]) {
      metal.box(0.03, 0.05, t.l - 0.14, [x * (t.w / 2 - 0.06), t.top - 0.07, 0]);
      for (const z of [-1, 1]) metal.box(0.045, t.top - 0.05, 0.045, [x * (t.w / 2 - 0.06), (t.top - 0.05) / 2, z * (t.l / 2 - 0.07)]);
      metal.box(0.025, 0.025, t.l - 0.18, [x * (t.w / 2 - 0.06), 0.14, 0]);
    }
    metal.box(t.w - 0.14, 0.025, 0.025, [0, 0.14, 0]);
    for (const x of [-1, 1]) for (const z of [-1, 1]) metal.cyl(0.009, 0.008, [x * 0.38, t.top + 0.001, z * 0.6], undefined, 8);
    // players' chairs
    for (const s of [0, 1] as const) chairParts(metal, wood, [0, 0, side(s) * (L.seatZ + 0.02)], s === 0 ? Math.PI : 0);
    metal.origin([0, 0, 0]);
    wood.origin([0, 0, 0]);
    // ventilation duct with flanges and grilles
    const v = L.vent;
    metal.box(v.w, v.h, v.l, [v.x, v.y, v.z]);
    for (let i = 0; i <= 4; i++) metal.box(v.w + 0.035, v.h + 0.035, 0.03, [v.x, v.y, v.z - v.l / 2 + (i * v.l) / 4]);
    dull.box(0.36, 0.26, 0.02, [v.x, v.y, v.z - v.l / 2 - 0.012]);
    for (let i = 0; i < 7; i++) metal.box(0.36, 0.022, 0.03, [v.x, v.y - 0.11 + i * 0.037, v.z - v.l / 2 - 0.03], [0.6, 0, 0]);
    for (let i = 0; i < 9; i++) metal.box(0.012, 0.022, 0.3, [v.x + v.w / 2 + 0.006, v.y - 0.1 + i * 0.025, 0.6], [0, 0, 0.6]);
    // pipes along the other wall
    const px = L.room.w / 2 - 0.09;
    metal.cyl(0.045, L.room.l, [px, 2.3, 0], [Math.PI / 2, 0, 0], 12).cyl(0.026, L.room.l, [px + 0.02, 2.15, 0], [Math.PI / 2, 0, 0], 10);
    for (const z of [-1.9, 1.95]) {
      metal.cyl(0.045, 2.3, [px, 1.15, z], undefined, 12).cyl(0.062, 0.05, [px, 1.0, z], undefined, 12).cyl(0.062, 0.05, [px, 2.24, z], undefined, 12);
    }
    metal.cyl(0.026, 1.35, [px + 0.02, 1.48, 1.75], undefined, 10);
    metal.add(new THREE.TorusGeometry(0.075, 0.009, 6, 20), { at: [px - 0.12, 0.98, -1.9], rot: [0, Math.PI / 2, 0] });
    metal.cyl(0.008, 0.13, [px - 0.06, 0.98, -1.9], [0, 0, Math.PI / 2]).cyl(0.006, 0.15, [px - 0.12, 0.98, -1.9]).cyl(0.006, 0.15, [px - 0.12, 0.98, -1.9], [Math.PI / 2, 0, 0]);
    // pipe brackets
    for (let i = 0; i < 5; i++) metal.box(0.1, 0.02, 0.03, [px + 0.03, 2.245, -2.4 + i * 1.2]);
    // shelf and its clutter
    const s = L.shelf;
    for (let i = 0; i < 4; i++) metal.box(s.w, 0.022, s.d, [s.x, 0.12 + i * 0.56, s.z]);
    for (const x of [-1, 1]) for (const z of [-1, 1]) metal.box(0.03, s.h, 0.03, [s.x + (x * s.w) / 2, s.h / 2, s.z + z * (s.d / 2 - 0.02)]);
    const [y0, y1, y2, y3] = [0, 1, 2, 3].map((i) => 0.131 + i * 0.56);
    dull.box(0.45, 0.28, 0.3, [s.x + 0.4, y0 + 0.14, s.z], [0, 0.1, 0]).box(0.5, 0.26, 0.3, [s.x - 0.3, y1 + 0.13, s.z], [0, -0.07, 0]);
    for (let i = 0; i < 9; i++) dull.box(0.035 + (i % 3) * 0.01, 0.24 + (i % 4) * 0.018, 0.2, [s.x + 0.02 + i * 0.055, y2 + 0.125, s.z], [0, 0, i > 6 ? -0.16 : 0]);
    for (const [x, r, h] of [[-0.62, 0.05, 0.16], [-0.48, 0.045, 0.19], [-0.35, 0.05, 0.15]]) dull.cyl(r, h, [s.x + x, y2 + h / 2, s.z + 0.02], undefined, 12);
    dull.sphere(0.075, [s.x - 0.45, y3 + 0.09, s.z - 0.02], 14).cyl(0.03, 0.05, [s.x - 0.45, y3 + 0.02, s.z - 0.02]);
    dull.box(0.3, 0.12, 0.22, [s.x + 0.35, y3 + 0.06, s.z], [0, 0.4, 0]);
    metal.cyl(0.09, 0.24, [s.x - 0.15, y0 + 0.12, s.z - 0.03], undefined, 14, 0.075);
    // breaker cabinet, conduit up to the ceiling
    const c = L.cabinet;
    metal.box(c.w, c.h, c.d, [c.x, c.y + c.h / 2, c.z]).box(c.w - 0.06, c.h - 0.06, 0.02, [c.x, c.y + c.h / 2, c.z - c.d / 2 - 0.008]);
    metal.box(0.025, 0.12, 0.03, [c.x + 0.27, c.y + 0.5, c.z - c.d / 2 - 0.03]);
    for (const x of [-0.18, -0.08, 0.14]) metal.cyl(0.014, L.room.h - c.y - c.h, [c.x + x, (L.room.h + c.y + c.h) / 2, c.z + 0.05], undefined, 8);
    // door frame
    const d = L.door;
    for (const x of [-1, 1]) metal.box(0.09, d.h + 0.08, 0.12, [d.x + x * (d.w / 2 + 0.045), (d.h + 0.08) / 2, d.z + 0.05]);
    metal.box(d.w + 0.18, 0.09, 0.12, [d.x, d.h + 0.045, d.z + 0.05]);
    // lower crate; the upper one belongs to the anomalies
    const k = L.crates[0];
    wood.origin([k.x, 0, k.z], k.rot);
    crate(wood, k.w, k.h, k.d);
    wood.origin([0, 0, 0]);
    // floor drain, coat hooks, bucket, cable
    metal.add(new THREE.CircleGeometry(0.11, 20), { at: [1.05, 0.004, 0.2], rot: [-Math.PI / 2, 0, 0] });
    for (let i = -3; i <= 3; i++) dull.box(0.012, 0.004, 0.17 - Math.abs(i) * 0.02, [1.05 + i * 0.026, 0.006, 0.2]);
    metal.cyl(0.13, 0.24, [1.95, 0.12, 2.0], undefined, 16, 0.1);
    dull.tube([[0, 2.68, 0.3], [0.5, 2.6, 0.7], [1.2, 2.63, 1.2], [2.2, 2.55, 1.6]], 0.008, 30, 5);
    dull.tube([[-1.9, 0.01, 0.4], [-1.5, 0.012, 0.9], [-1.75, 0.012, 1.5], [-1.25, 0.012, 2.1], [-1.35, 0.012, 2.8]], 0.009, 40, 5);
    return { metal: metal.build(), wood: wood.build(), dull: dull.build() };
  }, []);
  const mat = useMemo(() => {
    const n = (t: THREE.Texture) => (q.normals ? t : null);
    return {
      metal: new THREE.MeshStandardMaterial({ map: ma, roughnessMap: mrm, metalnessMap: mrm, normalMap: n(mn), color: '#5c635f', metalness: 0.75, roughness: 1 }),
      wood: new THREE.MeshStandardMaterial({ map: wa, roughnessMap: wr, normalMap: n(wn), color: '#c9bfb3', roughness: 1 }),
      dull: new THREE.MeshStandardMaterial({ color: '#2f2b26', roughness: 0.92 }),
    };
  }, [q.normals, ma, mrm, mn, wa, wr, wn]);
  useEffect(() => () => Object.values(geo).forEach((g) => g.dispose()), [geo]);
  useEffect(() => () => Object.values(mat).forEach((m) => m.dispose()), [mat]);
  return (Object.keys(geo) as (keyof typeof geo)[]).map((k) => <mesh key={k} geometry={geo[k]} material={mat[k]} castShadow={k !== 'dull'} receiveShadow />);
}

export function crate(b: Builder, w: number, h: number, d: number) {
  b.box(w - 0.03, h - 0.02, d - 0.03, [0, h / 2, 0]);
  for (const y of [0.035, h - 0.035]) {
    for (const z of [-1, 1]) b.box(w, 0.055, 0.018, [0, y, (z * d) / 2]);
    for (const x of [-1, 1]) b.box(0.018, 0.055, d, [(x * w) / 2, y, 0]);
  }
  for (const x of [-1, 1]) for (const z of [-1, 1]) b.box(0.05, h, 0.05, [x * (w / 2 - 0.02), h / 2, z * (d / 2 - 0.02)]);
}
