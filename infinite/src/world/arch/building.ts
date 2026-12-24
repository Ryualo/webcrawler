import { Rng } from '../../core/rng';
import type { Theme } from '../../core/types';
import { Builder, FACE, L, RGB } from './builder';
import { buildPassage, P_H, P_HALF, P_L } from './passage';
import { addLight, Ctx, PAL, tint } from './context';

export type FacadeStyle = 'grid' | 'ribbon' | 'fins' | 'loggia' | 'punched' | 'deep';

export interface BuildingSpec {
  w: number;
  d: number;
  floors: number;
  floorH: number;
  bay: number;
  style: FacadeStyle;
  sideStyle?: FacadeStyle | 'blank';
  layer: number;
  color: RGB;
  accent: RGB;
  ground: 'solid' | 'pilotis' | 'arcade';
  groundH: number;
  seed: number;
  /** Interior theme; makes the building enterable from front and back. */
  theme?: Theme;
  /** Extend foundations this far below the base. */
  depth?: number;
  roof?: boolean;
  /** Raise the floor above its surroundings and add a step at each door. */
  lift?: number;
  /** Extra floors and additions gained through reconstruction. */
  feature?: number;
}

/** Facade on the plane z = 0 of the current frame, facing -z, spanning x0..x1 from y0 up. */
function facade(b: Builder, s: BuildingSpec, x0: number, x1: number, y0: number, floors: number, style: FacadeStyle | 'blank', rng: Rng) {
  const W = x1 - x0;
  const H = floors * s.floorH;
  if (style === 'blank') {
    b.set(s.layer, s.color, 0.12);
    b.quad([x1, y0, 0], [x0, y0, 0], [x0, y0 + H, 0], [x1, y0 + H, 0]);
    // A single vertical strip of small windows, off centre.
    const sx = x0 + W * rng.float(0.25, 0.75);
    for (let f = 0; f < floors; f++) {
      const y = y0 + f * s.floorH + 1.2;
      b.set(L.GLASS, [rng.next(), rng.next(), 0.5], 0.9, rng.next());
      b.quad([sx + 0.5, y, -0.02], [sx - 0.5, y, -0.02], [sx - 0.5, y + 1.1, -0.02], [sx + 0.5, y + 1.1, -0.02], [1, 0, 0, 0, 0, 1, 1, 1]);
      b.set(s.layer, s.color);
      b.box(sx - 0.62, y - 0.12, -0.12, sx + 0.62, y, 0, FACE.PZ);
    }
    return;
  }
  const nx = Math.max(1, Math.round(W / s.bay));
  const bw = W / nx;
  let rec = 0.45, pier = 0.36, sp = 1.05, proud = 0;
  if (style === 'ribbon') { pier = 0.09; sp = 1.45; rec = 0.35; proud = 0.12; }
  if (style === 'fins') { pier = 0.22; sp = 0.5; rec = 0.95; }
  if (style === 'loggia') { pier = 0.26; sp = 0.32; rec = 1.35; }
  if (style === 'punched') { pier = bw * 0.52; sp = s.floorH * 0.5; rec = 0.3; }
  if (style === 'deep') { pier = 0.62; sp = 1.2; rec = 0.85; }

  // Glass, one pane per bay so that each can have its own life.
  for (let f = 0; f < floors; f++) {
    const ya = y0 + f * s.floorH + (style === 'loggia' ? sp : sp * 0.72);
    const yb = y0 + (f + 1) * s.floorH - (style === 'loggia' ? 0 : sp * 0.28);
    for (let i = 0; i < nx; i++) {
      const xa = x0 + i * bw + pier / 2, xb = x0 + (i + 1) * bw - pier / 2;
      b.set(L.GLASS, [rng.next(), rng.next(), 0.5], 0.9, rng.next());
      b.quad([xb, ya, rec], [xa, ya, rec], [xa, yb, rec], [xb, yb, rec], [1, 0, 0, 0, 0, 1, 1, 1]);
    }
  }
  b.ghost(() => {
    // Spandrels.
    b.set(s.layer, s.color, 0.12);
    for (let f = 0; f <= floors; f++) {
      const c = y0 + f * s.floorH;
      const lo = f === 0 ? c : c - (style === 'loggia' ? 0 : sp * 0.28);
      const hi = f === floors ? c + 0.35 : c + (style === 'loggia' ? sp : sp * 0.72);
      b.box(x0, lo, -proud, x1, hi, rec + 0.1, FACE.PZ | FACE.NX | FACE.PX);
    }
    // Piers or fins.
    const pz = style === 'ribbon' ? rec - 0.12 : style === 'fins' ? -0.15 : 0.02;
    b.set(style === 'ribbon' ? L.METAL : s.layer, style === 'ribbon' ? PAL.dark : tint(rng, s.color, 0.06), 0.15);
    for (let i = 0; i <= nx; i++) {
      const cx = x0 + i * bw;
      const a = Math.max(x0, cx - pier / 2), z = Math.min(x1, cx + pier / 2);
      b.box(a, y0, pz, z, y0 + H, rec + 0.1, FACE.PZ | FACE.NY | FACE.PY);
    }
    if (style === 'loggia') {
      // Balcony parapets; some have been closed in.
      for (let f = 0; f < floors; f++)
        for (let i = 0; i < nx; i++) {
          const xa = x0 + i * bw + pier / 2, xb = x0 + (i + 1) * bw - pier / 2;
          const y = y0 + f * s.floorH + sp;
          const r = rng.next();
          b.set(s.layer, r > 0.86 ? s.accent : s.color, 0.12);
          b.box(xa, y, -0.28, xb, y + 0.95, -0.14);
          b.box(xa, y - 0.18, -0.28, xb, y, 0, FACE.PZ);
        }
    }
  });
}

