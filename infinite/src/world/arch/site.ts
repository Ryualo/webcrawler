import type { Pad } from '../terrain';
import type { Ctx } from './context';
import type { Biome } from '../../core/types';

/** One planned structure. Positions are chunk-local; `y` is filled in once the ground is known. */
export interface Site {
  kind: string;
  name: string;
  x: number;
  z: number;
  yaw: number;
  y: number;
  /** Discovery and view radius. */
  r: number;
  seed: number;
  enterable: boolean;
  /** Removing or rebuilding it cannot strand anyone. */
  mutable: boolean;
  /** Worth naming in the journal. */
  notable: boolean;
  pad?: Pad;
  feature: number;
  build: (c: Ctx, s: Site) => void;
}

export interface PathSeg {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  w: number;
  slabs: boolean;
}

export interface PlanEnv {
  seed: number;
  cx: number;
  cz: number;
  biome: Biome;
  /** Seed of the region this chunk belongs to: neighbours share a style. */
  region: number;
  /** Unmodified terrain height, chunk-local. */
  raw: (x: number, z: number) => number;
  /** Which open edges of the chunk a path crosses: N(-z), E(+x), S(+z), W(-x). */
  paths: [boolean, boolean, boolean, boolean];
  /** Bridge connections at deck level, same order. */
  bridges: [boolean, boolean, boolean, boolean];
  hub: boolean;
  /** All corners are fully urban, so the ground is level. */
  level: boolean;
}

export function site(p: Partial<Site> & Pick<Site, 'kind' | 'name' | 'x' | 'z' | 'seed' | 'build'>): Site {
  return { yaw: 0, y: 0, r: 26, enterable: false, mutable: true, notable: true, feature: 0, ...p };
}
