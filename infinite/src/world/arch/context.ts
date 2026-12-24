import type { EmitterInfo, EmitterKind, LightInfo, ObjectKind, PassageInfo, PlaceInfo, StructureInfo, Theme, WorldObject } from '../../core/types';
import { Rng } from '../../core/rng';
import { Builder, RGB } from './builder';

export interface TreeSpec {
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
  species: number;
  tint: number;
}

/** Everything a structure may add to the chunk it stands in. Positions are chunk-local. */
export interface Ctx {
  b: Builder;
  id: string;
  trees: TreeSpec[];
  objects: WorldObject[];
  passages: PassageInfo[];
  lights: LightInfo[];
  emitters: EmitterInfo[];
  places: PlaceInfo[];
  structures: StructureInfo[];
  slots: number[];
  /** Ground height, chunk-local coordinates. */
  ground: (x: number, z: number) => number;
}

/** Tree species indices, shared with the vegetation renderer. */
export const TREE = { RED: 0, OCHRE: 1, OLIVE: 2, POPLAR: 3, BARE: 4, WHITE: 5 } as const;

export const PAL = {
  concrete: [
    [0.66, 0.64, 0.6],
    [0.6, 0.6, 0.58],
    [0.7, 0.66, 0.6],
    [0.56, 0.57, 0.57],
    [0.68, 0.61, 0.55],
  ] as RGB[],
  vermilion: [0.62, 0.09, 0.055] as RGB,
  dark: [0.16, 0.16, 0.17] as RGB,
  steel: [0.34, 0.35, 0.36] as RGB,
  wood: [0.42, 0.28, 0.18] as RGB,
  white: [0.82, 0.8, 0.76] as RGB,
  brass: [0.62, 0.45, 0.2] as RGB,
};

export function tint(rng: Rng, c: RGB, amt = 0.05): RGB {
  const k = 1 + rng.float(-amt, amt);
  return [c[0] * k, c[1] * k, c[2] * k];
}

export function addObject(c: Ctx, id: string, kind: ObjectKind, x: number, y: number, z: number, yaw: number, seed: number, origin?: string) {
  const [wx, wy, wz] = c.b.world(x, y, z);
  const o: WorldObject = { id, kind, x: wx, y: wy, z: wz, yaw: yaw + c.b.f.yaw, seed };
  if (origin) o.origin = origin;
  c.objects.push(o);
}

export function addLight(c: Ctx, x: number, y: number, z: number, rgb: RGB, intensity: number, radius: number, mode = 1, room = 0) {
  const [wx, wy, wz] = c.b.world(x, y, z);
  c.lights.push({ x: wx, y: wy, z: wz, r: rgb[0] * intensity, g: rgb[1] * intensity, b: rgb[2] * intensity, radius, room, mode });
}

export function addEmitter(c: Ctx, kind: EmitterKind, x: number, y: number, z: number) {
  const [wx, wy, wz] = c.b.world(x, y, z);
  c.emitters.push({ kind, x: wx, y: wy, z: wz });
}

export function addTree(c: Ctx, rng: Rng, x: number, z: number, species: number, scale: number, y?: number) {
  const [wx, wy, wz] = c.b.world(x, y ?? 0, z);
  c.trees.push({ x: wx, y: y === undefined ? c.ground(wx, wz) : wy, z: wz, yaw: rng.float(0, 6.28), scale: scale * rng.float(0.88, 1.14), species, tint: rng.next() });
}

export const THEMES: readonly Theme[] = ['library', 'museum', 'hotel', 'hall', 'cistern', 'conservatory', 'stairwell'];
