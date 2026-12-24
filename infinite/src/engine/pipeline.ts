import * as THREE from 'three';
import type { Preset } from '../graphics/presets';
import type { Environment, Shared } from './environment';
import { AO_BLUR_FRAG, BRIGHT_FRAG, DOWN_FRAG, FINAL_FRAG, FS_VERT, SHAFT_FRAG, SSAO_FRAG, UP_FRAG } from './shaders/post';

const BLOOM_LEVELS = 5;

/** HDR frame -> ambient occlusion, bloom, sun shafts, tone mapping, grade. */
export class Pipeline {
  scene!: THREE.WebGLRenderTarget;
  private ao: THREE.WebGLRenderTarget[] = [];
  private bloom: THREE.WebGLRenderTarget[] = [];
  private shaft: THREE.WebGLRenderTarget | null = null;
  private mats: Record<string, THREE.RawShaderMaterial> = {};
  private quad: THREE.Mesh;
  private qs = new THREE.Scene();
  private qc = new THREE.Camera();
  fade = 1;
  private sun = new THREE.Vector4();

  constructor(private r: THREE.WebGLRenderer, private u: Shared, private halfFloat: boolean) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.quad = new THREE.Mesh(g);
    this.quad.frustumCulled = false;
    this.qs.add(this.quad);
  }

  build(p: Preset, w: number, h: number) {
    this.dispose();
    const type = this.halfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType;
    const depth = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    const o = { type, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false } as const;
    this.scene = new THREE.WebGLRenderTarget(w, h, { ...o, depthTexture: depth, samples: p.msaa });
    const flat = { ...o, depthBuffer: false };
    const half = (k: number) => [Math.max(1, Math.round(w / k)), Math.max(1, Math.round(h / k))] as const;
    if (p.ao) for (let i = 0; i < 2; i++) this.ao.push(new THREE.WebGLRenderTarget(...half(2), { ...flat, type: THREE.UnsignedByteType, format: THREE.RedFormat }));
    if (p.bloom) for (let i = 0; i < BLOOM_LEVELS; i++) this.bloom.push(new THREE.WebGLRenderTarget(...half(2 ** (i + 1)), flat));
    if (p.shafts) this.shaft = new THREE.WebGLRenderTarget(...half(4), { ...flat, type: THREE.UnsignedByteType, format: THREE.RedFormat });

    const tex = () => ({ value: null as THREE.Texture | null });
    const mk = (frag: string, uniforms: Record<string, THREE.IUniform>, defines: Record<string, number> = {}, extra: THREE.ShaderMaterialParameters = {}) =>
      new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: FS_VERT, fragmentShader: frag, uniforms, defines, depthTest: false, depthWrite: false, ...extra });
    const texel = () => ({ value: new THREE.Vector2() });
    this.mats = {
      final: mk(FINAL_FRAG, {
        uSrc: tex(), uTexel: texel(), uBloom: tex(), uAO: tex(), uShaft: tex(), uShaftCol: this.u.uGlow, uMix: { value: new THREE.Vector4() }, uLift: { value: new THREE.Vector3() },
        uGain: { value: new THREE.Vector3(1, 1, 1) }, uGrade: { value: new THREE.Vector4(1, 1, 0.5, 0.02) }, uFade: { value: 1 }, uTime: this.u.uTime,
      }, { ...(p.fxaa ? { FXAA: 1 } : {}), ...(p.ao ? { AO: 1 } : {}), ...(p.bloom ? { BLOOM: 1 } : {}), ...(p.shafts ? { SHAFTS: 1 } : {}) }),
    };
    if (p.ao) {
      this.mats.ao = mk(SSAO_FRAG, { uDepth: tex(), uProj: { value: new THREE.Vector4() }, uTexel: texel(), uP11: { value: 1 } }, { AO_SAMPLES: p.ao });
      this.mats.blur = mk(AO_BLUR_FRAG, { uSrc: tex(), uDepth: tex(), uDir: texel() });
    }
    if (p.bloom) {
      this.mats.bright = mk(BRIGHT_FRAG, { uSrc: tex(), uTexel: texel() });
      this.mats.down = mk(DOWN_FRAG, { uSrc: tex(), uTexel: texel() });
      this.mats.up = mk(UP_FRAG, { uSrc: tex(), uTexel: texel(), uGain: { value: 0.85 } }, {}, { transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor });
    }
    if (p.shafts) this.mats.shaft = mk(SHAFT_FRAG, { uDepth: tex(), uSun: { value: new THREE.Vector3() }, uAspect: { value: 1 } });
  }

  /** New resolution, same passes: no shader is compiled. */
  resize(w: number, h: number) {
    const half = (t: THREE.WebGLRenderTarget, k: number) => t.setSize(Math.max(1, Math.round(w / k)), Math.max(1, Math.round(h / k)));
    this.scene.setSize(w, h);
    for (const t of this.ao) half(t, 2);
    this.bloom.forEach((t, i) => half(t, 2 ** (i + 1)));
    if (this.shaft) half(this.shaft, 4);
  }

  private pass(m: THREE.RawShaderMaterial, target: THREE.WebGLRenderTarget | null) {
    this.quad.material = m;
    this.r.setRenderTarget(target);
    this.r.render(this.qs, this.qc);
  }

  finish(cam: THREE.PerspectiveCamera, env: Environment) {
    const { mats, scene } = this;
    const src = scene.texture, depth = scene.depthTexture;
    const f = mats.final.uniforms;
    if (mats.ao) {
      const a = mats.ao.uniforms, b = mats.blur.uniforms;
      a.uDepth.value = depth;
      a.uProj.value.set(1 / cam.projectionMatrix.elements[0], 1 / cam.projectionMatrix.elements[5], cam.near, cam.far);
      a.uTexel.value.set(1 / this.ao[0].width, 1 / this.ao[0].height);
      a.uP11.value = cam.projectionMatrix.elements[5];
      this.pass(mats.ao, this.ao[0]);
      b.uDepth.value = depth;
      b.uSrc.value = this.ao[0].texture; b.uDir.value.set(1.3 / this.ao[0].width, 0);
      this.pass(mats.blur, this.ao[1]);
      b.uSrc.value = this.ao[1].texture; b.uDir.value.set(0, 1.3 / this.ao[0].height);
      this.pass(mats.blur, this.ao[0]);
      f.uAO.value = this.ao[0].texture;
    }
    if (mats.bright) {
      mats.bright.uniforms.uSrc.value = src;
      mats.bright.uniforms.uTexel.value.set(1 / scene.width, 1 / scene.height);
      this.pass(mats.bright, this.bloom[0]);
      for (let i = 1; i < BLOOM_LEVELS; i++) {
        mats.down.uniforms.uSrc.value = this.bloom[i - 1].texture;
        mats.down.uniforms.uTexel.value.set(1 / this.bloom[i - 1].width, 1 / this.bloom[i - 1].height);
        this.pass(mats.down, this.bloom[i]);
      }
      for (let i = BLOOM_LEVELS - 1; i > 0; i--) {
        mats.up.uniforms.uSrc.value = this.bloom[i].texture;
        mats.up.uniforms.uTexel.value.set(0.5 / this.bloom[i].width, 0.5 / this.bloom[i].height);
        const auto = this.r.autoClear;
        this.r.autoClear = false;
        this.pass(mats.up, this.bloom[i - 1]);
        this.r.autoClear = auto;
      }
      f.uBloom.value = this.bloom[0].texture;
    }
    let shaft = 0;
    if (mats.shaft && this.shaft) {
      // Where the sun is on screen, if it is in front of us at all.
      const d = this.u.uSunDir.value;
      this.sun.set(cam.position.x + d.x * 1000, cam.position.y + d.y * 1000, cam.position.z + d.z * 1000, 1).applyMatrix4(cam.matrixWorldInverse).applyMatrix4(cam.projectionMatrix);
      if (this.sun.w > 0 && this.u.uIndoor.value < 0.5) {
        const x = this.sun.x / this.sun.w / 2 + 0.5, y = this.sun.y / this.sun.w / 2 + 0.5;
        const out = Math.max(Math.abs(x - 0.5), Math.abs(y - 0.5));
        shaft = Math.max(0, 1 - Math.max(0, out - 0.5) * 1.6);
        if (shaft > 0) {
          mats.shaft.uniforms.uDepth.value = depth;
          mats.shaft.uniforms.uSun.value.set(x, y, shaft);
          mats.shaft.uniforms.uAspect.value = scene.width / scene.height;
          this.pass(mats.shaft, this.shaft);
        }
      }
      f.uShaft.value = this.shaft.texture;
    }
    f.uSrc.value = src;
    f.uTexel.value.set(1 / scene.width, 1 / scene.height);
    f.uMix.value.set(env.bloom, 1, shaft > 0 ? 0.3 : 0, env.exposure);
    f.uLift.value.copy(env.lift);
    f.uGain.value.copy(env.gain);
    f.uGrade.value.set(env.sat, 1.17, 0.5, 0.022);
    f.uFade.value = this.fade;
    this.pass(mats.final, null);
  }

  dispose() {
    this.quad.geometry.dispose();
    if (this.scene) { this.scene.depthTexture?.dispose(); this.scene.dispose(); }
    for (const t of [...this.ao, ...this.bloom]) t.dispose();
    this.shaft?.dispose();
    for (const m of Object.values(this.mats)) m.dispose();
    this.ao = []; this.bloom = []; this.shaft = null; this.mats = {};
  }
}
