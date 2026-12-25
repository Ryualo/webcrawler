import * as THREE from 'three';
import { insetPolygon, ringsOf } from '@/core/polygon';
import type { Pt } from '@/core/types';
import { CATALOGUE, furniture, type FurnitureId } from '@/interior/catalogue';
import { innerPolygon } from '@/interior/engine';
import type { CoreSpec, DerivedFloor } from '@/interior/types';
import type { QualityProfile } from '@/quality/RenderingQualityManager';
import { writeFlatOpenings } from '@/reconstruction/chunk';
import { MeshWriter, type MeshArrays } from '@/reconstruction/mesh';
import { writeParapet, writeRoof } from '@/reconstruction/roof';
import { buildFloorDetail, type DoorLeaf, type FloorDetail, type SurfaceKey } from '@/reconstruction/shell';
import type { BuildingSpec } from '@/reconstruction/spec';
import { disposeTree, toGeometry, type AssetManager } from './materials';

const furnitureGeometry = new Map<string, THREE.BufferGeometry>();

/** One small mesh per furniture type, shared by every instance in the app. */
export function furnitureMesh(id: string): THREE.BufferGeometry | null {
  const f = furniture(id);
  if (!f) return null;
  let g = furnitureGeometry.get(id);
  if (!g) {
    const w = new MeshWriter();
    for (const p of f.parts) w.box(p.at[0], p.at[1], p.size[0], p.size[1], p.at[2], p.at[2] + p.size[2], p.colour, 0, p.at[2] > 0.3);
    g = toGeometry(w.toArrays());
    g.userData.shared = true;
    furnitureGeometry.set(id, g);
  }
  return g;
}

interface Leaf {
  data: DoorLeaf;
  pivot: THREE.Object3D;
  open: number;
  target: number;
}

interface FloorView {
  group: THREE.Group;
  ceiling: THREE.Mesh | null;
  detail: FloorDetail;
  leaves: Leaf[];
  items: { mesh: THREE.InstancedMesh; ids: string[] }[];
}

export type DerivedLookup = (floor: number) => DerivedFloor | null;

/** The one building shown in full. Storeys are built when needed and freed when far away. */
export class ActiveBuilding {
  readonly group = new THREE.Group();
  /** Uploaded models placed by the user. */
  readonly attachments = new THREE.Group();
  private readonly shell: THREE.Mesh;
  private readonly roof: THREE.Mesh;
  private readonly floorEnd: number[] = [];
  private readonly floors = new Map<number, FloorView>();
  private readonly wall: number;
  private readonly openDoors = new Set<string>();
  private cut: number | null = null;
  private detailed: number[] = [];
  private withCeilings = true;

  constructor(
    readonly spec: BuildingSpec,
    private core: CoreSpec | null,
    private derived: DerivedLookup,
    private readonly assets: AssetManager,
    private readonly profile: QualityProfile,
  ) {
    this.group.position.set(spec.frame.origin[0], spec.frame.origin[1], 0);
    this.group.rotation.z = spec.frame.angle;
    this.group.name = spec.name ?? 'building';
    this.wall = innerPolygon(spec).wall;

    const w = new MeshWriter();
    for (const f of spec.floors) {
      for (const r of ringsOf(spec.footprint)) for (let i = 0; i < r.length; i++) w.wall(r[i], r[(i + 1) % r.length], f.elevation, f.elevation + f.height, spec.wallColour);
      writeFlatOpenings(w, spec, f.index);
      this.floorEnd.push(w.indexCount);
    }
    this.shell = this.mesh(w.toArrays(), assets.massing, 'exterior');
    const roof = new MeshWriter();
    writeRoof(roof, spec.footprint, spec.eave, spec.roof, spec.wallColour, spec.roofColour);
    if (spec.roof.shape === 'flat') {
      const inset = insetPolygon(spec.footprint, 0.25);
      if (inset) writeParapet(roof, spec.footprint, inset, spec.eave, spec.wallColour);
    }
    this.roof = this.mesh(roof.toArrays(), assets.massing, 'roof');
    this.group.add(this.shell, this.roof, this.attachments);
  }