/**
 * Freestanding building centred on the current frame, front facing -z.
 * If `theme` is set it has two red doors, front and back, each opening onto a passage.
 */
export function building(c: Ctx, s: BuildingSpec) {
  const { b } = c;
  if (s.lift) {
    b.push(0, s.lift, 0);
    building(c, { ...s, lift: 0 });
    b.set(L.RAW, [0.6, 0.58, 0.55], 0.12);
    for (const side of [0, 1]) {
      b.push(0, 0, 0, side * Math.PI);
      b.box(-P_L / 2 - 2.4, -2, -s.d / 2 - 1.7, -P_L / 2 + 2.4, -s.lift / 2, -s.d / 2);
      b.pop();
    }
    b.pop();
    return;
  }
  const rng = new Rng(s.seed);
  const hw = s.w / 2, hd = s.d / 2;
  const depth = s.depth ?? 1.5;
  const gh = s.groundH;
  const floors = s.floors + (s.feature ? 1 : 0);
  const y1 = gh + floors * s.floorH;
  const enterable = !!s.theme;
  b.baseY = b.f.y;

  // Ground floor.
  if (s.ground === 'pilotis' && !enterable) {
    b.set(L.RAW, tint(rng, s.color), 0.12);
    const nx = Math.max(2, Math.round(s.w / 6)), nz = Math.max(2, Math.round(s.d / 6));
    for (let i = 0; i < nx; i++)
      for (let k = 0; k < nz; k++) {
        const x = -hw + 1 + (i / (nx - 1)) * (s.w - 2), z = -hd + 1 + (k / (nz - 1)) * (s.d - 2);
        b.taper(x, -depth, z, 0.7, gh + depth, 0.7, 1.05, 1.05);
      }
    // Lobby core.
    const cw = Math.min(5, s.w * 0.25);
    b.set(L.TILE, s.accent, 0.4);
    b.box(-cw, -depth, -hd * 0.35, cw, gh, hd * 0.35, FACE.NY | FACE.PY);
    b.set(L.RAW, s.color);
    b.quad([-hw, gh, -hd], [hw, gh, -hd], [hw, gh, hd], [-hw, gh, hd]);
    addLight(c, 0, gh - 0.6, -hd * 0.35 - 1.5, [1, 0.78, 0.5], 5, 12, 1);
  } else {
    // Four walls; door gaps front and back when enterable.
    const doorX = enterable ? -P_L / 2 : 0;
    b.set(s.layer === L.PLASTER ? L.RAW : s.layer, tint(rng, [s.color[0] * 0.86, s.color[1] * 0.86, s.color[2] * 0.86]), 0.14);
    for (const side of [0, 1]) {
      b.push(0, 0, 0, side * Math.PI);
      if (enterable) {
        b.box(-hw, -depth, -hd, doorX - P_HALF, gh, -hd + 0.4, FACE.NY);
        b.box(doorX + P_HALF, -depth, -hd, hw, gh, -hd + 0.4, FACE.NY);
        b.box(doorX - P_HALF, P_H, -hd, doorX + P_HALF, gh, -hd + 0.4);
        b.box(doorX - P_HALF, -depth, -hd - 0.02, doorX + P_HALF, 0.02, -hd + 0.4);
      } else b.box(-hw, -depth, -hd, hw, gh, -hd + 0.4, FACE.NY);
      b.pop();
    }
    b.box(-hw, -depth, -hd, -hw + 0.4, gh, hd, FACE.NY);
    b.box(hw - 0.4, -depth, -hd, hw, gh, hd, FACE.NY);
    if (s.ground === 'arcade') {
      // Colonnade standing in front of the wall, front and back.
      for (const side of [0, 1]) {
        b.push(0, 0, 0, side * Math.PI);
        const n = Math.max(2, Math.round(s.w / 5));
        b.set(s.layer, tint(rng, s.color), 0.14);
        for (let i = 0; i <= n; i++) {
          const x = -hw + 0.5 + (i / n) * (s.w - 1);
          if (enterable && Math.abs(x - doorX) < 1.6) continue;
          b.block(x, -depth, -hd - 2.4, 0.8, gh + depth, 0.8);
        }
        b.box(-hw, gh - 0.9, -hd - 3, hw, gh, -hd, FACE.PZ);
        b.pop();
      }
    } else {
      // Shopfront recesses and a base course.
      b.ghost(() => {
        for (const side of [0, 1]) {
          b.push(0, 0, 0, side * Math.PI);
          const n = Math.max(1, Math.round(s.w / 5.2));
          const bw = s.w / n;
          for (let i = 0; i < n; i++) {
            const xa = -hw + i * bw + 0.7, xb = xa + bw - 1.4;
            if (enterable && xb > doorX - 1.8 && xa < doorX + 1.8) continue;
            if (rng.chance(0.25)) continue;
            b.set(L.GLASS, [rng.next(), rng.next(), 0.5], 0.9, rng.next() * 0.9);
            const top = Math.min(gh - 0.6, 3);
            b.quad([xb, 0.7, -hd - 0.03], [xa, 0.7, -hd - 0.03], [xa, top, -hd - 0.03], [xb, top, -hd - 0.03], [2, 0, 0, 0, 0, 1, 2, 1]);
            b.set(L.METAL, PAL.dark, 0.4);
            b.box(xa - 0.08, 0.6, -hd - 0.1, xb + 0.08, 0.7, -hd, FACE.PZ);
            b.box(xa - 0.08, top, -hd - 0.1, xb + 0.08, top + 0.1, -hd, FACE.PZ);
          }
          b.pop();
        }
      });
    }
  }

  if (enterable) {
    for (const side of [0, 1]) {
      b.push(0, 0, 0, side * Math.PI);
      b.push(-P_L / 2, 0.02, -hd + 0.4, 0);
      buildPassage(b, `b:${c.id}:${side}`, { theme: s.theme, hasDoor: true }, c.passages, c.lights);
      b.pop();
      // Door surround and canopy: the only warm-coloured thing on the facade.
      const dx = -P_L / 2;
      b.set(L.PANEL, tint(rng, [s.color[0] * 0.78, s.color[1] * 0.78, s.color[2] * 0.78]), 0.2);
      b.box(dx - P_HALF - 0.45, 0, -hd - 0.35, dx - P_HALF, P_H + 0.4, -hd);
      b.box(dx + P_HALF, 0, -hd - 0.35, dx + P_HALF + 0.45, P_H + 0.4, -hd);
      b.box(dx - P_HALF - 0.9, P_H + 0.4, -hd - 1.7, dx + P_HALF + 0.9, P_H + 0.62, -hd);
      addLight(c, dx, P_H + 0.2, -hd - 0.9, [1, 0.62, 0.36], 4.5, 9, 1);
      b.ghost(() => {
        b.set(L.FLAT, [1, 0.7, 0.42], 0, 0.75);
        b.box(dx - 0.4, P_H + 0.36, -hd - 1, dx + 0.4, P_H + 0.4, -hd - 0.7);
      });
      b.pop();
    }
  }

  // Upper floors.
  const side = s.sideStyle ?? s.style;
  const faces: [number, number, number, FacadeStyle | 'blank'][] = [
    [0, s.w, hd, s.style],
    [Math.PI, s.w, hd, s.style],
    [Math.PI / 2, s.d, hw, side],
    [-Math.PI / 2, s.d, hw, side],
  ];
  for (const [yaw, len, dist, st] of faces) {
    b.push(0, 0, 0, yaw);
    b.push(0, 0, -dist, 0);
    facade(b, s, -len / 2, len / 2, gh, floors, st, rng);
    b.pop();
    b.pop();
  }
  b.colBox(-hw, gh, -hd, hw, y1, hd);
  // Corner posts tidy the recesses where two facades meet.
  b.ghost(() => {
    b.set(s.layer, s.color, 0.12);
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) b.box(Math.min(sx * hw, sx * (hw - 0.5)), gh, Math.min(sz * hd, sz * (hd - 0.5)), Math.max(sx * hw, sx * (hw - 0.5)), y1 + 0.35, Math.max(sz * hd, sz * (hd - 0.5)));
  });

  // Roof: parapet, plant rooms, tanks, masts.
  if (s.roof !== false) {
    b.ghost(() => {
      b.set(L.RAW, tint(rng, [0.42, 0.41, 0.4]), 0.08);
      b.quad([-hw, y1 + 0.2, hd], [hw, y1 + 0.2, hd], [hw, y1 + 0.2, -hd], [-hw, y1 + 0.2, -hd]);
      b.set(s.layer, s.color, 0.12);
      const ph = 0.9;
      b.box(-hw, y1 + 0.2, -hd, hw, y1 + ph, -hd + 0.3);
      b.box(-hw, y1 + 0.2, hd - 0.3, hw, y1 + ph, hd);
      b.box(-hw, y1 + 0.2, -hd, -hw + 0.3, y1 + ph, hd);
      b.box(hw - 0.3, y1 + 0.2, -hd, hw, y1 + ph, hd);
      const n = rng.int(1, 3);
      for (let i = 0; i < n; i++) {
        const bx = rng.float(-hw * 0.6, hw * 0.6), bz = rng.float(-hd * 0.35, hd * 0.35);
        b.set(rng.chance(0.5) ? s.layer : L.METAL, tint(rng, s.color, 0.1), 0.15);
        if (rng.chance(0.7)) b.block(bx, y1, bz, rng.float(3, 6), rng.float(2.2, 4.4), rng.float(2.5, 4.5));
        else b.cyl(bx, y1, bz, 1.5, 1.5, rng.float(2, 3.4), 14);
      }
      if (s.feature) {
        // Something new on the roof: a small room with a lit window.
        b.set(L.PLASTER, PAL.vermilion, 0.2);
        b.block(hw * 0.35, y1 + 0.2, 0, 4.4, 3, 4.4);
        b.set(L.FLAT, [1, 0.74, 0.42], 0, 0.8);
        b.quad([hw * 0.35 + 0.6, y1 + 1.1, -2.24], [hw * 0.35 - 0.6, y1 + 1.1, -2.24], [hw * 0.35 - 0.6, y1 + 2.4, -2.24], [hw * 0.35 + 0.6, y1 + 2.4, -2.24]);
      } else if (rng.chance(0.4)) {
        b.set(L.METAL, PAL.steel, 0.4);
        b.bar([hw * 0.5, y1, 0], [hw * 0.5, y1 + rng.float(6, 13), 0], 0.14);
      }
    });
  }
}
