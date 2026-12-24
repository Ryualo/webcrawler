import { Rng } from '../../core/rng';
import type { WorldObject } from '../../core/types';
import { Builder, FACE, L } from './builder';
import { addEmitter, addLight, Ctx, PAL, tint } from './context';

/** Bake one discoverable object into the mesh at its own position. */
export function buildObject(b: Builder, o: WorldObject) {
  const rng = new Rng(o.seed);
  b.push(o.x - b.f.x, o.y - b.f.y, o.z - b.f.z, o.yaw - b.f.yaw);
  const baseY = b.baseY;
  b.baseY = o.y;
  switch (o.kind) {
    case 'bench': {
      const style = o.seed % 3;
      if (style === 0) {
        b.set(L.RAW, [0.6, 0.58, 0.55], 0.12);
        b.block(-0.7, 0, 0, 0.28, 0.42, 0.44);
        b.block(0.7, 0, 0, 0.28, 0.42, 0.44);
        b.set(L.RAW, [0.68, 0.66, 0.62], 0.15);
        b.box(-1.05, 0.42, -0.27, 1.05, 0.52, 0.27);
      } else {
        b.set(L.METAL, PAL.dark, 0.4);
        for (const x of [-0.75, 0.75]) {
          b.block(x, 0, 0.02, 0.07, 0.44, 0.44);
          b.bar([x, 0.42, 0.2], [x, 0.9, 0.32], 0.06);
        }
        b.set(L.WOOD, style === 1 ? PAL.wood : [0.5, 0.12, 0.08], 0.25);
        for (let i = 0; i < 4; i++) b.box(-0.95, 0.44, -0.24 + i * 0.12, 0.95, 0.48, -0.15 + i * 0.12);
        b.ghost(() => {
          for (let i = 0; i < 3; i++) b.box(-0.95, 0.56 + i * 0.13, 0.24 + i * 0.035, 0.95, 0.65 + i * 0.13, 0.27 + i * 0.035);
        });
        b.colBox(-0.95, 0, -0.26, 0.95, 0.5, 0.32);
      }
      break;
    }
    case 'chair': {
      b.set(L.WOOD, o.seed % 4 === 0 ? PAL.vermilion : PAL.wood, 0.3);
      for (const x of [-0.2, 0.2]) for (const z of [-0.2, 0.2]) b.bar([x, 0, z], [x, z > 0 ? 0.95 : 0.45, z * (z > 0 ? 1.15 : 1)], 0.045);
      b.ghost(() => {
        b.box(-0.24, 0.44, -0.24, 0.24, 0.49, 0.24);
        b.box(-0.22, 0.72, 0.2, 0.22, 0.93, 0.23);
      });
      b.colBox(-0.24, 0, -0.24, 0.24, 0.5, 0.24);
      break;
    }
    case 'clock': {
      // Freestanding double-faced clock.
      b.set(L.METAL, PAL.dark, 0.45);
      b.cyl(0, 0, 0, 0.2, 0.09, 0.5, 10);
      b.cyl(0, 0.5, 0, 0.065, 0.055, 2.3, 8);
      b.ghost(() => {
        b.push(0, 3.2, 0);
        for (let i = 0; i < 20; i++) {
          const a = (i / 20) * 6.2832, e = ((i + 1) / 20) * 6.2832, r = 0.46;
          b.quad([Math.cos(a) * r, Math.sin(a) * r, 0.1], [Math.cos(a) * r, Math.sin(a) * r, -0.1], [Math.cos(e) * r, Math.sin(e) * r, -0.1], [Math.cos(e) * r, Math.sin(e) * r, 0.1]);
        }
        const h = rng.float(0, 6.28), m = rng.float(0, 6.28);
        for (const s of [1, -1]) {
          b.push(0, 0, 0, s > 0 ? 0 : Math.PI);
          b.set(L.FLAT, [0.95, 0.91, 0.8], 0.4, 0.28);
          for (let i = 0; i < 20; i++) {
            const a = (i / 20) * 6.2832, e = ((i + 1) / 20) * 6.2832, r = 0.42;
            b.quad([0, 0, 0.09], [Math.cos(a) * r, Math.sin(a) * r, 0.09], [Math.cos(e) * r, Math.sin(e) * r, 0.09], [0, 0, 0.09]);
          }
          b.set(L.FLAT, [0.05, 0.05, 0.05], 0.2);
          for (let i = 0; i < 12; i++) {
            const a = (i / 12) * 6.2832;
            b.bar([Math.cos(a) * 0.34, Math.sin(a) * 0.34, 0.1], [Math.cos(a) * 0.4, Math.sin(a) * 0.4, 0.1], 0.02);
          }
          b.bar([0, 0, 0.105], [Math.sin(h) * 0.22, Math.cos(h) * 0.22, 0.105], 0.035);
          b.bar([0, 0, 0.11], [Math.sin(m) * 0.34, Math.cos(m) * 0.34, 0.11], 0.022);
          b.pop();
        }
        b.pop();
      });
      break;
    }
    case 'sign': {
      b.set(L.METAL, PAL.steel, 0.4);
      b.cyl(0, 0, 0, 0.045, 0.045, 2.5, 6);
      b.ghost(() => {
        b.set(L.METAL, o.seed % 2 ? [0.12, 0.2, 0.2] : [0.72, 0.7, 0.66], 0.35);
        const n = 1 + (o.seed % 3);
        for (let i = 0; i < n; i++) {
          b.push(0, 2.2 - i * 0.34, 0, rng.float(-1.2, 1.2));
          b.box(0.02, 0, -0.02, 1.15, 0.26, 0.02);
          b.set(L.FLAT, [0.85, 0.83, 0.78], 0.2);
          b.box(0.12, 0.1, -0.026, rng.float(0.6, 1.02), 0.16, 0.026);
          b.set(L.METAL, [0.12, 0.2, 0.2], 0.35);
          b.pop();
        }
      });
      break;
    }
    case 'suitcase': {
      b.set(L.CARPET, tint(rng, [0.34, 0.2, 0.13], 0.2), 0.3);
      b.box(-0.36, 0, -0.12, 0.36, 0.5, 0.12, FACE.NY);
      b.ghost(() => {
        b.set(L.METAL, PAL.brass, 0.6);
        b.box(-0.2, 0.36, -0.135, -0.14, 0.42, 0.135);
        b.box(0.14, 0.36, -0.135, 0.2, 0.42, 0.135);
        b.set(L.FLAT, [0.12, 0.08, 0.06], 0.4);
        b.bar([-0.12, 0.5, 0], [-0.1, 0.56, 0], 0.03);
        b.bar([0.12, 0.5, 0], [0.1, 0.56, 0], 0.03);
        b.bar([-0.11, 0.56, 0], [0.11, 0.56, 0], 0.035);
      });
      break;
    }
    case 'shoes': {
      b.ghost(() => {
        b.set(L.FLAT, tint(rng, [0.13, 0.08, 0.06], 0.3), 0.5);
        for (const x of [-0.09, 0.09]) {
          b.taper(x, 0, 0, 0.1, 0.07, 0.28, 0.08, 0.24);
          b.taper(x, 0.05, 0.07, 0.09, 0.08, 0.12, 0.075, 0.1);
        }
      });
      break;
    }
    case 'note':
    case 'photo': {
      // Weighted down on a small stone block so it reads from a distance.
      b.set(L.PLASTER, [0.66, 0.64, 0.6], 0.15);
      b.taper(0, 0, 0, 0.46, 0.62, 0.46, 0.4, 0.4);
      b.ghost(() => {
        b.push(0, 0.625, 0, rng.float(-0.4, 0.4));
        b.set(L.FLAT, o.kind === 'note' ? [0.9, 0.86, 0.75] : [0.93, 0.92, 0.9], 0.3, 0.05);
        b.box(-0.12, 0, -0.155, 0.12, 0.006, 0.155);
        if (o.kind === 'photo') {
          b.set(L.FLAT, [0.2, 0.19, 0.2], 0.75);
          b.box(-0.095, 0.006, -0.11, 0.095, 0.008, 0.13);
        } else {
          b.set(L.FLAT, [0.22, 0.2, 0.25], 0.2);
          for (let i = 0; i < 6; i++) b.box(-0.09, 0.006, -0.12 + i * 0.035, rng.float(0.02, 0.09), 0.007, -0.113 + i * 0.035);
        }
        b.pop();
      });
      break;
    }
    case 'book': {
      b.set(L.RAW, [0.55, 0.53, 0.5], 0.12);
      b.block(0, 0, 0, 0.5, 0.5, 0.4);
      b.ghost(() => {
        const cols = [[0.35, 0.08, 0.07], [0.08, 0.14, 0.2], [0.2, 0.22, 0.12]] as const;
        let y = 0.5;
        for (let i = 0; i < 1 + (o.seed % 3); i++) {
          b.push(0, y, 0, rng.float(-0.5, 0.5));
          b.set(L.CARPET, cols[(o.seed + i) % 3], 0.3);
          b.box(-0.12, 0, -0.17, 0.12, 0.012, 0.17);
          b.box(-0.12, 0.042, -0.17, 0.12, 0.054, 0.17);
          b.box(-0.125, 0, -0.17, -0.11, 0.054, 0.17);
          b.set(L.FLAT, [0.85, 0.8, 0.68], 0.1);
          b.box(-0.11, 0.012, -0.16, 0.11, 0.042, 0.16);
          b.pop();
          y += 0.055;
        }
      });
      break;
    }
    case 'phone': {
      b.set(L.METAL, tint(rng, [0.5, 0.1, 0.07]), 0.5);
      b.box(-0.5, 0, 0.42, 0.5, 2.35, 0.48);
      b.box(-0.52, 0, -0.48, -0.46, 2.35, 0.48);
      b.box(0.46, 0, -0.48, 0.52, 2.35, 0.48);
      b.box(-0.56, 2.35, -0.52, 0.56, 2.5, 0.52);
      b.ghost(() => {
        b.set(L.FLAT, [1, 0.86, 0.6], 0.3, 0.6);
        b.box(-0.3, 2.31, -0.3, 0.3, 2.35, 0.3);
        b.set(L.METAL, PAL.dark, 0.6);
        b.box(-0.2, 1.1, 0.28, 0.2, 1.62, 0.42);
        b.box(-0.26, 1.2, 0.2, -0.2, 1.46, 0.27);
      });
      break;
    }
    case 'mirror': {
      b.set(L.WOOD, [0.3, 0.17, 0.09], 0.35);
      b.box(-0.55, 0, -0.05, -0.46, 2.1, 0.05);
      b.box(0.46, 0, -0.05, 0.55, 2.1, 0.05);
      b.box(-0.55, 2.1, -0.05, 0.55, 2.2, 0.05);
      b.box(-0.55, 0.16, -0.05, 0.55, 0.26, 0.05);
      b.ghost(() => {
        b.set(L.GLASS, [0.02, 0.02, 1], 1, 0);
        b.quad([0.46, 0.26, -0.01], [-0.46, 0.26, -0.01], [-0.46, 2.1, -0.01], [0.46, 2.1, -0.01], [1, 0, 0, 0, 0, 1, 1, 1]);
        b.quad([-0.46, 0.26, 0.01], [0.46, 0.26, 0.01], [0.46, 2.1, 0.01], [-0.46, 2.1, 0.01], [0, 0, 1, 0, 1, 1, 0, 1]);
      });
      break;
    }
    case 'orb': {
      b.set(L.MARBLE, [0.09, 0.09, 0.1], 0.95);
      b.sphere(0, 0.62, 0, 0.6, 28);
      break;
    }
    case 'radio': {
      b.set(L.RAW, [0.55, 0.53, 0.5], 0.12);
      b.block(0, 0, 0, 0.6, 0.55, 0.4);
      b.ghost(() => {
        b.set(L.WOOD, [0.36, 0.2, 0.1], 0.4);
        b.box(-0.24, 0.55, -0.09, 0.24, 0.85, 0.09, FACE.NY);
        b.set(L.CARPET, [0.5, 0.42, 0.28], 0.1);
        b.box(-0.2, 0.6, -0.1, 0.03, 0.81, -0.09);
        b.set(L.FLAT, [1, 0.75, 0.4], 0.3, 0.5);
        b.box(0.07, 0.72, -0.1, 0.2, 0.79, -0.09);
      });
      break;
    }
    case 'umbrella': {
      b.ghost(() => {
        b.set(L.METAL, PAL.dark, 0.4);
        b.bar([0, 0.42, 0], [0.55, 0.1, 0.1], 0.025);
        b.set(L.CARPET, tint(rng, PAL.vermilion, 0.1), 0.2);
        const n = 8;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * 6.2832, e = ((i + 1) / n) * 6.2832;
          const P = (t: number) => {
            const y = Math.cos(t) * 0.55, z = Math.sin(t) * 0.55;
            return [0.12 - y * 0.35, 0.42 + y * 0.72, z];
          };
          const tip = [-0.12, 0.48, 0];
          b.quad(tip, P(a), P(e), tip);
          b.quad(tip, P(e), P(a), tip);
        }
      });
      break;
    }
    case 'reddoor': {
      // A door with nothing on either side of it.
      b.set(L.WOOD, [0.5, 0.48, 0.45], 0.2);
      b.box(-0.68, 0, -0.14, -0.52, 2.35, 0.14);
      b.box(0.52, 0, -0.14, 0.68, 2.35, 0.14);
      b.box(-0.68, 2.2, -0.14, 0.68, 2.38, 0.14);
      b.set(L.WOOD, PAL.vermilion, 0.45);
      b.box(-0.52, 0.02, -0.04, 0.52, 2.2, 0.04);
      b.ghost(() => {
        b.set(L.WOOD, [0.5, 0.07, 0.045], 0.45);
        for (const z of [-0.055, 0.04])
          for (const y of [0.25, 1.2]) b.box(-0.36, y, z, 0.36, y + 0.75, z + 0.015);
        b.set(L.METAL, PAL.brass, 0.8);
        b.sphere(0.42, 1.05, -0.09, 0.04, 10);
        b.sphere(0.42, 1.05, 0.09, 0.04, 10);
      });
      break;
    }
  }
  b.baseY = baseY;
  b.pop();
}

