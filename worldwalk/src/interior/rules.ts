import type { BuildingCategory } from '@/core/types';
import type { RoomType } from './types';

export interface RoomChoice {
  type: RoomType;
  /** Typical width along the corridor. */
  width: number;
  weight: number;
  /** At most this many per floor. */
  max?: number;
}

export type Strategy = 'house' | 'flats' | 'corridor' | 'hall';

export interface CategoryRules {
  strategy: Strategy;
  corridorScale: number;
  /** Rooms every floor needs, placed first and near the core. */
  required: RoomChoice[];
  ground: RoomChoice[];
  upper: RoomChoice[];
  /** The main space of a hall layout. */
  main: RoomType;
  service: RoomType[];
  stairWidth: number;
  /** Floors from which an elevator is included. */
  elevatorFrom: number;
}

/** Each category is laid out by different rules; this table is what makes them differ. */
export const RULES: Record<BuildingCategory, CategoryRules> = {
  residential: {
    strategy: 'flats', corridorScale: 0.85, required: [], ground: [], upper: [], main: 'living', service: ['storage'], stairWidth: 2.3, elevatorFrom: 5,
  },
  office: {
    strategy: 'corridor', corridorScale: 1, stairWidth: 2.6, elevatorFrom: 3, main: 'openplan', service: ['meeting', 'wc'],
    required: [{ type: 'wc', width: 3.6, weight: 0 }, { type: 'breakroom', width: 5, weight: 0 }],
    ground: [{ type: 'openplan', width: 13, weight: 3 }, { type: 'meeting', width: 5.5, weight: 2 }, { type: 'office', width: 3.6, weight: 3 }],
    upper: [{ type: 'openplan', width: 14, weight: 4 }, { type: 'office', width: 3.6, weight: 4 }, { type: 'meeting', width: 5.5, weight: 2, max: 4 }],
  },
  educational: {
    strategy: 'corridor', corridorScale: 1.45, stairWidth: 3, elevatorFrom: 3, main: 'classroom', service: ['wc', 'storage'],
    required: [{ type: 'wc', width: 4.2, weight: 0 }],
    ground: [{ type: 'classroom', width: 8.8, weight: 5 }, { type: 'library', width: 12, weight: 1, max: 1 }, { type: 'staffroom', width: 6, weight: 1, max: 1 }],
    upper: [{ type: 'classroom', width: 8.8, weight: 6 }, { type: 'lab', width: 10, weight: 2, max: 2 }, { type: 'staffroom', width: 5, weight: 1, max: 1 }],
  },
  commercial: {
    strategy: 'corridor', corridorScale: 1.25, stairWidth: 2.8, elevatorFrom: 3, main: 'shop', service: ['wc', 'storage'],
    required: [{ type: 'wc', width: 3.6, weight: 0 }],
    ground: [{ type: 'shop', width: 7.5, weight: 5 }, { type: 'cafe', width: 10, weight: 2, max: 2 }],
    upper: [{ type: 'office', width: 4.2, weight: 4 }, { type: 'meeting', width: 6, weight: 2 }, { type: 'openplan', width: 11, weight: 2 }, { type: 'cafe', width: 9, weight: 1, max: 1 }],
  },
  retail: {
    strategy: 'hall', corridorScale: 1, main: 'sales',
    // Used only when the outline is too narrow for one big hall.
    required: [{ type: 'wc', width: 3, weight: 0 }], ground: [{ type: 'shop', width: 8, weight: 4 }, { type: 'stockroom', width: 5, weight: 1, max: 2 }], upper: [{ type: 'shop', width: 8, weight: 3 }, { type: 'staffroom', width: 5, weight: 1, max: 1 }, { type: 'stockroom', width: 5, weight: 1 }],
    service: ['stockroom', 'wc', 'staffroom'], stairWidth: 2.8, elevatorFrom: 2,
  },
  industrial: {
    strategy: 'hall', corridorScale: 1, main: 'workshop',
    required: [{ type: 'wc', width: 3, weight: 0 }], ground: [{ type: 'storage', width: 6, weight: 3 }, { type: 'office', width: 4, weight: 1, max: 2 }], upper: [{ type: 'storage', width: 6, weight: 3 }, { type: 'office', width: 4, weight: 2 }],
    service: ['office', 'wc', 'breakroom', 'storage'], stairWidth: 2.2, elevatorFrom: 4,
  },
};

/** Hotels are commercial, but their upper floors hold guest rooms, not offices. */
export const HOTEL_UPPER: RoomChoice[] = [{ type: 'guestroom', width: 4, weight: 1 }];
/** Warehouses store; factories produce. */
export const WAREHOUSE_CLASSES = new Set(['warehouse', 'hangar', 'depot', 'garage', 'garages', 'barn', 'shed', 'service', 'storage_tank']);
