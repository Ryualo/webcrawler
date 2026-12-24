export type PresetName = 'low' | 'medium' | 'high' | 'ultra';
export const PRESET_ORDER: PresetName[] = ['low', 'medium', 'high', 'ultra'];

export interface Preset {
  /** Starting render scale; adaptive resolution moves below it. */
  scale: number;
  maxPixelRatio: number;
  chunkRadius: number;
  shadowCascades: 0 | 1 | 2;
  shadowSize: number;
  shadowRange: [number, number];
  shadowTaps: number;
  textureSize: number;
  anisotropy: number;
  normalMap: boolean;
  msaa: number;
  fxaa: boolean;
  ao: number;
  bloom: boolean;
  shafts: boolean;
  /** Planar reflection resolution as a fraction of the frame; 0 reflects the sky only. */
  reflection: number;
  lights: number;
  grass: number;
  grassTile: number;
  treeDistance: number;
  treeLod: number;
  particles: number;
  farExtent: number;
  farGrid: number;
  farBoxes: number;
  fogNoise: boolean;
  /** Multiplies fog so that short view distances do not show their edge. */
  fogScale: number;
  terrainLod: [number, number];
}

export const PRESETS: Record<PresetName, Preset> = {
  low: {
    scale: 0.75, maxPixelRatio: 1, chunkRadius: 4, shadowCascades: 1, shadowSize: 1024, shadowRange: [48, 0], shadowTaps: 1, textureSize: 256, anisotropy: 1, normalMap: false,
    msaa: 0, fxaa: true, ao: 0, bloom: false, shafts: false, reflection: 0, lights: 4, grass: 9000, grassTile: 40, treeDistance: 170, treeLod: 20, particles: 120,
    farExtent: 1500, farGrid: 56, farBoxes: 11, fogNoise: false, fogScale: 1.35, terrainLod: [70, 150],
  },
  medium: {
    scale: 1, maxPixelRatio: 1, chunkRadius: 5, shadowCascades: 1, shadowSize: 2048, shadowRange: [72, 0], shadowTaps: 4, textureSize: 512, anisotropy: 4, normalMap: true,
    msaa: 0, fxaa: true, ao: 0, bloom: true, shafts: false, reflection: 0.35, lights: 6, grass: 30000, grassTile: 56, treeDistance: 260, treeLod: 34, particles: 320,
    farExtent: 2000, farGrid: 72, farBoxes: 15, fogNoise: true, fogScale: 1.12, terrainLod: [120, 220],
  },
  high: {
    scale: 1, maxPixelRatio: 1.25, chunkRadius: 7, shadowCascades: 2, shadowSize: 2048, shadowRange: [30, 150], shadowTaps: 4, textureSize: 512, anisotropy: 8, normalMap: true,
    msaa: 4, fxaa: false, ao: 8, bloom: true, shafts: true, reflection: 0.5, lights: 8, grass: 80000, grassTile: 72, treeDistance: 380, treeLod: 52, particles: 700,
    farExtent: 2600, farGrid: 96, farBoxes: 20, fogNoise: true, fogScale: 1, terrainLod: [190, 320],
  },
  ultra: {
    scale: 1, maxPixelRatio: 2, chunkRadius: 9, shadowCascades: 2, shadowSize: 4096, shadowRange: [38, 210], shadowTaps: 9, textureSize: 512, anisotropy: 16, normalMap: true,
    msaa: 4, fxaa: false, ao: 14, bloom: true, shafts: true, reflection: 0.75, lights: 12, grass: 170000, grassTile: 104, treeDistance: 540, treeLod: 85, particles: 1400,
    farExtent: 3200, farGrid: 120, farBoxes: 26, fogNoise: true, fogScale: 0.92, terrainLod: [320, 540],
  },
};
