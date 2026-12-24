import type { LightInfo, PassageInfo, Theme } from '../../core/types';
import { Builder, L, ROOM_PASSAGE } from './builder';

/**
 * The passage is a Z-shaped corridor that is point-symmetric about its centre. Standing on the
 * centre line you can see neither end, so the two halves of two *different* passages can be swapped
 * under the player without any visible change. Every impossible connection in the game is built on it.
 *
 * Frame: origin at the opening's floor centre, +z leads inward.
 */
export const P_HALF = 1.1; // half width
export const P_H = 2.7; // height
export const P_L = 6.4; // lateral offset between openings
export const P_D = 3.7; // depth of the centre line
export const P_DEPTH = P_D * 2;
const T = 0.22;

function half(b: Builder) {
  const w = P_HALF, zi = P_D - w, zo = P_D + w, xm = P_L / 2, H = P_H;
  const zs = 1.2; // daylight reaches this far in
  const wall = [0.62, 0.6, 0.57] as const;
  b.set(L.TILE, [0.3, 0.29, 0.28], 0.5);
  b.quad([-w, 0, zs], [w, 0, zs], [w, 0, 0], [-w, 0, 0], undefined, [0, 0, 1, 1]);
  b.quad([-w, 0, zi], [w, 0, zi], [w, 0, zs], [-w, 0, zs]);
  b.quad([-w, 0, zo], [xm, 0, zo], [xm, 0, zi], [-w, 0, zi]);
  b.set(L.RAW, [0.5, 0.49, 0.47], 0.1);
  b.quad([-w, H, 0], [w, H, 0], [w, H, zs], [-w, H, zs], undefined, [1, 1, 0, 0]);
  b.quad([-w, H, zs], [w, H, zs], [w, H, zi], [-w, H, zi]);
  b.quad([-w, H, zi], [xm, H, zi], [xm, H, zo], [-w, H, zo]);
  b.set(L.BOARD, wall, 0.12);
  // left wall, facing +x
  b.quad([-w, 0, zs], [-w, 0, 0], [-w, H, 0], [-w, H, zs], undefined, [0, 1, 1, 0]);
  b.quad([-w, 0, zo], [-w, 0, zs], [-w, H, zs], [-w, H, zo]);
  // right wall of the first leg, facing -x
  b.quad([w, 0, 0], [w, 0, zs], [w, H, zs], [w, H, 0], undefined, [1, 0, 0, 1]);
  b.quad([w, 0, zs], [w, 0, zi], [w, H, zi], [w, H, zs]);
  // cross leg
  b.quad([w, 0, zi], [xm, 0, zi], [xm, H, zi], [w, H, zi]);
  b.quad([xm, 0, zo], [-w, 0, zo], [-w, H, zo], [xm, H, zo]);
  // A rib on the centre line hides the texture seam.
  b.set(L.PANEL, [0.5, 0.48, 0.45], 0.2);
  b.box(xm - 0.12, 0, zi, xm, H, zi + 0.1);
  b.box(xm - 0.12, 0, zo - 0.1, xm, H, zo);
  b.box(xm - 0.12, H - 0.12, zi + 0.1, xm, H, zo - 0.1);
  if (b.solid) {
    b.colBox(-w - T, -0.3, 0, -w, H + 0.3, zo + T);
    b.colBox(w, -0.3, 0, w + T, H + 0.3, zi);
    b.colBox(w, -0.3, zi - T, xm, H + 0.3, zi);
    b.colBox(-w - T, -0.3, zo, xm, H + 0.3, zo + T);
    b.colBox(-w - T, -0.4, -0.05, w + T, 0, zi);
    b.colBox(-w - T, -0.4, zi, xm, 0, zo);
    b.colBox(-w - T, H, 0, w + T, H + 0.3, zi);
    b.colBox(-w - T, H, zi, xm, H + 0.3, zo);
  }
}

export function buildPassage(
  b: Builder,
  id: string,
  opts: { theme?: Theme; hasDoor: boolean },
  passages: PassageInfo[],
  lights: LightInfo[],
) {
  const save = { layer: b.layer, color: b.color, gloss: b.gloss, emissive: b.emissive, room: b.room, sky: b.sky, baseY: b.baseY, ceilY: b.ceilY, uvOff: b.uvOff };
  b.room = ROOM_PASSAGE;
  b.sky = 0;
  b.uvOff = 0;
  b.baseY = b.f.y;
  b.ceilY = b.f.y + P_H;
  half(b);
  b.push(P_L, 0, P_D * 2, Math.PI);
  half(b);
  // The far opening leads nowhere in this space. Nobody ever gets to see that.
  b.set(L.RAW, [0.1, 0.1, 0.1]);
  b.quad([-P_HALF, 0, 0.02], [P_HALF, 0, 0.02], [P_HALF, P_H, 0.02], [-P_HALF, P_H, 0.02]);
  b.colBox(-P_HALF, 0, -0.3, P_HALF, P_H, 0);
  b.pop();
  // Lamp exactly on the centre of symmetry.
  b.ghost(() => {
    b.set(L.FLAT, [1, 0.82, 0.6], 0, 0.9);
    b.box(P_L / 2 - 0.5, P_H - 0.16, P_D - 0.06, P_L / 2 + 0.5, P_H - 0.13, P_D + 0.06);
  });
  const [lx, ly, lz] = b.world(P_L / 2, P_H - 0.35, P_D);
  lights.push({ x: lx, y: ly, z: lz, r: 1.5, g: 1.12, b: 0.75, radius: 7.5, room: ROOM_PASSAGE, mode: 0 });
  const o = b.world(0, 0, 0);
  passages.push({ id, x: o[0], y: o[1], z: o[2], yaw: b.f.yaw, theme: opts.theme, hasDoor: opts.hasDoor });
  Object.assign(b, save);
}

/** Express a point in a passage's local frame. */
export function toPassage(p: PassageInfo, x: number, z: number): [number, number] {
  const dx = x - p.x, dz = z - p.z;
  const s = Math.sin(p.yaw), c = Math.cos(p.yaw);
  return [dx * c - dz * s, dx * s + dz * c];
}
export function fromPassage(p: PassageInfo, lx: number, lz: number): [number, number] {
  const s = Math.sin(p.yaw), c = Math.cos(p.yaw);
  return [p.x + lx * c + lz * s, p.z - lx * s + lz * c];
}

/** Carry a position and heading from the centre of passage `a` to the centre of passage `b`. */
export function crossPassage(a: PassageInfo, b: PassageInfo, x: number, y: number, z: number, yaw: number) {
  const [lx, lz] = toPassage(a, x, z);
  const [nx, nz] = fromPassage(b, P_L - lx, P_D * 2 - lz);
  return { x: nx, y: y - a.y + b.y, z: nz, yaw: yaw - a.yaw + b.yaw + Math.PI };
}
