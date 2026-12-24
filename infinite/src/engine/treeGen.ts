import * as THREE from 'three';
import { Rng } from '../core/rng';

type V = [number, number, number];
const add = (a: V, b: V, s = 1): V => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const norm = (a: V): V => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

interface Shape { trunk: number; radius: number; limbs: number; limbLen: number; up: number; blob: number; cards: number; card: number; column?: boolean; bare?: boolean; droop?: number }
const SHAPES: Shape[] = [
  { trunk: 2.7, radius: 0.3, limbs: 6, limbLen: 3.1, up: 0.55, blob: 1.75, cards: 24, card: 1.45 }, // red
  { trunk: 3.6, radius: 0.19, limbs: 6, limbLen: 2.1, up: 1.05, blob: 1.35, cards: 20, card: 1.15 }, // ochre
  { trunk: 2.5, radius: 0.36, limbs: 7, limbLen: 2.7, up: 0.75, blob: 1.7, cards: 24, card: 1.35 }, // olive
  { trunk: 1.4, radius: 0.26, limbs: 9, limbLen: 1.0, up: 2.2, blob: 1.05, cards: 17, card: 1.1, column: true }, // poplar
  { trunk: 2.9, radius: 0.27, limbs: 7, limbLen: 2.7, up: 0.8, blob: 0, cards: 0, card: 0, bare: true }, // bare
  { trunk: 2.3, radius: 0.22, limbs: 6, limbLen: 2.4, up: 0.65, blob: 1.45, cards: 22, card: 1.2 }, // white
];

export interface TreeMesh { bark: THREE.BufferGeometry; leaf: THREE.BufferGeometry | null; height: number }