  private mesh(m: MeshArrays, material: THREE.Material, name: string): THREE.Mesh {
    const mesh = new THREE.Mesh(toGeometry(m), material);
    mesh.name = name;
    mesh.castShadow = mesh.receiveShadow = this.profile.shadows;
    return mesh;
  }

  setInterior(core: CoreSpec | null, derived: DerivedLookup): void {
    this.core = core;
    this.derived = derived;
    for (const i of [...this.floors.keys()]) this.dropFloor(i);
    this.show(this.cut, this.detailed, this.withCeilings);
  }

  /** Rebuilds one storey after an edit. */
  refreshFloor(i: number): void {
    this.dropFloor(i);
    this.show(this.cut, this.detailed, this.withCeilings);
  }

  /**
   * cut hides everything above a storey; detailed lists the storeys drawn in full.
   * Everything else is the light exterior mesh.
   */
  show(cut: number | null, detailed: number[], ceilings: boolean): void {
    this.cut = cut;
    this.detailed = detailed.filter((i) => i >= 0 && i < this.spec.floors.length && (cut === null || i <= cut));
    this.withCeilings = ceilings;
    this.roof.visible = cut === null;
    const g = this.shell.geometry;
    g.clearGroups();
    const last = cut ?? this.spec.floors.length - 1;
    for (let i = 0; i <= last; i++) {
      if (this.detailed.includes(i)) continue;
      const start = i ? this.floorEnd[i - 1] : 0;
      const previous = g.groups[g.groups.length - 1];
      if (previous && previous.start + previous.count === start) previous.count = this.floorEnd[i] - previous.start;
      else g.addGroup(start, this.floorEnd[i] - start, 0);
    }
    // Groups are only honoured with a material array.
    this.shell.material = [this.assets.massing];
    this.shell.visible = g.groups.length > 0;

    for (const [i, f] of this.floors) {
      f.group.visible = this.detailed.includes(i);
      if (!f.group.visible && Math.min(...this.detailed.map((d) => Math.abs(d - i)), 99) > 2) this.dropFloor(i);
    }
    for (const i of this.detailed) {
      const f = this.floors.get(i) ?? this.buildFloor(i);
      if (f.ceiling) f.ceiling.visible = ceilings || i !== cut;
    }
  }

  private buildFloor(i: number): FloorView {
    const derived = this.derived(i);
    const detail = buildFloorDetail(this.spec, i, derived, this.core, this.wall);
    const group = new THREE.Group();
    group.name = `floor-${i}`;
    let ceiling: THREE.Mesh | null = null;
    for (const [key, arrays] of Object.entries(detail.surfaces) as [SurfaceKey, MeshArrays][]) {
      const m = this.mesh(arrays, this.assets.surface(key, this.spec), `${key}`);
      if (key === 'ceiling') ceiling = m;
      group.add(m);
    }
    this.addWindows(group, detail);
    const items = derived && this.profile.furniture ? this.addItems(group, derived) : [];
    if (detail.lights.length) {
      const g = new THREE.BoxGeometry(0.6, 0.6, 0.05);
      const lamps = new THREE.InstancedMesh(g, this.assets.lamp, detail.lights.length);
      const m = new THREE.Matrix4();
      detail.lights.forEach((l, k) => lamps.setMatrixAt(k, m.makeTranslation(l.at[0], l.at[1], l.z - 0.03)));
      lamps.name = 'lamps';
      (ceiling ?? group).add(lamps); // hidden together with the ceiling
    }
    const leaves = detail.doors.map((d) => this.addLeaf(group, d, i));
    const view: FloorView = { group, ceiling, detail, leaves, items };
    this.floors.set(i, view);
    this.group.add(group);
    return view;
  }

