import * as THREE from 'three';
import type { LightInfo } from '../core/types';
import { CHUNK } from '../core/types';
import type { Capabilities } from '../graphics/capabilities';
import { Preset, PRESETS, PresetName } from '../graphics/presets';
import type { ChunkManager } from '../world/chunkManager';
import type { Interior } from '../world/interiors';
import type { WorkerPool } from '../world/workerPool';
import { createSharedUniforms, Environment } from './environment';
import { Grass, GroundMap, LoadedMask, Particles } from './groundCover';
import { LightManager } from './lights';
import { Materials } from './materials';
import { Pipeline } from './pipeline';
import { Shadows } from './shadows';
import { leafTexture, loadNoise, loadSurfaceTextures } from './textures';
import type { TreeSource } from './vegetation';
import { Vegetation } from './vegetation';
import { Water } from './water';

/** What the renderer needs to know about the moment. Everything else it works out itself. */
export interface View {
  chunks: ChunkManager;
  interior: Interior | null;
  /** Player position in the current space. */
  x: number;
  y: number;
  z: number;
  weights: Float32Array;
  swell: number;
}

/** Owns the GPU. Knows how to draw a world, not what happens in it. */
export class Renderer {
  readonly gl: THREE.WebGLRenderer;
  readonly shared = createSharedUniforms();
  readonly env = new Environment(this.shared);
  readonly mats = new Materials(this.shared);
  readonly camera = new THREE.PerspectiveCamera(72, 1, 0.07, 4600);
  readonly scene = new THREE.Scene();
  /** Dynamic exterior meshes such as doors. Positions relative to the render origin. */
  readonly dynamic = new THREE.Group();
  preset: Preset = PRESETS.medium;
  presetName: PresetName = 'medium';
  /** Multiplied in by the adaptive controller. */
  adaptive = 1;
  userScale = 1;
  ox = 0;
  oz = 0;
  stats = { calls: 0, triangles: 0, geometries: 0, textures: 0, programs: 0, width: 0, height: 0, trees: 0, scale: 1 };
  texturesReady = false;

  readonly pipeline: Pipeline;
  readonly ground = new GroundMap(this.shared);
  private lights = new LightManager(this.shared);
  private shadows = new Shadows(this.shared);
  private water: Water;
  private veg = new Vegetation();
  private grass = new Grass();
  private particles = new Particles();
  private mask: LoadedMask;
  private sky: THREE.Mesh;
  private pivot = new THREE.Group();
  private chunks: ChunkManager | null = null;
  private interiors: THREE.Group | null = null;
  private cell: [number, number] = [1e9, 1e9];
  private cssW = 1;
  private cssH = 1;
  private texSize = 0;
  private texJob = 0;
  private tmp = new THREE.Vector3();
  private lost = false;
  onContext: (lost: boolean) => void = () => {};

