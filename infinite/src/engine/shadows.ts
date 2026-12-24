import * as THREE from 'three';
import type { Preset } from '../graphics/presets';
import type { Shared } from './environment';

interface Cascade { cam: THREE.OrthographicCamera; rt: THREE.WebGLRenderTarget; range: number; mat: THREE.Matrix4; map: THREE.IUniform }

/** One or two texel-snapped sun cascades rendered from a scene that holds only casters. */
export class Shadows {
  readonly scene = new THREE.Scene();
  private c: Cascade[] = [];
  private frame = 0;
  private drawn = false;

  constructor(private u: Shared) { this.scene.matrixWorldAutoUpdate = false; }

  build(p: Preset) {
    this.dispose();
    for (let i = 0; i < p.shadowCascades; i++) {
      const s = p.shadowSize;
      const depth = new THREE.DepthTexture(s, s, THREE.UnsignedIntType);
      depth.compareFunction = THREE.LessEqualCompare;
      depth.magFilter = depth.minFilter = THREE.LinearFilter;
      const rt = new THREE.WebGLRenderTarget(s, s, { depthTexture: depth, generateMipmaps: false, format: THREE.RedFormat, type: THREE.UnsignedByteType });
      const r = p.shadowRange[i];
      const cam = new THREE.OrthographicCamera(-r, r, r, -r, 1, 520);
      this.c.push({ cam, rt, range: r, mat: i ? this.u.uShadowMat1.value : this.u.uShadowMat0.value, map: i ? this.u.uShadow1 : this.u.uShadow0 });
      this.c[i].map.value = depth;
    }
    const t = (i: number) => (p.shadowCascades > i ? (2 * p.shadowRange[i]) / p.shadowSize : 1);
    this.u.uShadowInfo.value.set(t(0), p.shadowRange[0], t(1), p.shadowRange[1]);
    this.frame = 0;
  }

  get maxRange() { return this.c.length ? this.c[this.c.length - 1].range : 0; }
  invalidate() { this.frame = 0; }
  /** Built, but never drawn. */
  get fresh() { return !this.drawn; }

  render(r: THREE.WebGLRenderer, eye: THREE.Vector3, fwd: THREE.Vector3) {
    const dir = this.u.uSunDir.value;
    this.c.forEach((c, i) => {
      // The wide cascade changes slowly; redraw it every third frame.
      if (i > 0 && this.frame > 1 && this.frame % 3 !== 0) return;
      const { cam } = c;
      const lead = c.range * 0.62;
      const tgt = new THREE.Vector3(eye.x + fwd.x * lead, eye.y * 0.5, eye.z + fwd.z * lead);
      cam.position.copy(tgt).addScaledVector(dir, 260);
      cam.up.set(0, 1, 0);
      cam.lookAt(tgt);
      cam.updateMatrixWorld(true);
      // Snap to whole texels so that edges do not crawl.
      const texel = (2 * c.range) / c.rt.width;
      const o = new THREE.Vector3(0, 0, 0).applyMatrix4(cam.matrixWorldInverse);
      const fx = Math.round(o.x / texel) * texel - o.x, fy = Math.round(o.y / texel) * texel - o.y;
      cam.position.add(new THREE.Vector3(-fx, -fy, 0).applyMatrix4(new THREE.Matrix4().extractRotation(cam.matrixWorld)));
      cam.updateMatrixWorld(true);
      cam.updateProjectionMatrix();
      r.setRenderTarget(c.rt);
      r.clear(true, true, false);
      r.render(this.scene, cam);
      c.mat.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    });
    this.frame++;
    this.drawn = true;
  }

  dispose() {
    for (const c of this.c) { c.rt.depthTexture?.dispose(); c.rt.dispose(); c.map.value = null; }
    this.c = [];
    this.drawn = false;
  }
}
