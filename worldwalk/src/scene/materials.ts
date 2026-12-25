import * as THREE from 'three';
import type { QualityProfile } from '@/quality/RenderingQualityManager';
import type { MeshArrays } from '@/reconstruction/mesh';
import type { SurfaceKey } from '@/reconstruction/shell';
import type { BuildingSpec } from '@/reconstruction/spec';

type Pattern = 'brick' | 'plaster' | 'concrete' | 'panel' | 'wood' | 'tile' | 'carpet';

/** Metres covered by one repeat of each pattern. */
const SCALE: Record<Pattern, number> = { brick: 1.2, plaster: 2, concrete: 3, panel: 2.4, wood: 1.6, tile: 1.2, carpet: 1 };

/** Paints a tileable greyscale detail map. Colour comes from the geometry, so one map serves every building. */
function paint(pattern: Pattern, size: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  let seed = pattern.length * 7919;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const grey = (v: number) => `rgb(${v},${v},${v})`;
  g.fillStyle = grey(236);
  g.fillRect(0, 0, size, size);
  const speckle = (n: number, spread: number, dot: number) => {
    for (let i = 0; i < n; i++) {
      g.fillStyle = grey(236 + (rand() - 0.6) * spread);
      g.fillRect(rand() * size, rand() * size, dot, dot);
    }
  };
  if (pattern === 'brick') {
    const rows = 16;
    const h = size / rows;
    const w = size / 5;
    g.fillStyle = grey(196);
    g.fillRect(0, 0, size, size);
    for (let r = 0; r < rows; r++) {
      for (let k = -1; k < 6; k++) {
        g.fillStyle = grey(222 + rand() * 33);
        g.fillRect(k * w + (r % 2 ? w / 2 : 0) + 1, r * h + 1, w - 2, h - 2);
      }
    }
  } else if (pattern === 'wood') {
    const boards = 8;
    const h = size / boards;
    for (let r = 0; r < boards; r++) {
      const joint = rand() * size;
      for (const from of [joint - size, joint]) {
        g.fillStyle = grey(206 + rand() * 46);
        g.fillRect(from, r * h, size, h);
      }
      for (let i = 0; i < 9; i++) {
        g.fillStyle = `rgba(90,90,90,${rand() * 0.1})`;
        g.fillRect(0, r * h + rand() * h, size, 1);
      }
      g.fillStyle = grey(150);
      g.fillRect(0, r * h, size, Math.max(1, size / 256));
      g.fillRect(joint, r * h, Math.max(1, size / 256), h);
    }
  } else if (pattern === 'tile') {
    const n = 3;
    const w = size / n;
    g.fillStyle = grey(176);
    g.fillRect(0, 0, size, size);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      g.fillStyle = grey(232 + rand() * 20);
      g.fillRect(i * w + 1, j * w + 1, w - 2, w - 2);
    }
  } else if (pattern === 'panel') {
    for (let i = 0; i < 8; i++) {
      g.fillStyle = grey(i % 2 ? 214 : 245);
      g.fillRect((i * size) / 8, 0, size / 8, size);
    }
  } else speckle(size * (pattern === 'carpet' ? 60 : 14), pattern === 'carpet' ? 70 : 26, pattern === 'carpet' ? 1.5 : 2);
  if (pattern === 'concrete') {
    g.strokeStyle = 'rgba(80,80,80,.25)';
    g.strokeRect(0, 0, size, size);
  }
  return c;
}

/** Owns every shared material and texture. One set per scene; disposed and rebuilt when the profile changes. */
export class AssetManager {
  private readonly textures = new Map<Pattern, THREE.Texture | null>();
  private readonly materials = new Map<string, THREE.Material>();

  constructor(private profile: QualityProfile) {}

  setProfile(profile: QualityProfile): void {
    this.dispose();
    this.profile = profile;
  }

  private texture(pattern: Pattern): THREE.Texture | null {
    if (!this.profile.textureSize) return null;
    let t = this.textures.get(pattern);
    if (t === undefined) {
      t = new THREE.CanvasTexture(paint(pattern, this.profile.textureSize));
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.setScalar(1 / SCALE[pattern]);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = this.profile.anisotropy;
      this.textures.set(pattern, t);
    }
    return t;
  }

  private make(key: string, options: THREE.MeshStandardMaterialParameters, pattern?: Pattern): THREE.Material {
    let m = this.materials.get(key);
    if (!m) {
      const map = pattern ? this.texture(pattern) : null;
      if (this.profile.name === 'low') {
        const { roughness: _r, metalness: _m, ...rest } = options;
        m = new THREE.MeshLambertMaterial({ ...rest, map });
      } else m = new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0, ...options, map });
      m.name = key;
      this.materials.set(key, m);
    }
    return m;
  }

  /** Buildings seen from outside, many per mesh. */
  get massing(): THREE.Material {
    return this.make('massing', { vertexColors: true });
  }
  get furniture(): THREE.Material {
    return this.make('furniture', { vertexColors: true, roughness: 0.75 });
  }
  get frame(): THREE.Material {
    return this.make('frame', { color: '#e6e2d9', roughness: 0.6 });
  }
  get glass(): THREE.Material {
    return this.make('glass', { color: '#9db4bd', transparent: true, opacity: 0.28, roughness: 0.08, metalness: 0.1, side: THREE.DoubleSide, depthWrite: false });
  }
  get lamp(): THREE.Material {
    let m = this.materials.get('lamp');
    if (!m) this.materials.set('lamp', (m = new THREE.MeshBasicMaterial({ color: '#fff4dc', name: 'lamp' })));
    return m;
  }
  leaf(kind: 'door' | 'elevator' | 'entrance'): THREE.Material {
    return kind === 'elevator' ? this.make('steel', { color: '#a5abad', roughness: 0.4, metalness: 0.5 }) : kind === 'entrance' ? this.make('entrance', { color: '#4e3b2f', roughness: 0.6 }) : this.make('leaf', { color: '#c9b79c', roughness: 0.7 }, 'plaster');
  }

  surface(key: SurfaceKey, spec: BuildingSpec): THREE.Material {
    switch (key) {
      case 'facade':
        return this.make(`facade-${spec.wallMaterial}`, { vertexColors: true }, spec.wallMaterial);
      case 'floor-wood':
        return this.make(key, { vertexColors: true, roughness: 0.6 }, 'wood');
      case 'floor-tile':
        return this.make(key, { vertexColors: true, roughness: 0.45 }, 'tile');
      case 'floor-carpet':
        return this.make(key, { vertexColors: true, roughness: 1 }, 'carpet');
      case 'floor-concrete':
        return this.make(key, { vertexColors: true }, 'concrete');
      case 'plaster':
        return this.make(key, { vertexColors: true }, 'plaster');
      default:
        return this.make('plain', { vertexColors: true });
    }
  }

  dispose(): void {
    for (const m of this.materials.values()) m.dispose();
    for (const t of this.textures.values()) t?.dispose();
    this.materials.clear();
    this.textures.clear();
  }
}

export function toGeometry(m: MeshArrays): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(m.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(m.normal, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(m.uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(m.color, 4, true));
  // Small meshes don't need 32-bit indices.
  g.setIndex(new THREE.BufferAttribute(m.position.length / 3 < 65536 ? new Uint16Array(m.index) : m.index, 1));
  g.computeBoundingSphere();
  return g;
}

/** Frees everything a subtree uploaded, except shared materials. */
export function disposeTree(root: THREE.Object3D): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.geometry && !mesh.geometry.userData.shared) mesh.geometry.dispose();
    if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
  });
  root.removeFromParent();
}
