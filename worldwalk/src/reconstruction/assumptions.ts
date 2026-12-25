import type { BuildingCategory, RoofShape } from '@/core/types';

export interface CategoryAssumptions {
  floorHeight: number;
  floors: number;
  window: { module: number; width: number; height: number; sill: number };
  wallColours: string[];
}

/** Defaults used only where a dataset is silent. Every use is labelled "assumed" in the model. */
export interface Assumptions {
  categories: Record<BuildingCategory, CategoryAssumptions>;
  roofPitchDeg: number;
  /** Small, roughly rectangular homes get a pitched roof when none is recorded. */
  houseRoof: RoofShape;
  houseMaxAreaM2: number;
}

export const DEFAULT_ASSUMPTIONS: Assumptions = {
  roofPitchDeg: 35,
  houseRoof: 'gabled',
  houseMaxAreaM2: 220,
  categories: {
    residential: { floorHeight: 2.9, floors: 2, window: { module: 2.7, width: 1.2, height: 1.45, sill: 0.85 }, wallColours: ['#cdbfa7', '#b9a793', '#d8d0c0', '#a98672', '#c2b8a8'] },
    commercial: { floorHeight: 3.8, floors: 3, window: { module: 2.6, width: 1.7, height: 2.0, sill: 0.7 }, wallColours: ['#bdb4a4', '#c9c2b4', '#a99f90', '#b5a48f'] },
    educational: { floorHeight: 3.7, floors: 2, window: { module: 2.8, width: 2.2, height: 1.9, sill: 0.85 }, wallColours: ['#b08a72', '#c4b59d', '#a8a294'] },
    office: { floorHeight: 3.6, floors: 4, window: { module: 1.9, width: 1.6, height: 2.2, sill: 0.6 }, wallColours: ['#a5abad', '#b7b9b6', '#8f979b', '#c0bdb5'] },
    retail: { floorHeight: 4.5, floors: 1, window: { module: 3.4, width: 2.7, height: 2.6, sill: 0.35 }, wallColours: ['#c7c0b2', '#b3b0aa', '#d2ccbf'] },
    industrial: { floorHeight: 6, floors: 1, window: { module: 5, width: 3.2, height: 1.1, sill: 3.6 }, wallColours: ['#9ba1a1', '#a8a79f', '#8c9499'] },
  },
};
