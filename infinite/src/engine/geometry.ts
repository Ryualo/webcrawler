import * as THREE from 'three';
import type { GeometryData } from '../core/types';

/** Wrap worker output without copying it. */
export function toGeometry(d: GeometryData): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(d.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(d.normal, 4, true));
  g.setAttribute('uv', new THREE.BufferAttribute(d.uv, 2));
  g.setAttribute('aux', new THREE.BufferAttribute(d.aux, 2));
  g.setAttribute('color', new THREE.BufferAttribute(d.color, 4, true));
  g.setAttribute('mat', new THREE.BufferAttribute(d.mat, 4, false));
  g.setIndex(new THREE.BufferAttribute(d.position.length / 3 < 65536 ? new Uint16Array(d.index) : d.index, 1));
  const b = d.bounds;
  g.boundingBox = new THREE.Box3(new THREE.Vector3(b[0], b[1], b[2]), new THREE.Vector3(b[3], b[4], b[5]));
  g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
  return g;
}

export function staticMesh(g: THREE.BufferGeometry, m: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(g, m);
  mesh.matrixAutoUpdate = false;
  return mesh;
}
