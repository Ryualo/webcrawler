import * as THREE from 'three';
import { WorldwalkError } from '@/core/errors';
import type { LonLat } from '@/core/types';
import type { IndoorArea, IndoorMap } from '@/data/providers';
import { parseLevelList } from '@/data/overpass';

export const MODEL_FORMATS = ['glb', 'gltf', 'obj', 'ply', 'stl'] as const;
export type ModelFormat = (typeof MODEL_FORMATS)[number];
export const MODEL_ACCEPT = MODEL_FORMATS.map((f) => `.${f}`).join(',');
const MAX_MODEL_BYTES = 150_000_000;
const MAX_IMAGE_BYTES = 40_000_000;

export interface ImportedModel {
  /** z-up metres, base centred on the origin. */
  object: THREE.Group;
  format: ModelFormat;
  triangles: number;
  points: number;
  size: [number, number, number];
  warnings: string[];
}

export const extensionOf = (name: string) => (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? '').toLowerCase();

const refuse = (message: string) => new WorldwalkError('unsupported', message);

async function parse(format: ModelFormat, data: ArrayBuffer): Promise<{ object: THREE.Object3D; up: 'y' | 'z' }> {
  const wrap = (g: THREE.BufferGeometry): THREE.Object3D => {
    const coloured = !!g.getAttribute('color');
    if (format === 'ply' && !g.index) return new THREE.Points(g, new THREE.PointsMaterial({ size: 0.02, vertexColors: coloured, color: coloured ? '#ffffff' : '#c8c0b0' }));
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: coloured, color: coloured ? '#ffffff' : '#c8c0b0', roughness: 0.9 }));
  };
  switch (format) {
    case 'glb':
    case 'gltf': {
      if (format === 'gltf') checkSelfContained(data);
      const [{ GLTFLoader }, { DRACOLoader }, { MeshoptDecoder }] = await Promise.all([
        import('three/examples/jsm/loaders/GLTFLoader.js'),
        import('three/examples/jsm/loaders/DRACOLoader.js'),
        import('three/examples/jsm/libs/meshopt_decoder.module.js'),
      ]);
      const draco = new DRACOLoader();
      try {
        const gltf = await new GLTFLoader().setDRACOLoader(draco).setMeshoptDecoder(MeshoptDecoder).parseAsync(data, '');
        return { object: gltf.scene, up: 'y' };
      } finally {
        draco.dispose();
      }
    }
    case 'obj': {
      const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js');
      const object = new OBJLoader().parse(new TextDecoder().decode(data));
      object.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) m.material = new THREE.MeshStandardMaterial({ color: '#c8c0b0', roughness: 0.9, vertexColors: !!m.geometry.getAttribute('color') });
      });
      return { object, up: 'y' };
    }
    case 'ply': {
      const { PLYLoader } = await import('three/examples/jsm/loaders/PLYLoader.js');
      return { object: wrap(new PLYLoader().parse(data)), up: 'z' };
    }
    case 'stl': {
      const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js');
      return { object: wrap(new STLLoader().parse(data)), up: 'z' };
    }
  }
}

/** A lone .gltf that points at other files cannot be opened, and must not fetch them from the web. */
function checkSelfContained(data: ArrayBuffer): void {
  let json: { buffers?: { uri?: string }[]; images?: { uri?: string }[] };
  try {
    json = JSON.parse(new TextDecoder().decode(data));
  } catch {
    throw refuse('This .gltf file is damaged.');
  }
  if ([...(json.buffers ?? []), ...(json.images ?? [])].some((x) => x.uri && !x.uri.startsWith('data:'))) {
    throw refuse('This .gltf keeps its data in separate files. Export it as a single .glb and try again.');
  }
}

/** Reads a model or scan and brings it to metres, z-up, standing on the ground at the origin. */
export async function importModel(file: File | Blob, name: string, options: { up?: 'y' | 'z'; unit?: number; maxTriangles?: number; maxTexture?: number } = {}): Promise<ImportedModel> {
  const format = extensionOf(name) as ModelFormat;
  if (!MODEL_FORMATS.includes(format)) throw refuse(`Can’t open .${extensionOf(name) || '?'} files. Use GLB, GLTF, OBJ, PLY or STL.`);
  if (file.size > MAX_MODEL_BYTES) throw refuse(`This file is ${Math.round(file.size / 1e6)} MB. The limit is ${MAX_MODEL_BYTES / 1e6} MB.`);
  let parsed: Awaited<ReturnType<typeof parse>>;
  try {
    parsed = await parse(format, await file.arrayBuffer());
  } catch (error) {
    if (error instanceof WorldwalkError) throw error;
    throw new WorldwalkError('bad-response', `This ${format.toUpperCase()} file could not be read. It may be damaged or use an unsupported extension.`, String(error));
  }
  const warnings: string[] = [];
  let triangles = 0;
  let points = 0;
  const textures = new Set<THREE.Texture>();
  parsed.object.traverse((o) => {
    if ((o as THREE.Light).isLight || (o as THREE.Camera).isCamera) o.visible = false;
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      triangles += (m.geometry.index?.count ?? m.geometry.getAttribute('position')?.count ?? 0) / 3;
      for (const mat of [m.material].flat()) for (const v of Object.values(mat)) if ((v as THREE.Texture)?.isTexture) textures.add(v as THREE.Texture);
    } else if ((o as THREE.Points).isPoints) points += (o as THREE.Points).geometry.getAttribute('position')?.count ?? 0;
  });
  if (!triangles && !points) throw new WorldwalkError('empty', 'This file has no geometry in it.');
  if (options.maxTexture) for (const t of textures) shrinkTexture(t, options.maxTexture);

  const object = new THREE.Group();
  object.name = name;
  if ((options.up ?? parsed.up) === 'y') parsed.object.rotation.x += Math.PI / 2;
  object.add(parsed.object);
  object.scale.setScalar(options.unit ?? 1);
  object.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(object);
  if (box.isEmpty() || !Number.isFinite(box.min.x + box.max.x)) throw new WorldwalkError('bad-response', 'This model has invalid coordinates.');
  const size = box.getSize(new THREE.Vector3());
  const centre = box.getCenter(new THREE.Vector3());
  const k = object.scale.x;
  parsed.object.position.x -= centre.x / k;
  parsed.object.position.y -= centre.y / k;
  parsed.object.position.z -= box.min.z / k;

  const budget = options.maxTriangles ?? 1_500_000;
  if (triangles > budget) warnings.push(`${Math.round(triangles / 1000).toLocaleString('en')} k triangles is heavy for this device. Simplify it for smooth walking.`);
  if (points > 5_000_000) warnings.push('A point cloud this dense may be slow. Thin it out for smooth walking.');
  const longest = Math.max(size.x, size.y, size.z);
  if (longest > 1500) warnings.push('It is more than 1.5 km across. The file may be in millimetres or centimetres.');
  if (longest < 0.05) warnings.push('It is smaller than 5 cm. The file may use a different unit.');
  return { object, format, triangles: Math.round(triangles), points, size: [size.x, size.y, size.z], warnings };
}