  private addWindows(group: THREE.Group, detail: FloorDetail): void {
    const sizes = new Map<string, FloorDetail['windows']>();
    for (const w of detail.windows) {
      const k = `${w.width.toFixed(2)}x${w.height.toFixed(2)}`;
      sizes.set(k, [...(sizes.get(k) ?? []), w]);
    }
    const m = new THREE.Matrix4();
    for (const list of sizes.values()) {
      const { width: w, height: h } = list[0];
      const place = (mesh: THREE.InstancedMesh) => {
        list.forEach((x, k) => mesh.setMatrixAt(k, m.makeRotationZ(x.angle).setPosition(x.at[0], x.at[1], x.z)));
        group.add(mesh);
      };
      const pane = new MeshWriter();
      pane.quad([-w / 2, 0, 0], [w / 2, 0, 0], [w / 2, 0, h], [-w / 2, 0, h], '#ffffff');
      const glass = new THREE.InstancedMesh(toGeometry(pane.toArrays()), this.assets.glass, list.length);
      glass.name = 'glass';
      glass.renderOrder = 2;
      place(glass);
      if (!this.profile.windowFrames) continue;
      const f = new MeshWriter();
      const t = 0.055;
      f.box(0, 0, w, 0.07, 0, t, '#ffffff', 0, true);
      f.box(0, 0, w, 0.07, h - t, h, '#ffffff', 0, true);
      for (const x of w > 1.5 ? [-w / 2 + t / 2, 0, w / 2 - t / 2] : [-w / 2 + t / 2, w / 2 - t / 2]) f.box(x, 0, t, 0.07, t, h - t, '#ffffff');
      const frames = new THREE.InstancedMesh(toGeometry(f.toArrays()), this.assets.frame, list.length);
      frames.name = 'window-frames';
      frames.castShadow = this.profile.shadows;
      place(frames);
    }
  }

  private addItems(group: THREE.Group, derived: DerivedFloor): FloorView['items'] {
    const by = new Map<string, DerivedFloor['items']>();
    for (const it of derived.items) by.set(it.type, [...(by.get(it.type) ?? []), it]);
    const out: FloorView['items'] = [];
    const m = new THREE.Matrix4();
    for (const [type, list] of by) {
      const g = furnitureMesh(type);
      if (!g) continue;
      const mesh = new THREE.InstancedMesh(g, this.assets.furniture, list.length);
      list.forEach((it, k) => mesh.setMatrixAt(k, m.makeRotationZ(it.angle).setPosition(it.u, it.v, derived.elevation + 0.004)));
      mesh.name = CATALOGUE[type as FurnitureId].label;
      mesh.castShadow = mesh.receiveShadow = this.profile.shadows;
      group.add(mesh);
      out.push({ mesh, ids: list.map((i) => i.id) });
    }
    return out;
  }