export function streetLamp(c: Ctx, x: number, y: number, z: number, yaw: number, mode = 1) {
  const { b } = c;
  b.push(x, y, z, yaw);
  b.set(L.METAL, [0.2, 0.22, 0.22], 0.35);
  b.cyl(0, -0.6, 0, 0.11, 0.06, 6.4, 8);
  b.ghost(() => {
    b.bar([0, 5.8, 0], [0, 6.05, 1.5], 0.07);
    b.box(-0.14, 5.98, 1.2, 0.14, 6.1, 1.95);
    b.set(L.FLAT, [1, 0.8, 0.52], 0, mode === 0 ? 0.9 : 0.5);
    b.box(-0.1, 5.95, 1.28, 0.1, 5.985, 1.88);
  });
  addLight(c, 0, 5.7, 1.6, [1, 0.74, 0.44], 15, 17, mode);
  addEmitter(c, 'lamp', 0, 5.6, 1.5);
  b.pop();
}

/** Low garden light on a stone post. */
export function bollard(c: Ctx, x: number, y: number, z: number) {
  const { b } = c;
  b.set(L.RAW, [0.58, 0.56, 0.53], 0.12);
  b.block(x, y - 0.4, z, 0.24, 1.15, 0.24);
  b.ghost(() => {
    b.set(L.FLAT, [1, 0.8, 0.52], 0, 0.5);
    b.block(x, y + 0.6, z, 0.26, 0.09, 0.26, 0);
  });
  addLight(c, x, y + 0.75, z, [1, 0.72, 0.42], 2.2, 7, 1);
}

