import * as THREE from 'three';
import type { Preset } from '../graphics/presets';
import type { Shared } from './environment';
import { ARCH_FRAG, ARCH_VERT, BEAM_FRAG, DEPTH_FRAG, DEPTH_VERT, FARBOX_FRAG, FARBOX_VERT, TERRAIN_FRAG, TERRAIN_VERT } from './shaders/surfaces';
import { BARK_FRAG, BARK_VERT, GRASS_FRAG, GRASS_VERT, LEAF_DEPTH_FRAG, LEAF_FRAG, LEAF_VERT, PARTICLE_FRAG, PARTICLE_VERT, SKY_FRAG, SKY_VERT, TREE_DEPTH_VERT, WATER_FRAG, WATER_VERT } from './shaders/nature';

type U = Record<string, THREE.IUniform>;

/** Every material in the game. One instance of each, reused everywhere. */
export class Materials {
  arch!: THREE.RawShaderMaterial;
  beam!: THREE.RawShaderMaterial;
  terrain!: THREE.RawShaderMaterial;
  far!: THREE.RawShaderMaterial;
  farBox!: THREE.RawShaderMaterial;
  bark!: THREE.RawShaderMaterial;
  leaves: THREE.RawShaderMaterial[] = [];
  leafDepth!: THREE.RawShaderMaterial;
  barkDepth!: THREE.RawShaderMaterial;
  depth!: THREE.RawShaderMaterial;
  grass!: THREE.RawShaderMaterial;
  water!: THREE.RawShaderMaterial;
  sky!: THREE.RawShaderMaterial;
  particles!: THREE.RawShaderMaterial;

  readonly own = {
    uLoaded: { value: null as THREE.Texture | null },
    uLoadedInfo: { value: new THREE.Vector4(0, 0, 0, 64) },
    uLeaf: { value: null as THREE.Texture | null },
    uGrass: { value: new THREE.Vector3(64, 0, 0) },
    uReflection: { value: null as THREE.Texture | null },
    uReflMat: { value: new THREE.Matrix4() },
    uRipple: { value: 1 },
    uInvVP: { value: new THREE.Matrix4() },
    uDisc: { value: 1 },
    uAir: { value: new THREE.Vector4(0, 0, 26, 1) },
  };

  constructor(private shared: Shared) {}

  build(p: Preset) {
    this.dispose();
    const defines: Record<string, string | number> = { SHADOWS: p.shadowCascades, SHADOW_TAPS: p.shadowTaps, SHADOW_TEXEL: (1 / p.shadowSize).toFixed(8), LIGHTS: p.lights };
    if (p.normalMap) defines.NORMAL_MAP = 1;
    if (p.fogNoise) defines.FOG_NOISE = 1;
    const base = { ...this.shared, ...this.own } as unknown as U;
    const mk = (vertexShader: string, fragmentShader: string, extra: U = {}, d: Record<string, string | number> = {}, o: THREE.ShaderMaterialParameters = {}) =>
      new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader, fragmentShader, uniforms: { ...base, ...extra }, defines: { ...defines, ...d }, ...o });

    this.arch = mk(ARCH_VERT, ARCH_FRAG);
    this.beam = mk(ARCH_VERT, BEAM_FRAG, {}, {}, { transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor });
    this.terrain = mk(TERRAIN_VERT, TERRAIN_FRAG);
    this.far = mk(TERRAIN_VERT, TERRAIN_FRAG, {}, { FAR: 1, SHADOWS: 0, LIGHTS: 0 });
    this.farBox = mk(FARBOX_VERT, FARBOX_FRAG, {}, { SHADOWS: 0, LIGHTS: 0 });
    this.bark = mk(BARK_VERT, BARK_FRAG, { uBark: { value: new THREE.Vector3(0.3, 0.25, 0.21) } });
    const a2c = p.msaa > 0;
    const cols: [number[], number[]][] = [
      [[0.3, 0.022, 0.013], [0.66, 0.095, 0.035]], // red
      [[0.52, 0.27, 0.055], [0.76, 0.5, 0.12]], // ochre
      [[0.14, 0.18, 0.055], [0.3, 0.32, 0.11]], // olive
      [[0.2, 0.23, 0.07], [0.42, 0.4, 0.13]], // poplar
      [[0.2, 0.17, 0.12], [0.3, 0.26, 0.18]], // bare (unused leaves)
      [[0.62, 0.55, 0.5], [0.85, 0.8, 0.76]], // white
    ];
    this.leaves = cols.map(([a, b]) =>
      mk(LEAF_VERT, LEAF_FRAG, { uLeafA: { value: new THREE.Vector3(...a) }, uLeafB: { value: new THREE.Vector3(...b) } }, a2c ? { A2C: 1 } : {}, { side: THREE.DoubleSide, alphaToCoverage: a2c }));
    this.grass = mk(GRASS_VERT, GRASS_FRAG, {}, {}, { side: THREE.DoubleSide });
    this.water = mk(WATER_VERT, WATER_FRAG, {}, p.reflection > 0 ? { REFLECT: 1 } : {}, {
      transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    this.sky = mk(SKY_VERT, SKY_FRAG, {}, {}, { depthWrite: false, depthFunc: THREE.LessEqualDepth });
    this.particles = mk(PARTICLE_VERT, PARTICLE_FRAG, {}, {}, { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor });
    const off = { polygonOffset: true, polygonOffsetFactor: 1.6, polygonOffsetUnits: 3 };
    this.depth = mk(DEPTH_VERT, DEPTH_FRAG, {}, {}, { side: THREE.DoubleSide, ...off });
    this.leafDepth = mk(TREE_DEPTH_VERT, LEAF_DEPTH_FRAG, {}, {}, { side: THREE.DoubleSide, ...off });
    this.barkDepth = mk(TREE_DEPTH_VERT, DEPTH_FRAG, {}, {}, off);
  }

  private all() {
    return [this.arch, this.beam, this.terrain, this.far, this.farBox, this.bark, ...this.leaves, this.grass, this.water, this.sky, this.particles, this.depth, this.leafDepth, this.barkDepth].filter(Boolean);
  }
  dispose() {
    for (const m of this.all()) m.dispose();
    this.leaves = [];
  }
}