function shrinkTexture(t: THREE.Texture, max: number): void {
  const image = t.image as (CanvasImageSource & { width: number; height: number; close?: () => void }) | undefined;
  if (!image?.width || Math.max(image.width, image.height) <= max || typeof document === 'undefined') return;
  const k = max / Math.max(image.width, image.height);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(image.width * k));
  c.height = Math.max(1, Math.round(image.height * k));
  c.getContext('2d')?.drawImage(image, 0, 0, c.width, c.height);
  image.close?.();
  t.image = c;
  t.needsUpdate = true;
}

/** Releases an imported model, textures included. */
export function disposeModel(object: THREE.Object3D): void {
  object.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    for (const mat of [m.material ?? []].flat() as THREE.Material[]) {
      for (const v of Object.values(mat)) if ((v as THREE.Texture)?.isTexture) (v as THREE.Texture).dispose();
      mat.dispose();
    }
  });
  object.removeFromParent();
}

/**
 * Re-encodes a floor-plan picture at a sensible size. Redrawing it also drops embedded
 * metadata such as the GPS position phones write into photos.
 */
export async function importPlanImage(file: File | Blob, maxSide = 2400): Promise<{ blob: Blob; pixels: [number, number] }> {
  if (file.type && !/^image\/(png|jpe?g|webp|avif|gif|bmp)$/.test(file.type)) throw refuse('Use a PNG, JPEG or WebP picture. Save PDF pages as images first.');
  if (file.size > MAX_IMAGE_BYTES) throw refuse('This picture is larger than 40 MB.');
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new WorldwalkError('bad-response', 'This picture could not be read.');
  }
  const k = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * k);
  canvas.height = Math.round(bitmap.height * k);
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/webp', 0.86));
  if (!blob) throw new WorldwalkError('unavailable', 'This browser could not store the picture.');
  return { blob, pixels: [canvas.width, canvas.height] };
}

interface GeoJson {
  type?: string;
  features?: { id?: string | number; geometry?: { type: string; coordinates: unknown } | null; properties?: Record<string, unknown> | null }[];
}

const INDOOR_KIND: Record<string, IndoorArea['kind']> = { room: 'room', corridor: 'corridor', area: 'area', wall: 'wall' };

/** Indoor GeoJSON using OpenStreetMap's Simple Indoor Tagging keys (indoor, level, name, door). */
export function parseIndoorGeoJSON(text: string, source: string): IndoorMap {
  let json: GeoJson;
  try {
    json = JSON.parse(text) as GeoJson;
  } catch {
    throw new WorldwalkError('bad-response', 'This is not valid JSON.');
  }
  if (json.type !== 'FeatureCollection' || !Array.isArray(json.features)) throw refuse('Use a GeoJSON FeatureCollection.');
  const areas: IndoorArea[] = [];
  const doors: IndoorMap['doors'] = [];
  const point = (p: unknown): p is LonLat => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;
  json.features.forEach((f, i) => {
    const p = f.properties ?? {};
    const levels = parseLevelList(String(p.level ?? '0'));
    const g = f.geometry;
    if (!g) return;
    if (g.type === 'Point' && (p.door || p.indoor === 'door') && point(g.coordinates)) {
      for (const level of levels) doors.push({ position: [g.coordinates[0], g.coordinates[1]], level });
      return;
    }
    const kind = p.stairs === 'yes' || p.highway === 'steps' ? 'stairs' : p.highway === 'elevator' ? 'elevator' : INDOOR_KIND[String(p.indoor ?? '')];
    if (!kind) return;
    const polys = (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []) as unknown[][];
    polys.forEach((rings, k) => {
      const clean = rings.map((r) => (Array.isArray(r) ? r.filter(point).slice(0, -1).map((q): LonLat => [q[0], q[1]]) : []));
      if ((clean[0]?.length ?? 0) < 3) return;
      for (const level of levels) {
        areas.push({ id: `${f.id ?? i}/${k}/${level}`, level, kind, name: typeof p.name === 'string' ? p.name : typeof p.ref === 'string' ? p.ref : undefined, polygon: { outer: clean[0], holes: clean.slice(1).filter((h) => h.length > 2) } });
      }
    });
  });
  if (!areas.length) throw new WorldwalkError('empty', 'No indoor rooms found. Areas need an “indoor” property such as room, corridor or area.');
  return { areas, doors, source, attribution: source };
}