/** A car that someone covered before they left. */
export function coveredCar(b: Builder, x: number, y: number, z: number, yaw: number, rng: Rng) {
  b.push(x, y, z, yaw);
  b.baseY = b.f.y;
  b.set(L.CARPET, tint(rng, rng.pick([[0.62, 0.6, 0.56], [0.5, 0.52, 0.52], [0.56, 0.5, 0.42]] as const), 0.08), 0.05);
  // Cross-sections along the length: z, half-width, height
  const S = [
    [-2.2, 0.6, 0.45], [-2.05, 0.84, 0.72], [-1.2, 0.92, 0.86], [-0.55, 0.88, 1.36], [0.55, 0.88, 1.42], [1.35, 0.92, 1.0], [2.0, 0.84, 0.86], [2.2, 0.6, 0.5],
  ];
  const ring = (s: number[]) => [
    [-s[1] - 0.06, 0.02, s[0]], [-s[1], s[2] * 0.62, s[0]], [-s[1] * 0.72, s[2], s[0]], [s[1] * 0.72, s[2], s[0]], [s[1], s[2] * 0.62, s[0]], [s[1] + 0.06, 0.02, s[0]],
  ];
  b.ghost(() => {
    for (let i = 0; i < S.length - 1; i++) {
      const p = ring(S[i]), q = ring(S[i + 1]);
      for (let k = 0; k < 5; k++) b.quad(p[k], q[k], q[k + 1], p[k + 1]);
    }
    for (const [s, f] of [[S[0], 1], [S[S.length - 1], 0]] as const) {
      const p = ring(s);
      if (f) { b.quad(p[1], p[2], p[3], p[4]); b.quad(p[0], p[1], p[4], p[5]); }
      else { b.quad(p[4], p[3], p[2], p[1]); b.quad(p[5], p[4], p[1], p[0]); }
    }
  });
  b.colBox(-0.95, 0, -2.2, 0.95, 1.3, 2.2);
  b.pop();
}