/** Grows one tree. LOD 0 is for standing under, LOD 1 for everything else and for shadows. */
export function growTree(species: number, lod: number): TreeMesh {
  const sh = SHAPES[species];
  const rng = new Rng(1000 + species * 7);
  const bp: number[] = [], bn: number[] = [], bu: number[] = [], bf: number[] = [], bi: number[] = [];
  const lp: number[] = [], ln: number[] = [], lu: number[] = [], lf: number[] = [], li: number[] = [];
  const sides = lod ? 4 : 7;
  const ends: { p: V; r: number }[] = [];

  const tube = (pts: V[], rad: number[], flexA: number, flexB: number) => {
    const base = bp.length / 3;
    let len = 0;
    for (let i = 0; i < pts.length; i++) {
      const d = norm(add(pts[Math.min(i + 1, pts.length - 1)], pts[Math.max(0, i - 1)], -1));
      const s = norm(Math.abs(d[1]) > 0.95 ? cross(d, [1, 0, 0]) : cross(d, [0, 1, 0]));
      const t = cross(s, d);
      if (i) len += Math.hypot(...add(pts[i], pts[i - 1], -1));
      for (let k = 0; k <= sides; k++) {
        const a = (k / sides) * Math.PI * 2, c = Math.cos(a), q = Math.sin(a);
        const n: V = [s[0] * c + t[0] * q, s[1] * c + t[1] * q, s[2] * c + t[2] * q];
        bp.push(...add(pts[i], n, rad[i]));
        bn.push(...n);
        bu.push((k / sides) * 1.6, len);
        bf.push(flexA + ((flexB - flexA) * i) / (pts.length - 1));
      }
    }
    for (let i = 0; i < pts.length - 1; i++)
      for (let k = 0; k < sides; k++) {
        const a = base + i * (sides + 1) + k, b = a + sides + 1;
        bi.push(a, a + 1, b, b, a + 1, b + 1);
      }
  };

  // Trunk, with a flare at the root and a slight wander.
  const wob = rng.float(0, 6), H = sh.column ? 10.5 : sh.trunk + 1.4;
  const tp: V[] = [], tr: number[] = [];
  const segs = sh.column ? 7 : 5;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    tp.push([Math.sin(wob + t * 2.4) * 0.17 * t, -0.35 + t * (H + 0.35), Math.cos(wob + t * 2) * 0.15 * t]);
    tr.push(sh.radius * (i === 0 ? 1.65 : 1 - t * (sh.column ? 0.85 : 0.5)));
  }
  tube(tp, tr, 0, 0.12);

  for (let l = 0; l < sh.limbs; l++) {
    const f = l / sh.limbs;
    const at = sh.column ? 0.16 + f * 0.8 : 0.62 + f * 0.38;
    const k = at * segs, i0 = Math.min(segs - 1, Math.floor(k));
    const s = add(tp[i0], add(tp[i0 + 1], tp[i0], -1), k - i0);
    const a = l * 2.4 + rng.float(-0.35, 0.35);
    const out = sh.limbLen * (sh.column ? 1 - f * 0.55 : rng.float(0.8, 1.15) * (1 - f * 0.25));
    const rise = sh.up * out * rng.float(0.75, 1.25) + (sh.column ? 0 : f * 1.7);
    const mid: V = [s[0] + Math.sin(a) * out * 0.55, s[1] + rise * 0.42, s[2] + Math.cos(a) * out * 0.55];
    const end: V = [s[0] + Math.sin(a + 0.15) * out, s[1] + rise, s[2] + Math.cos(a + 0.15) * out];
    const r0 = sh.radius * (sh.column ? 0.22 : 0.48);
    tube([s, mid, end], [r0, r0 * 0.66, r0 * 0.3], 0.1, 0.45);
    ends.push({ p: end, r: 1 });
    const subs = sh.bare ? 4 : sh.column ? 0 : 2;
    for (let q = 0; q < subs; q++) {
      const b = a + (q % 2 ? 1 : -1) * rng.float(0.5, 1.15);
      const from = q < 2 ? mid : end;
      const L = out * rng.float(0.45, 0.72);
      const e: V = [from[0] + Math.sin(b) * L, from[1] + L * rng.float(0.35, 0.95), from[2] + Math.cos(b) * L];
      const m: V = add(from, add(e, from, -1), 0.5);
      m[1] += 0.12 * L;
      tube(lod && !sh.bare ? [from, e] : [from, m, e], lod && !sh.bare ? [r0 * 0.5, r0 * 0.15] : [r0 * 0.5, r0 * 0.33, r0 * 0.13], 0.3, 0.65);
      ends.push({ p: e, r: 0.8 });
      if (sh.bare)
        for (let w = 0; w < (lod ? 2 : 5); w++) {
          const c = b + rng.float(-1.2, 1.2), Q = L * rng.float(0.35, 0.65);
          const t: V = [e[0] + Math.sin(c) * Q, e[1] + Q * rng.float(-0.1, 0.8), e[2] + Math.cos(c) * Q];
          tube([w % 2 ? m : e, t], [r0 * 0.13, 0.008], 0.6, 0.9);
        }
    }
  }
  if (!sh.bare) ends.push({ p: add(tp[segs], [0, sh.column ? 0.4 : 1.5, 0]), r: sh.column ? 0.6 : 1.1 });

  if (sh.cards) {
    let cy = 0;
    for (const e of ends) cy += e.p[1];
    const C: V = [0, cy / ends.length - 0.4, 0];
    const maxR = Math.max(...ends.map((e) => Math.hypot(...add(e.p, C, -1)))) + sh.blob * 0.6;
    const n = lod ? Math.max(4, Math.round(sh.cards * 0.27)) : sh.cards;
    const size = lod ? sh.card * 1.75 : sh.card;
    for (const e of ends) {
      const R = sh.blob * (0.75 + e.r * 0.35);
      for (let i = 0; i < n; i++) {
        // Even spread over a flattened shell.
        const y = 1 - (2 * (i + 0.5)) / n, q = Math.sqrt(1 - y * y), a = i * 2.39996 + rng.float(-0.3, 0.3);
        const dir: V = [Math.cos(a) * q, y, Math.sin(a) * q];
        const rr = R * rng.float(0.5, 1);
        const p: V = [e.p[0] + dir[0] * rr, e.p[1] + dir[1] * rr * 0.72, e.p[2] + dir[2] * rr];
        const face = norm([dir[0] + rng.float(-0.7, 0.7), dir[1] + rng.float(-0.4, 0.9), dir[2] + rng.float(-0.7, 0.7)]);
        let t = norm(cross(face, [rng.float(-1, 1), rng.float(0.2, 1), rng.float(-1, 1)]));
        if (!Number.isFinite(t[0])) t = [1, 0, 0];
        const b = cross(face, t);
        const s = size * rng.float(0.75, 1.2) * 0.5;
        const oc = add(p, C, -1);
        const depth = Math.min(1, Math.hypot(...oc) / maxR);
        const nn = norm([oc[0] * 0.7 + dir[0], oc[1] * 0.7 + dir[1] + 0.35, oc[2] * 0.7 + dir[2]]);
        const m = 0.4 + 0.6 * depth;
        const base = lp.length / 3;
        for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          lp.push(p[0] + (t[0] * u + b[0] * v) * s, p[1] + (t[1] * u + b[1] * v) * s, p[2] + (t[2] * u + b[2] * v) * s);
          ln.push(nn[0] * m, nn[1] * m, nn[2] * m);
          lu.push(u * 0.5 + 0.5, v * 0.5 + 0.5);
          lf.push(0.5 + 0.4 * depth + (v > 0 ? 0.1 : 0));
        }
        li.push(base, base + 1, base + 2, base, base + 2, base + 3);
      }
    }
  }
  const geo = (p: number[], n: number[], u: number[], f: number[], i: number[]) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
    g.setAttribute('flex', new THREE.Float32BufferAttribute(f, 1));
    g.setIndex(i);
    return g;
  };
  return { bark: geo(bp, bn, bu, bf, bi), leaf: lp.length ? geo(lp, ln, lu, lf, li) : null, height: H + 4 };
}
