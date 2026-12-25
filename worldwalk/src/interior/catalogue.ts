/** Furniture as a few coloured boxes each: light enough to instance by the thousand. */
export interface BoxPart {
  /** Centre x (across), centre y (depth, back at −y), bottom z. */
  at: [number, number, number];
  size: [number, number, number];
  colour: string;
}

export interface FurnitureType {
  label: string;
  /** Width across, depth back-to-front, height. */
  w: number;
  d: number;
  h: number;
  parts: BoxPart[];
  /** Light things you can push past or step over do not block movement. */
  soft?: boolean;
}

const OAK = '#a47e55';
const WALNUT = '#5e4433';
const WHITE = '#dcdad4';
const DARK = '#33383a';
const STEEL = '#9aa1a3';
const FABRIC = '#7c8580';
const LINEN = '#cfc8ba';
const CERAMIC = '#eceae4';

const p = (x: number, y: number, z: number, w: number, d: number, h: number, colour: string): BoxPart => ({ at: [x, y, z], size: [w, d, h], colour });
const legs = (w: number, d: number, h: number, colour: string, t = 0.05): BoxPart[] =>
  [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => p(a * (w / 2 - t), b * (d / 2 - t), 0, t, t, h, colour));
const table = (label: string, w: number, d: number, h: number, top: string, leg = DARK): FurnitureType => ({
  label, w, d, h, parts: [p(0, 0, h - 0.04, w, d, 0.04, top), ...legs(w, d, h - 0.04, leg)],
});
const chair = (label: string, seat: string, leg = DARK): FurnitureType => ({
  label, w: 0.45, d: 0.5, h: 0.85, soft: true,
  parts: [p(0, 0.02, 0.42, 0.45, 0.45, 0.05, seat), p(0, -0.22, 0.47, 0.45, 0.04, 0.38, seat), ...legs(0.42, 0.44, 0.42, leg, 0.035)],
});
const shelving = (label: string, w: number, d: number, h: number, frame: string, goods: string[], levels: number): FurnitureType => ({
  label, w, d, h,
  parts: [
    p(-w / 2 + 0.02, 0, 0, 0.04, d, h, frame), p(w / 2 - 0.02, 0, 0, 0.04, d, h, frame),
    ...Array.from({ length: levels }, (_, i) => p(0, 0, 0.08 + (i * (h - 0.15)) / levels, w, d, 0.03, frame)),
    ...Array.from({ length: levels }, (_, i) => p(i % 2 ? 0.05 : -0.05, 0, 0.11 + (i * (h - 0.15)) / levels, w * 0.82, d * 0.8, ((h - 0.15) / levels) * 0.62, goods[i % goods.length])),
  ],
});