export function planter(b: Builder, x: number, y: number, z: number, w: number, d: number, h = 0.55) {
  b.set(L.RAW, [0.6, 0.58, 0.55], 0.12);
  b.box(x - w / 2, y - 0.4, z - d / 2, x + w / 2, y + h, z + d / 2);
  b.ghost(() => {
    b.set(L.SOIL, [0.7, 0.7, 0.7], 0.05);
    b.quad([x - w / 2 + 0.2, y + h + 0.01, z + d / 2 - 0.2], [x + w / 2 - 0.2, y + h + 0.01, z + d / 2 - 0.2], [x + w / 2 - 0.2, y + h + 0.01, z - d / 2 + 0.2], [x - w / 2 + 0.2, y + h + 0.01, z - d / 2 + 0.2]);
  });
}

/** Shrub: a few squashed, faceted spheres. */
export function shrub(b: Builder, x: number, y: number, z: number, r: number, rng: Rng, red = false) {
  b.ghost(() => {
    b.set(L.GRASS, red ? tint(rng, [0.75, 0.2, 0.12], 0.2) : tint(rng, [0.42, 0.52, 0.3], 0.2), 0.02);
    b.sphere(x, y + r * 0.45, z, r, 9, 0.75);
    b.sphere(x + r * 0.6, y + r * 0.25, z + r * 0.3, r * 0.65, 8, 0.75);
  });
}