  constructor(readonly canvas: HTMLCanvasElement, private pool: WorkerPool, caps: Capabilities) {
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    this.gl.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.gl.toneMapping = THREE.NoToneMapping;
    this.gl.info.autoReset = false;
    this.gl.setPixelRatio(1);
    this.gl.setClearColor(0x000000, 1);
    this.pipeline = new Pipeline(this.gl, this.shared, caps.floatTargets);
    this.water = new Water(this.mats, caps.floatTargets);
    this.water.mesh.layers.set(1);
    this.mask = new LoadedMask(this.mats);
    this.camera.rotation.order = 'YXZ';
    this.camera.layers.enable(1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.sky = new THREE.Mesh(g);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = 5;
    this.scene.add(this.sky, this.water.mesh, this.veg.group, this.dynamic, this.pivot);
    this.shadows.scene.add(this.veg.shadowGroup);
    this.mats.own.uLeaf.value = leafTexture();
    canvas.addEventListener('webglcontextlost', this.onLost);
    canvas.addEventListener('webglcontextrestored', this.onRestored);
  }

  private onLost = (e: Event) => {
    e.preventDefault();
    this.lost = true;
    // Let go of everything while the old context is gone. It is uploaded again on the next draw.
    for (const s of [this.scene, this.shadows.scene]) s.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
    const u = this.shared;
    for (const t of [u.uTexA, u.uTexB, u.uNoise, u.uGround, this.mats.own.uLeaf, this.mats.own.uLoaded]) t.value?.dispose();
    this.pipeline.dispose();
    this.shadows.dispose();
    this.water.release();
    this.mats.dispose();
    this.onContext(true);
  };
  private onRestored = () => {
    this.lost = false;
    this.ground.invalidate();
    this.shadows.invalidate();
    this.setPreset(this.presetName, true);
    this.onContext(false);
  };
  get contextLost() { return this.lost; }

  /** Noise and surface textures, generated in the workers. */
  async load(progress: (f: number) => void) {
    if (!this.shared.uNoise.value) this.shared.uNoise.value = await loadNoise(this.pool);
    await this.loadTextures(progress);
  }

  private async loadTextures(progress: (f: number) => void) {
    const size = this.preset.textureSize;
    if (this.texSize === size) { progress(1); return; }
    const job = ++this.texJob;
    const aniso = Math.min(this.preset.anisotropy, this.gl.capabilities.getMaxAnisotropy());
    const t = await loadSurfaceTextures(this.pool, size, aniso, progress);
    if (job !== this.texJob) { t.a.dispose(); t.b.dispose(); return; }
    this.shared.uTexA.value?.dispose();
    this.shared.uTexB.value?.dispose();
    this.shared.uTexA.value = t.a;
    this.shared.uTexB.value = t.b;
    this.texSize = size;
    this.texturesReady = true;
  }

  setPreset(name: PresetName, force = false) {
    if (name === this.presetName && this.mats.arch && !force) return;
    this.presetName = name;
    this.preset = PRESETS[name];
    const p = this.preset;
    this.mats.build(p);
    this.lights.build(p.lights);
    this.shadows.build(p);
    this.veg.build(this.mats);
    this.grass.build(this.mats, p);
    this.particles.build(this.mats, p);
    this.scene.add(this.grass.mesh!, this.particles.mesh!);
    this.grass.mesh!.layers.set(1);
    this.particles.mesh!.layers.set(1);
    this.sky.material = this.mats.sky;
    this.water.mesh.material = this.mats.water;
    this.dynamic.traverse((o) => { if (o instanceof THREE.Mesh) o.material = this.mats.arch; });
    this.chunks?.setPreset(p);
    this.cell = [1e9, 1e9];
    this.resize(this.cssW, this.cssH, true);
    if (this.texSize && this.texSize !== p.textureSize) void this.loadTextures(() => {});
  }

  /** Attach a session's scene graphs. */
  attach(chunks: ChunkManager, interiors: THREE.Group) {
    this.detach();
    this.chunks = chunks;
    this.interiors = interiors;
    this.pivot.add(chunks.group, interiors);
    this.shadows.scene.add(chunks.casters);
    chunks.setPreset(this.preset);
    this.cell = [1e9, 1e9];
    this.env.snap();
    this.lights.reset();
  }
  detach() {
    if (this.chunks) { this.pivot.remove(this.chunks.group); this.shadows.scene.remove(this.chunks.casters); }
    if (this.interiors) this.pivot.remove(this.interiors);
    this.dynamic.clear();
    this.chunks = this.interiors = null;
  }

  resize(cssW: number, cssH: number, rebuild = false) {
    this.cssW = Math.max(1, cssW);
    this.cssH = Math.max(1, cssH);
    const dpr = Math.min(window.devicePixelRatio || 1, this.preset.maxPixelRatio);
    this.gl.setSize(Math.round(this.cssW * dpr), Math.round(this.cssH * dpr), false);
    this.camera.aspect = this.cssW / this.cssH;
    this.camera.updateProjectionMatrix();
    this.applyScale(rebuild);
  }

  setAdaptive(s: number) { this.adaptive = s; this.applyScale(false); }

  private applyScale(rebuild: boolean) {
    if (!this.mats.arch) return;
    const c = this.gl.domElement;
    const k = Math.max(0.25, Math.min(1.5, this.preset.scale * this.userScale * this.adaptive));
    const w = Math.max(2, Math.round(c.width * k)), h = Math.max(2, Math.round(c.height * k));
    this.stats.scale = k;
    if (rebuild || !this.pipeline.scene) {
      this.pipeline.build(this.preset, w, h);
      this.water.build(w, h, this.preset.reflection);
    } else if (w !== this.stats.width || h !== this.stats.height) {
      this.pipeline.resize(w, h);
      this.water.resize(w, h, this.preset.reflection);
    }
    this.stats.width = w;
    this.stats.height = h;
  }

  /** Keep render coordinates small. */
  setOrigin(ox: number, oz: number) {
    this.ox = ox;
    this.oz = oz;
    this.chunks?.setOrigin(ox, oz);
    this.veg.invalidate();
    this.cell = [1e9, 1e9];
  }

  /** The player has stepped into a different space. */
  spaceChanged() {
    this.lights.reset();
    this.veg.invalidate();
    this.shadows.invalidate();
  }

  private *worldLights(v: View): Iterable<LightInfo> {
    const cx = Math.floor(v.x / CHUNK), cz = Math.floor(v.z / CHUNK);
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const c = v.chunks.get(cx + i, cz + j); if (c) yield* c.data.lights; }
  }