  private addLeaf(group: THREE.Group, d: DoorLeaf, floor: number): Leaf {
    const pivot = new THREE.Object3D();
    pivot.position.set(d.hinge[0], d.hinge[1], d.z);
    pivot.rotation.z = d.angle;
    const g = new THREE.BoxGeometry(d.width - 0.02, 0.045, d.height - 0.015);
    g.translate(d.width / 2, 0, d.height / 2);
    const leaf = new THREE.Mesh(g, this.assets.leaf(d.kind));
    leaf.castShadow = this.profile.shadows;
    leaf.name = 'door';
    pivot.add(leaf);
    if (d.kind !== 'elevator') {
      const knob = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.13, 0.025), this.assets.leaf('elevator'));
      knob.position.set(d.width - 0.12, 0, 1.02);
      pivot.add(knob);
    }
    const id = d.kind === 'entrance' ? `e/${d.id}` : `${floor}/${d.id}`;
    const open = this.openDoors.has(id) ? 1 : 0;
    const l: Leaf = { data: { ...d, id }, pivot, open, target: open };
    this.pose(l);
    group.add(pivot);
    return l;
  }

  private pose(l: Leaf): void {
    const k = l.open * l.open * (3 - 2 * l.open);
    if (l.data.kind === 'elevator') {
      const slide = k * (l.data.width - 0.05);
      l.pivot.position.set(l.data.hinge[0] - Math.cos(l.data.angle) * slide, l.data.hinge[1] - Math.sin(l.data.angle) * slide, l.data.z);
    } else l.pivot.rotation.z = l.data.angle + k * 1.52;
  }

  /** Leaves of the storeys now shown, in building space. */
  get doorLeaves(): DoorLeaf[] {
    return this.detailed.flatMap((i) => this.floors.get(i)?.leaves.map((l) => l.data) ?? []);
  }

  isOpen(id: string): boolean {
    return this.openDoors.has(id);
  }

  setDoor(id: string, open: boolean): void {
    if (open) this.openDoors.add(id);
    else this.openDoors.delete(id);
    for (const f of this.floors.values()) for (const l of f.leaves) if (l.data.id === id) l.target = open ? 1 : 0;
  }

  /** Advances door swings. Returns true while something still moves. */
  animate(dt: number): boolean {
    let moving = false;
    for (const f of this.floors.values()) {
      for (const l of f.leaves) {
        if (l.open === l.target) continue;
        const d = l.target - l.open;
        l.open = Math.abs(d) < dt * 2.4 ? l.target : l.open + Math.sign(d) * dt * 2.4;
        this.pose(l);
        moving = true;
      }
    }
    return moving;
  }

  /** Ceiling lamps on a storey, in building space. */
  lampsOn(floor: number): { at: Pt; z: number }[] {
    return this.floors.get(floor)?.detail.lights ?? [];
  }

  pickItem(ray: THREE.Raycaster): { floor: number; id: string; label: string; distance: number } | null {
    let best: { floor: number; id: string; label: string; distance: number } | null = null;
    for (const i of this.detailed) {
      for (const it of this.floors.get(i)?.items ?? []) {
        for (const hit of ray.intersectObject(it.mesh, false)) {
          if (hit.instanceId !== undefined && (!best || hit.distance < best.distance)) best = { floor: i, id: it.ids[hit.instanceId], label: it.mesh.name, distance: hit.distance };
        }
      }
    }
    return best;
  }

  /** Nearest hit on walls, floors or the exterior: used to tell whether something is in the way. */
  pickSolid(ray: THREE.Raycaster): number | null {
    const targets: THREE.Object3D[] = [this.shell, this.roof];
    for (const i of this.detailed) this.floors.get(i)?.group.children.forEach((c) => (c as THREE.Mesh).isMesh && c.name !== 'glass' && !(c as THREE.InstancedMesh).isInstancedMesh && targets.push(c));
    const hit = ray.intersectObjects(targets.filter((t) => t.visible), false)[0];
    return hit ? hit.distance : null;
  }

  private dropFloor(i: number): void {
    const f = this.floors.get(i);
    if (!f) return;
    disposeTree(f.group);
    this.floors.delete(i);
  }

  /** Every storey in full, for export. Uploaded models stay out unless asked for. The caller disposes the result. */
  exportGroup(withUploads = false): THREE.Group {
    const copy = new ActiveBuilding(this.spec, this.core, this.derived, this.assets, { ...this.profile, windowFrames: true, furniture: true });
    copy.show(null, this.spec.floors.map((f) => f.index), true);
    const root = new THREE.Group();
    root.name = this.spec.name ?? 'Building';
    root.rotation.x = -Math.PI / 2; // glTF is y-up
    copy.group.position.set(0, 0, 0);
    copy.group.rotation.z = this.spec.frame.angle;
    if (withUploads) for (const a of this.attachments.children) copy.attachments.add(a.clone(true));
    root.add(copy.group);
    root.userData.dispose = () => {
      copy.attachments.clear();
      copy.dispose();
    };
    return root;
  }

  dispose(): void {
    this.attachments.clear();
    disposeTree(this.group);
    this.floors.clear();
  }
}