export const CATALOGUE = {
  bed: { label: 'Double bed', w: 1.6, d: 2.05, h: 1, parts: [p(0, 0, 0.12, 1.6, 2.05, 0.2, WALNUT), p(0, 0.03, 0.32, 1.52, 1.95, 0.2, LINEN), p(0, 0.35, 0.5, 1.56, 1.35, 0.06, FABRIC), p(-0.38, -0.75, 0.52, 0.6, 0.38, 0.1, WHITE), p(0.38, -0.75, 0.52, 0.6, 0.38, 0.1, WHITE), p(0, -1, 0, 1.6, 0.06, 1, WALNUT)] },
  singlebed: { label: 'Single bed', w: 0.95, d: 2.05, h: 0.9, parts: [p(0, 0, 0.12, 0.95, 2.05, 0.2, OAK), p(0, 0.03, 0.32, 0.88, 1.95, 0.18, LINEN), p(0, 0.35, 0.49, 0.92, 1.35, 0.05, '#8a7a6a'), p(0, -0.75, 0.5, 0.55, 0.36, 0.1, WHITE), p(0, -1, 0, 0.95, 0.05, 0.9, OAK)] },
  nightstand: { label: 'Nightstand', w: 0.45, d: 0.4, h: 0.5, parts: [p(0, 0, 0, 0.45, 0.4, 0.5, OAK)] },
  wardrobe: { label: 'Wardrobe', w: 1.6, d: 0.6, h: 2.1, parts: [p(0, 0, 0, 1.6, 0.58, 2.1, WHITE), p(0, 0.295, 0.05, 0.015, 0.01, 2, DARK)] },
  sofa: { label: 'Sofa', w: 2.1, d: 0.9, h: 0.8, parts: [p(0, 0.05, 0.1, 2.1, 0.8, 0.32, FABRIC), p(0, -0.35, 0.42, 2.1, 0.2, 0.38, FABRIC), p(-0.97, 0.05, 0.42, 0.16, 0.8, 0.18, FABRIC), p(0.97, 0.05, 0.42, 0.16, 0.8, 0.18, FABRIC)] },
  armchair: { label: 'Armchair', w: 0.85, d: 0.85, h: 0.8, parts: [p(0, 0.03, 0.1, 0.85, 0.78, 0.3, '#94694b'), p(0, -0.33, 0.4, 0.85, 0.18, 0.4, '#94694b')] },
  coffeetable: table('Coffee table', 1.1, 0.6, 0.4, OAK),
  rug: { label: 'Rug', w: 2.4, d: 1.7, h: 0.012, soft: true, parts: [p(0, 0, 0, 2.4, 1.7, 0.012, '#8d6f5b'), p(0, 0, 0.002, 2.1, 1.4, 0.012, '#a58a72')] },
  tvunit: { label: 'TV unit', w: 1.7, d: 0.42, h: 1.2, parts: [p(0, 0, 0, 1.7, 0.42, 0.42, WALNUT), p(0, -0.1, 0.5, 1.25, 0.05, 0.7, '#15181a')] },
  bookshelf: shelving('Bookshelf', 1, 0.32, 2, OAK, ['#7b4a3d', '#4f6170', '#8a7d55'], 5),
  plant: { label: 'Plant', w: 0.5, d: 0.5, h: 1.3, parts: [p(0, 0, 0, 0.32, 0.32, 0.34, '#b0a797'), p(0, 0, 0.34, 0.06, 0.06, 0.35, '#5b4a35'), p(0, 0, 0.62, 0.5, 0.42, 0.4, '#54704c'), p(0.03, 0.02, 0.95, 0.32, 0.34, 0.35, '#648458')] },
  diningtable: table('Dining table', 1.6, 0.9, 0.75, OAK, WALNUT),
  smalltable: table('Small table', 0.75, 0.75, 0.75, OAK, DARK),
  chair: chair('Chair', OAK),
  kitchenunit: { label: 'Kitchen units', w: 2.4, d: 0.62, h: 2.1, parts: [p(0, 0, 0, 2.4, 0.6, 0.86, WHITE), p(0, 0, 0.86, 2.4, 0.62, 0.04, '#5b5f5e'), p(-0.6, 0.02, 0.9, 0.55, 0.4, 0.01, STEEL), p(0.6, 0.02, 0.9, 0.58, 0.5, 0.01, '#1a1c1d'), p(0, -0.13, 1.45, 2.4, 0.34, 0.65, WHITE)] },
  fridge: { label: 'Fridge', w: 0.65, d: 0.66, h: 1.85, parts: [p(0, 0, 0, 0.65, 0.64, 1.85, STEEL), p(0, 0.325, 1.2, 0.6, 0.01, 0.012, DARK)] },
  toilet: { label: 'Toilet', w: 0.4, d: 0.68, h: 0.8, parts: [p(0, 0.1, 0, 0.36, 0.46, 0.4, CERAMIC), p(0, -0.25, 0.38, 0.4, 0.18, 0.42, CERAMIC)] },
  basin: { label: 'Washbasin', w: 0.6, d: 0.45, h: 1.9, parts: [p(0, 0, 0.62, 0.6, 0.45, 0.2, CERAMIC), p(0, -0.05, 0, 0.3, 0.25, 0.62, WHITE), p(0, -0.21, 1.15, 0.55, 0.02, 0.75, '#aebfc4')] },
  shower: { label: 'Shower', w: 0.9, d: 0.9, h: 2, parts: [p(0, 0, 0, 0.9, 0.9, 0.06, CERAMIC), p(0, -0.43, 0.06, 0.06, 0.04, 1.94, STEEL), p(0.44, 0, 0.06, 0.02, 0.88, 1.9, '#9fb4ba')] },
  bathtub: { label: 'Bathtub', w: 1.7, d: 0.75, h: 0.56, parts: [p(0, 0, 0, 1.7, 0.75, 0.5, CERAMIC), p(0, 0, 0.5, 1.7, 0.75, 0.05, WHITE), p(0, 0, 0.551, 1.5, 0.55, 0.004, '#b9c6c8')] },
  washer: { label: 'Washing machine', w: 0.6, d: 0.6, h: 0.86, parts: [p(0, 0, 0, 0.6, 0.58, 0.86, WHITE), p(0, 0.292, 0.25, 0.36, 0.01, 0.36, DARK)] },
  desk: { label: 'Desk', w: 1.4, d: 0.7, h: 1.15, parts: [...table('', 1.4, 0.7, 0.74, '#c9b591').parts, p(0, -0.18, 0.86, 0.6, 0.03, 0.34, '#1b1f21'), p(0, -0.18, 0.74, 0.18, 0.14, 0.14, STEEL)] },
  officechair: { label: 'Office chair', w: 0.55, d: 0.55, h: 1, soft: true, parts: [p(0, 0, 0.42, 0.5, 0.48, 0.07, DARK), p(0, -0.23, 0.52, 0.46, 0.05, 0.48, DARK), p(0, 0, 0.08, 0.06, 0.06, 0.34, STEEL), p(0, 0, 0.03, 0.5, 0.06, 0.05, STEEL), p(0, 0, 0.03, 0.06, 0.5, 0.05, STEEL)] },
  meetingtable: table('Meeting table', 2.6, 1.2, 0.74, '#8d7355', DARK),
  whiteboard: { label: 'Whiteboard', w: 2.2, d: 0.08, h: 2, parts: [p(0, 0, 0.9, 2.2, 0.04, 1.1, '#f2f2ee'), p(0, 0.02, 0.88, 2.2, 0.06, 0.03, STEEL)] },
  cabinet: { label: 'Cabinet', w: 0.9, d: 0.45, h: 1.2, parts: [p(0, 0, 0, 0.9, 0.44, 1.2, STEEL), p(0, 0.221, 0.4, 0.86, 0.008, 0.012, DARK), p(0, 0.221, 0.8, 0.86, 0.008, 0.012, DARK)] },
  schooldesk: table('School desk', 1.25, 0.5, 0.72, OAK, STEEL),
  schoolchair: chair('School chair', '#5f7d8c', STEEL),
  labbench: { label: 'Lab bench', w: 2.4, d: 0.8, h: 1.2, parts: [p(0, 0, 0, 2.3, 0.7, 0.86, WHITE), p(0, 0, 0.86, 2.4, 0.8, 0.05, DARK), p(-0.7, 0, 0.91, 0.25, 0.25, 0.28, STEEL)] },
  lockers: { label: 'Lockers', w: 1.2, d: 0.45, h: 1.8, parts: [p(0, 0, 0, 1.2, 0.44, 1.8, '#6f8893'), p(-0.2, 0.222, 0.05, 0.01, 0.006, 1.7, DARK), p(0.2, 0.222, 0.05, 0.01, 0.006, 1.7, DARK)] },
  reception: { label: 'Reception desk', w: 2.2, d: 0.8, h: 1.1, parts: [p(0, 0.3, 0, 2.2, 0.15, 1.1, WALNUT), p(0, -0.05, 0.7, 2.2, 0.65, 0.04, OAK), p(-1.05, -0.05, 0, 0.1, 0.65, 0.7, WALNUT), p(1.05, -0.05, 0, 0.1, 0.65, 0.7, WALNUT)] },
  bench: { label: 'Bench', w: 1.5, d: 0.45, h: 0.45, parts: [p(0, 0, 0.38, 1.5, 0.45, 0.07, OAK), p(-0.6, 0, 0, 0.06, 0.4, 0.38, DARK), p(0.6, 0, 0, 0.06, 0.4, 0.38, DARK)] },
  gondola: shelving('Shop shelving', 2.4, 0.8, 1.6, '#cfcdc6', ['#a65f4a', '#c5a457', '#6e8a79', '#7f8fa3'], 4),
  rail: { label: 'Clothes rail', w: 1.5, d: 0.55, h: 1.45, parts: [p(-0.72, 0, 0, 0.04, 0.5, 1.45, STEEL), p(0.72, 0, 0, 0.04, 0.5, 1.45, STEEL), p(0, 0, 1.41, 1.48, 0.03, 0.03, STEEL), p(-0.35, 0, 0.55, 0.6, 0.42, 0.85, '#75615a'), p(0.32, 0, 0.6, 0.55, 0.42, 0.8, '#5c6f7c')] },
  checkout: { label: 'Checkout', w: 1.9, d: 0.7, h: 1.2, parts: [p(0, 0, 0, 1.9, 0.68, 0.88, '#8b8880'), p(-0.3, 0, 0.88, 1.2, 0.45, 0.02, DARK), p(0.7, 0, 0.88, 0.3, 0.3, 0.32, '#1d2123')] },
  counter: { label: 'Counter', w: 2.4, d: 0.7, h: 1.35, parts: [p(0, 0, 0, 2.4, 0.66, 0.95, WALNUT), p(0, 0, 0.95, 2.4, 0.7, 0.05, LINEN), p(0.7, -0.05, 1, 0.55, 0.45, 0.35, STEEL)] },
  rack: shelving('Pallet rack', 2.7, 1.05, 4, '#b86b3a', ['#a78a63', '#93806a', '#b09a74'], 3),
  lowrack: shelving('Storage rack', 1.6, 0.55, 2, STEEL, ['#a78a63', '#8b8f86'], 4),
  machine: { label: 'Machine', w: 2.4, d: 1.5, h: 1.9, parts: [p(0, 0, 0, 2.4, 1.5, 0.35, DARK), p(-0.3, 0, 0.35, 1.7, 1.3, 1.1, '#5f7f78'), p(-0.3, 0, 1.45, 0.9, 0.8, 0.45, STEEL), p(0.95, 0.4, 0.35, 0.3, 0.3, 1, '#c9a24a')] },
  workbench: { label: 'Workbench', w: 2, d: 0.75, h: 0.92, parts: [p(0, 0, 0.84, 2, 0.75, 0.08, OAK), ...legs(1.9, 0.68, 0.84, STEEL, 0.08), p(0, 0, 0.25, 1.8, 0.6, 0.04, STEEL)] },
  crates: { label: 'Crates', w: 1.2, d: 1, h: 1.1, parts: [p(0, 0, 0, 1.2, 1, 0.14, '#8c6d47'), p(-0.28, 0, 0.14, 0.55, 0.85, 0.5, '#a78a63'), p(0.3, 0, 0.14, 0.55, 0.85, 0.45, '#b09a74'), p(-0.2, 0, 0.64, 0.6, 0.6, 0.42, '#9b815c')] },
} satisfies Record<string, FurnitureType>;

export type FurnitureId = keyof typeof CATALOGUE;
export const furniture = (id: string): FurnitureType | undefined => (CATALOGUE as Record<string, FurnitureType>)[id];
