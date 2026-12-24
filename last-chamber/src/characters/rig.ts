import * as THREE from 'three';

const V = () => new THREE.Vector3();
const Q = () => new THREE.Quaternion();

function frame(dir: THREE.Vector3, normal: THREE.Vector3, out: THREE.Quaternion) {
  const x = dir.clone().normalize();
  const y = normal.clone().addScaledVector(x, -normal.dot(x)).normalize();
  return out.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, x.clone().cross(y)));
}

interface Arm {
  shoulder: THREE.Bone; upper: THREE.Bone; fore: THREE.Bone; hand: THREE.Bone;
  wrist: THREE.Vector3; l1: number; l2: number; upperInv: THREE.Quaternion; foreInv: THREE.Quaternion; pole: THREE.Vector3;
}

/**
 * The skeleton's bind pose is already "seated, hands on the table", with identity rotations.
 * Posing is therefore small world-aligned deltas, plus two-bone IK that keeps the hands planted
 * while the body above them breathes, leans and flinches.
 */
export class Rig {
  readonly bones: Record<string, THREE.Bone> = {};
  private bind: Record<string, THREE.Vector3> = {};
  private arms: Record<'L' | 'R', Arm>;
  readonly face: THREE.Mesh | null = null;

  constructor(root: THREE.Object3D) {
    root.traverse((o) => {
      if ((o as THREE.Bone).isBone) {
        this.bones[o.name] = o as THREE.Bone;
        this.bind[o.name] = o.position.clone();
      }
      const m = o as THREE.Mesh;
      if (m.isMesh && m.morphTargetInfluences?.length) (this as { face: THREE.Mesh }).face = m;
    });
    const abs = (n: string): THREE.Vector3 => {
      const b = this.bones[n];
      const p = this.bind[n].clone();
      return (b.parent as THREE.Bone)?.isBone ? p.add(abs(b.parent!.name)) : p;
    };
    const arm = (s: 'L' | 'R'): Arm => {
      const [S, E, W] = [abs(`upperArm${s}`), abs(`foreArm${s}`), abs(`hand${s}`)];
      const u = E.clone().sub(S), f = W.clone().sub(E), n = u.clone().cross(f);
      return {
        shoulder: this.bones[`shoulder${s}`], upper: this.bones[`upperArm${s}`], fore: this.bones[`foreArm${s}`], hand: this.bones[`hand${s}`],
        wrist: W, l1: u.length(), l2: f.length(), upperInv: frame(u, n, Q()).invert(), foreInv: frame(f, n, Q()).invert(), pole: E.clone().sub(S.clone().add(W).multiplyScalar(0.5)),
      };
    };
    this.arms = { L: arm('L'), R: arm('R') };
  }

  rot(name: string, x = 0, y = 0, z = 0) {
    this.bones[name]?.rotation.set(x, y, z);
  }
  shift(name: string, x: number, y: number, z: number) {
    const b = this.bones[name];
    if (b) b.position.copy(this.bind[name]).add(t0.set(x, y, z));
  }

  /** Put a wrist at its rest position plus `offset`, whatever the torso is doing. */
  reach(s: 'L' | 'R', offset: THREE.Vector3, pitch = 0, roll = 0) {
    const a = this.arms[s];
    // Accumulate the torso chain by hand: far cheaper than updating the whole skeleton twice.
    const p = t1.set(0, 0, 0), q = q0.identity();
    for (const n of ['hips', 'spine', 'chest', `shoulder${s}`]) {
      const b = this.bones[n];
      p.add(t2.copy(b.position).applyQuaternion(q));
      q.multiply(b.quaternion);
    }
    const S = t3.copy(a.upper.position).applyQuaternion(q).add(p);
    const W = t4.copy(a.wrist).add(offset);
    const d = t5.copy(W).sub(S);
    const dist = Math.min(d.length(), (a.l1 + a.l2) * 0.998);
    d.normalize();
    const x = (a.l1 ** 2 - a.l2 ** 2 + dist ** 2) / (2 * dist);
    const h = Math.sqrt(Math.max(a.l1 ** 2 - x ** 2, 0));
    const pole = t6.copy(a.pole).addScaledVector(d, -a.pole.dot(d)).normalize();
    const E = t7.copy(S).addScaledVector(d, x).addScaledVector(pole, h);
    const u = t8.copy(E).sub(S), f = t9.copy(S).addScaledVector(d, dist).sub(E), n = t10.copy(u).cross(f);
    const upper = frame(u, n, q1).multiply(a.upperInv);
    const fore = frame(f, n, q2).multiply(a.foreInv);
    a.upper.quaternion.copy(q.invert()).multiply(upper);
    a.fore.quaternion.copy(q3.copy(upper).invert()).multiply(fore);
    a.hand.quaternion.copy(q3.copy(fore).invert()).multiply(q1.setFromEuler(e0.set(pitch, 0, roll)));
  }

  curl(s: 'L' | 'R', finger: number, a: number, b = a) {
    this.rot(`finger${finger}a${s}`, a);
    this.rot(`finger${finger}b${s}`, b);
  }
  morph(i: number, v: number) {
    if (this.face?.morphTargetInfluences) this.face.morphTargetInfluences[i] = v;
  }
}
const [t0, t1, t2, t3, t4, t5, t6, t7, t8, t9, t10] = Array.from({ length: 11 }, V);
const [q0, q1, q2, q3] = Array.from({ length: 4 }, Q);
const e0 = new THREE.Euler();

/** Order written by tools/build_characters.py. */
export const MORPH = { blink: 0, jaw: 1, browUp: 2, browDown: 3, press: 4, wide: 5, grimace: 6 } as const;
