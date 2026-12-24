import * as THREE from 'three';
import type { Materials } from './materials';

/** All water in the world shares the plane y = 0, so one mirrored render serves everything. */
export class Water {
  readonly mesh: THREE.Mesh;
  private rt: THREE.WebGLRenderTarget | null = null;
  private cam = new THREE.PerspectiveCamera();

  constructor(private m: Materials, private half: boolean) {
    const g = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.mesh = new THREE.Mesh(g);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
  }

  build(w: number, h: number, fraction: number) {
    this.mesh.material = this.m.water;
    this.rt?.depthTexture?.dispose();
    this.rt?.dispose();
    this.rt = null;
    if (fraction > 0) {
      this.rt = new THREE.WebGLRenderTarget(Math.max(64, Math.round(w * fraction)), Math.max(64, Math.round(h * fraction)), {
        type: this.half ? THREE.HalfFloatType : THREE.UnsignedByteType, generateMipmaps: false,
      });
      this.m.own.uReflection.value = this.rt.texture;
    }
  }

  resize(w: number, h: number, fraction: number) {
    this.rt?.setSize(Math.max(64, Math.round(w * fraction)), Math.max(64, Math.round(h * fraction)));
  }

  get reflects() { return !!this.rt; }

  place(x: number, z: number, extent: number) {
    this.mesh.position.set(x, 0, z);
    this.mesh.scale.set(extent * 2, 1, extent * 2);
    this.mesh.updateMatrixWorld();
  }

  /** Render the scene as seen from below the surface looking up. */
  render(r: THREE.WebGLRenderer, scene: THREE.Scene, main: THREE.PerspectiveCamera, before: (c: THREE.PerspectiveCamera) => void) {
    if (!this.rt) return;
    const c = this.cam;
    const dir = main.getWorldDirection(new THREE.Vector3());
    c.position.set(main.position.x, -main.position.y, main.position.z);
    const t = new THREE.Vector3(main.position.x + dir.x, -main.position.y - dir.y, main.position.z + dir.z);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(main.quaternion);
    c.up.set(up.x, -up.y, up.z);
    c.lookAt(t);
    c.near = main.near;
    c.far = main.far;
    c.updateMatrixWorld(true);
    c.projectionMatrix.copy(main.projectionMatrix);
    c.layers.set(0);
    // World position -> reflection texture coordinates.
    this.m.own.uReflMat.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
    // Slanted near plane along the surface: nothing below the water gets into the reflection.
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.02).applyMatrix4(c.matrixWorldInverse);
    const q = new THREE.Vector4(), v = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant), e = c.projectionMatrix.elements;
    q.x = (Math.sign(v.x) + e[8]) / e[0];
    q.y = (Math.sign(v.y) + e[9]) / e[5];
    q.z = -1;
    q.w = (1 + e[10]) / e[14];
    v.multiplyScalar(2 / v.dot(q));
    e[2] = v.x; e[6] = v.y; e[10] = v.z + 1; e[14] = v.w;
    c.projectionMatrixInverse.copy(main.projectionMatrixInverse);
    before(c);
    r.setRenderTarget(this.rt);
    r.clear();
    r.render(scene, c);
  }

  release() { this.rt?.dispose(); this.rt = null; }
  dispose() { this.release(); this.mesh.geometry.dispose(); }
}
