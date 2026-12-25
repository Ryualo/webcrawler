import type { BuildingAttributes, BuildingCategory, RoofShape, Sourced } from '@/core/types';
import type { Assumptions } from './assumptions';
import type { BuildingOverrides, FloorSpec } from './spec';

export interface Dimensions {
  height: Sourced<number>;
  minHeight: number;
  floorCount: Sourced<number>;
  floorHeight: Sourced<number>;
  floors: FloorSpec[];
  eave: number;
  roofShape: Sourced<RoofShape>;
  roofHeight: Sourced<number>;
  notes: string[];
}

const MIN_FLOOR = 2.1;
const MAX_FLOOR = 12;

/**
 * Reconciles recorded height, storeys and roof into one consistent stack of floors.
 * Recorded values win; where two recorded values contradict each other the measured
 * height is kept and the storey count is recomputed, with a note saying so.
 */
export function resolveDimensions(
  attributes: BuildingAttributes,
  category: BuildingCategory,
  footprint: { areaM2: number; spanM: number; rectangular: boolean },
  assumptions: Assumptions,
  overrides: BuildingOverrides = {},
): Dimensions {
  const defaults = assumptions.categories[category];
  const notes: string[] = [];
  const edited = <T>(value: T): Sourced<T> => ({ value, basis: 'edited', source: 'Set by you' });
  const minHeight = attributes.minHeight?.value ?? 0;

  const roofShape: Sourced<RoofShape> = overrides.roofShape
    ? edited(overrides.roofShape)
    : (attributes.roofShape ??
      (category === 'residential' && footprint.areaM2 <= assumptions.houseMaxAreaM2 && footprint.rectangular && (attributes.levels?.value ?? 2) <= 4 && (attributes.height?.value ?? 0) < 16
        ? { value: assumptions.houseRoof, basis: 'assumed', source: 'Typical for a small home' }
        : { value: 'flat', basis: 'assumed', source: 'No roof shape recorded' }));

  const height = overrides.height ? edited(overrides.height) : attributes.height;
  const levels = overrides.floors ? edited(overrides.floors) : attributes.levels;

  let roofHeight: Sourced<number>;
  if (roofShape.value === 'flat') roofHeight = { value: 0, basis: roofShape.basis, source: roofShape.source };
  else if (attributes.roofHeight && !overrides.roofShape) roofHeight = { ...attributes.roofHeight };
  else {
    const rise = (footprint.spanM / (roofShape.value === 'skillion' ? 1 : 2)) * Math.tan((assumptions.roofPitchDeg * Math.PI) / 180);
    const shaped = roofShape.value === 'dome' ? footprint.spanM / 2 : roofShape.value === 'skillion' ? rise * 0.4 : rise;
    roofHeight = { value: Math.min(shaped, 7), basis: 'assumed', source: `Assumed ${assumptions.roofPitchDeg}° pitch` };
  }
  if (height) {
    const cap = Math.max(0, (height.value - minHeight) * (roofHeight.basis === 'documented' ? 0.95 : 0.45));
    if (roofHeight.value > cap) roofHeight = { ...roofHeight, value: cap };
  }

  let floorCount: Sourced<number>;
  let floorHeight: Sourced<number>;
  let total: Sourced<number>;

  if (height) {
    let usable = height.value - minHeight - roofHeight.value;
    if (levels) {
      const n = Math.max(1, Math.round(levels.value));
      if (usable / n < MIN_FLOOR && roofHeight.basis === 'assumed') {
        // The assumed roof took too much; give the storeys their room back.
        roofHeight = { ...roofHeight, value: Math.max(0, height.value - minHeight - n * MIN_FLOOR) };
        usable = height.value - minHeight - roofHeight.value;
      }
      const each = usable / n;
      if (each >= MIN_FLOOR - 1e-6 && each <= MAX_FLOOR) {
        floorCount = { ...levels, value: n };
        floorHeight = { value: each, basis: 'derived', source: 'Height divided by storeys' };
      } else {
        const fixed = Math.max(1, Math.round(usable / defaults.floorHeight));
        notes.push(`Recorded height (${height.value.toFixed(1)} m) and storeys (${levels.value}) disagree; storeys were recomputed from the height.`);
        floorCount = { value: fixed, basis: 'derived', source: 'Computed from height' };
        floorHeight = { value: usable / fixed, basis: 'derived', source: 'Height divided by storeys' };
      }
    } else {
      const n = Math.max(1, Math.round(usable / defaults.floorHeight));
      floorCount = { value: n, basis: 'derived', source: `Computed from height at about ${defaults.floorHeight} m per storey` };
      floorHeight = { value: usable / n, basis: 'derived', source: 'Height divided by storeys' };
    }
    total = height;
  } else {
    floorCount = levels ? { ...levels, value: Math.max(1, Math.round(levels.value)) } : { value: defaults.floors, basis: 'assumed', source: `Default for ${category} buildings` };
    floorHeight = { value: defaults.floorHeight, basis: 'assumed', source: `Default for ${category} buildings` };
    total = {
      value: minHeight + floorCount.value * floorHeight.value + roofHeight.value,
      basis: levels ? 'derived' : 'assumed',
      source: levels ? `Storeys × ${defaults.floorHeight} m${roofHeight.value > 0 ? `, plus a ${roofHeight.value.toFixed(1)} m roof` : ''}` : `Default for ${category} buildings`,
    };
  }

  const floors: FloorSpec[] = [];
  let z = minHeight;
  let custom = false;
  for (let index = 0; index < floorCount.value; index++) {
    const own = overrides.floorHeights?.[index];
    if (own) custom = true;
    const h = own ?? floorHeight.value;
    floors.push({ index, elevation: z, height: h });
    z += h;
  }
  if (custom) total = { value: z + roofHeight.value, basis: 'edited', source: 'Sum of your floor heights' };
  return { height: total, minHeight, floorCount, floorHeight, floors, eave: z, roofShape, roofHeight, notes };
}
