import type { BodyId } from '../../shared/characters';

/**
 * Eye position in character space (feet on the floor, hips at the origin, facing +z), and the
 * lift that puts each body's hands on the table. Printed by tools/build_characters.py.
 */
export const METRICS: Record<BodyId, { eye: [number, number]; lift: number }> = {
  archivist: { eye: [1.18, 0.247], lift: 0.012 },
  nurse: { eye: [1.154, 0.223], lift: 0.05 },
  porter: { eye: [1.249, 0.258], lift: -0.018 },
  translator: { eye: [1.122, 0.226], lift: 0.055 },
};