  private setSky(c: THREE.PerspectiveCamera, disc: number) {
    const rot = new THREE.Matrix4().extractRotation(c.matrixWorldInverse);
    this.mats.own.uInvVP.value.multiplyMatrices(c === this.camera ? c.projectionMatrix : this.camera.projectionMatrix, rot).invert();
    this.mats.own.uDisc.value = disc;
  }

  render(dt: number, v: View) {
    if (this.lost || !this.chunks) return;
    const { gl, shared: u, camera: cam, preset: p, env, chunks } = this;
    gl.info.reset();
    const inside = v.interior !== null;
    const ox = inside ? 0 : this.ox, oz = inside ? 0 : this.oz;
    u.uTime.value += dt;
    u.uOriginMod.value.set(((ox % 1024) + 1024) % 1024, ((oz % 1024) + 1024) % 1024);
    env.update(dt, v.weights, v.interior ? v.interior.data.theme : null, p.fogScale);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
    const fwd = cam.getWorldDirection(this.tmp).clone();

    chunks.group.visible = !inside;
    chunks.casters.visible = !inside;
    this.dynamic.visible = !inside;
    this.interiors!.visible = inside;
    if (this.grass.mesh) this.grass.mesh.visible = !inside;
    this.water.mesh.visible = inside ? v.interior!.data.hasWater : chunks.waterNear(v.x, v.z, 900);

    if (!inside) {
      const cx = Math.floor(v.x / CHUNK), cz = Math.floor(v.z / CHUNK);
      chunks.updateLod(v.x, v.z);
      if (chunks.changed || cx !== this.cell[0] || cz !== this.cell[1]) {
        this.cell = [cx, cz];
        this.mask.update(cx, cz, ox, oz, chunks);
        if (chunks.changed) { this.ground.invalidate(); this.veg.invalidate(); this.shadows.invalidate(); }
        chunks.changed = false;
      }
      this.ground.update(v.x, v.z, ox, oz, chunks);
      this.grass.update(cam, this.mats);
      this.water.place(cam.position.x, cam.position.z, 4000);
    } else this.water.place(0, 0, 120);

    const mood = env.mood;
    this.mats.own.uAir.value.set(inside ? 0 : mood.leaves, inside ? 0.8 : mood.dust, 26, inside ? 0.6 : 1);
    this.mats.own.uRipple.value = (inside ? 0.25 : mood.ripple) * v.swell;

    this.lights.update(dt, inside ? v.interior!.data.lights : this.worldLights(v), v.x, cam.position.y, v.z, fwd.x, fwd.z, ox, oz, u.uTime.value);
    const sources: Iterable<TreeSource> = inside ? [v.interior!] : chunks.values();
    this.veg.update(dt, cam, sources, ox, oz, p, inside ? 0 : this.shadows.maxRange);

    // Indoors there is no sun, but the maps must exist before anything samples them.
    if (p.shadowCascades && (!inside || this.shadows.fresh)) this.shadows.render(gl, cam.position, fwd);
    if (this.water.mesh.visible && this.water.reflects) {
      this.water.render(gl, this.scene, cam, (c) => this.setSky(c, 0));
    }
    this.setSky(cam, 1);
    gl.setRenderTarget(this.pipeline.scene);
    gl.clear();
    gl.render(this.scene, cam);
    this.pipeline.finish(cam, env);

    const i = gl.info;
    Object.assign(this.stats, { calls: i.render.calls, triangles: i.render.triangles, geometries: i.memory.geometries, textures: i.memory.textures, programs: i.programs?.length ?? 0, trees: this.veg.drawn });
  }

  /** A small JPEG of what is on screen. Call straight after render(). */
  snapshot(w = 256, h = 160): string {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const s = this.gl.domElement, k = Math.max(w / s.width, h / s.height);
    c.getContext('2d')!.drawImage(s, (w - s.width * k) / 2, (h - s.height * k) / 2, s.width * k, s.height * k);
    return c.toDataURL('image/jpeg', 0.72);
  }

  dispose() {
    this.canvas.removeEventListener('webglcontextlost', this.onLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    this.detach();
    this.mats.dispose();
    this.pipeline.dispose();
    this.water.dispose();
    this.shadows.dispose();
    this.veg.dispose();
    this.grass.dispose();
    this.particles.dispose();
    this.gl.dispose();
  }
}
