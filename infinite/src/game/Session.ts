import * as THREE from 'three';
import type { AudioEngine } from '../audio/audio';
import { damp } from '../core/math';
import { Biome, BIOME_COUNT, BIOME_NAMES, CHUNK, EmitterInfo } from '../core/types';
import type { Scene } from '../director/anomalies';
import { Director, Temper } from '../director/director';
import { emptyState, Memory, PlaceMemory, WorldState } from '../director/memory';
import { biomeOf } from '../engine/environment';
import type { Renderer, View } from '../engine/Renderer';
import { read, Reading } from '../interact/stories';
import type { ColliderSet } from '../player/collision';
import { gather } from '../player/collision';
import { PlayerController } from '../player/controller';
import type { Input } from '../player/input';
import type { SaveData } from '../save/saves';
import { SAVE_VERSION } from '../save/saves';
import { ChunkManager } from '../world/chunkManager';
import { InteriorManager } from '../world/interiors';
import type { WorkerPool } from '../world/workerPool';
import { Doors } from './doors';
import { findTarget, perceive, placeAt, Target } from './senses';
import { Travel } from './travel';

export interface SessionOptions { id: string; seed: number; seedText: string; temper: Temper; timeFlows: boolean; save?: SaveData | null }
export interface SessionEvents {
  notice(label: string, text: string): void;
  region(name: string): void;
  reading(r: Reading | null): void;
  seated(s: boolean): void;
  dirty(): void;
}

const SPAWN = { x: 32, z: 56.5, yaw: Math.PI };
/** Real seconds per hour of world time. A whole day takes a little over an hour. */
const HOUR = 170;

/** One world, being lived in. */
export class Session {
  readonly state: WorldState;
  readonly memory: Memory;
  readonly director: Director;
  readonly chunks: ChunkManager;
  readonly interiors: InteriorManager;
  readonly travel: Travel;
  readonly doors: Doors;
  readonly player = new PlayerController();
  readonly created: number;
  target: Target | null = null;
  region = '';
  place = '';
  headFov = 0;
  private weights = new Float32Array(BIOME_COUNT);
  private near: number[] = [];
  private sets: ColliderSet[] = [];
  private seat: { x: number; y: number; z: number; t: number } | null = null;
  private seatK = 0;
  private senseT = 0;
  private wantThumb: PlaceMemory[] = [];
  private regionT = 0;
  private placeSeen = new Map<string, number>();
  private frustum = new THREE.Frustum();
  private fwd = { x: 0, z: 1 };
  private spawned = false;
  private lastRead: string | null = null;

  constructor(readonly o: SessionOptions, private r: Renderer, pool: WorkerPool, private audio: AudioEngine, private ev: SessionEvents) {
    const s = o.save;
    this.created = s?.created ?? Date.now();
    this.state = s ? { ...emptyState(), ...s.state } : emptyState();
    this.state.stats.sessions++;
    this.memory = new Memory(this.state);
    this.director = new Director(this.memory, o.seed, o.temper);
    this.chunks = new ChunkManager(o.seed, pool, r.mats, r.preset, (x, z) => this.state.mods[x + ',' + z] ?? [], (id) => ({ ...(this.state.megaShift[id] ?? { x: 0, z: 0 }) }));
    this.interiors = new InteriorManager(o.seed, pool, r.mats, (id) => this.memory.interiorMods(id), (id) => this.interiorInfo(id));
    this.travel = new Travel(this.memory, this.chunks, this.interiors);
    this.doors = new Doors(r.dynamic, r.mats);
    this.doors.onMove = (d, open) => this.audio.door(d.p.x, d.p.y, d.p.z, open);
    this.travel.onCross = (to) => {
      if (to[0] === 'b') this.doors.open(to, true);
      this.applySpace();
    };
    this.player.onStep = (surface, sprint) => this.audio.step(surface, sprint);
    this.player.onLand = (v) => this.audio.land(v);
    r.env.time = s?.time ?? 16.6;
    if (s) {
      this.player.teleport(s.player.x, s.player.y, s.player.z, s.player.yaw, s.player.pitch);
      this.travel.interior = s.interior;
      for (const p of this.state.places) this.placeSeen.set(p.id, this.memory.now);
      this.spawned = true;
    } else this.player.teleport(SPAWN.x, 2, SPAWN.z, SPAWN.yaw, 0.02);
    r.attach(this.chunks, this.interiors.group);
    this.rebase(true);
    this.applySpace();
  }

  private interiorInfo(id: string) {
    const known = this.state.interiors[id];
    if (known) return { theme: known.theme, name: known.name };
    const [cx, cz] = id.slice(2).split(',').map(Number);
    const c = this.chunks.get(cx, cz)?.data;
    const p = c?.passages.find((q) => q.theme);
    if (!c || !p?.theme) return null;
    return { theme: p.theme, name: c.structures.find((s) => s.enterable)?.name ?? '' };
  }

  // --- loading -----------------------------------------------------------------------------------------

  /** 0..1 until the immediate surroundings exist. */
  progress(): number {
    if (this.travel.interior) return this.interiors.prepare(this.travel.interior) ? 1 : 0.3;
    return this.chunks.progress(this.player.body.x, this.player.body.z) * (this.chunks.farReady ? 1 : 0.95);
  }

  /** Keep the world streaming without anyone in it. */
  stream(dt: number) {
    const b = this.player.body;
    this.chunks.update(dt, this.foci(), this.fwd, () => true, 6);
    this.chunks.updateMegas(b.x, b.z);
    this.chunks.updateFar(b.x, b.z);
  }

  private settle() {
    if (this.spawned) return;
    const b = this.player.body;
    const c = this.chunks.at(b.x, b.z);
    if (!c) return;
    this.spawned = true;
    this.player.teleport(b.x, Math.max(0, this.chunks.ground(b.x, b.z) ?? 0) + 0.6, b.z);
  }

  /** Fly the camera slowly along the pool. Used behind the menu. */
  cinematic(dt: number, t: number) {
    this.settle();
    this.stream(dt);
    const cam = this.r.camera, a = t * 0.035;
    const g = this.chunks.ground(32, 58) ?? 1;
    cam.position.set(32 + Math.sin(a) * 4.2 - this.r.ox, g + 1.75 + Math.sin(a * 0.7) * 0.25, 59.5 + Math.cos(a * 0.8) * 3 - this.r.oz);
    cam.rotation.set(0.045 + Math.sin(a * 0.9) * 0.012, Math.PI + SPAWN.yaw + Math.sin(a * 1.1 + 1) * 0.09, 0);
    this.chunks.gen.terrain.biomes.weights(32, 32, this.weights);
    this.ears(false);
    this.audio.update(dt, this.earsNow!);
  }

  // --- the frame ----------------------------------------------------------------------------------------

  private foci() {
    const b = this.player.body;
    if (this.travel.interior) return this.travel.exits();
    return [{ x: b.x, z: b.z, r: this.r.preset.chunkRadius }];
  }

  private collect(): ColliderSet[] {
    const s = this.sets, b = this.player.body;
    s.length = 0;
    const cur = this.travel.current();
    if (cur) { s.push({ data: cur.data.colliders, ox: 0, oy: 0, oz: 0 }); return s; }
    const cx = Math.floor(b.x / CHUNK), cz = Math.floor(b.z / CHUNK);
    for (let j = -1; j <= 1; j++)
      for (let i = -1; i <= 1; i++) {
        const c = this.chunks.get(cx + i, cz + j);
        if (c && Math.abs(c.cx - b.x) < CHUNK / 2 + 14 && Math.abs(c.cz - b.z) < CHUNK / 2 + 14) s.push({ data: c.data.colliders, ox: 0, oy: 0, oz: 0 });
      }
    for (const m of this.chunks.megas.values()) {
      const p = this.chunks.megaPos(m);
      if (Math.hypot(p.x - b.x, p.z - b.z) < m.info.r + 60) s.push({ data: m.data.colliders, ox: p.x, oy: m.mesh.matrixWorld.elements[13], oz: p.z });
    }
    for (const d of this.doors.all()) if (d.open < 0.55) s.push({ data: d.collider, ox: 0, oy: 0, oz: 0 });
    return s;
  }

  private rebase(force = false) {
    if (this.travel.interior && !force) return;
    const b = this.player.body;
    if (!force && Math.abs(b.x - this.r.ox) < 1024 && Math.abs(b.z - this.r.oz) < 1024) return;
    this.r.setOrigin(Math.round(b.x / 512) * 512, Math.round(b.z / 512) * 512);
  }

  /** Point the renderer at whichever space the player is in. */
  private applySpace() {
    const cur = this.travel.interior ? this.interiors.key(this.travel.interior) : null;
    this.interiors.show(cur);
    this.r.spaceChanged();
    this.rebase();
  }

  step(dt: number, input: Input) {
    this.settle();
    const { player, travel, memory, r } = this;
    const b = player.body;
    if (this.seat) {
      this.seat.t += dt;
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space'].some((k) => input.held(k)) && this.seat.t > 0.4) this.stand();
    }
    const outdoors = !travel.interior;
    if (this.seat) {
      // Only look around.
      const keep = input.keys.size ? new Set(input.keys) : null;
      input.keys.clear();
      player.update(dt, input, { sets: this.collect(), ground: (x, z) => (outdoors ? this.chunks.ground(x, z) : null), outdoors });
      keep?.forEach((k) => input.keys.add(k));
    } else player.update(dt, input, { sets: this.collect(), ground: (x, z) => (outdoors ? this.chunks.ground(x, z) : null), outdoors });
    const wasIn = travel.inside, wasSpace = travel.interior;
    travel.update(player);
    // Leaving the passage counts as arriving.
    if (wasIn && !travel.inside && travel.interior && travel.interior === wasSpace) this.arrive(travel.interior);
    this.rebase();
    const cur = travel.current();
    if (travel.interior && !cur) this.interiors.prepare(travel.interior);
    if (cur && !cur.group.visible) this.applySpace();

    if (!travel.interior) this.chunks.gen.terrain.biomes.weights(b.x, b.z, this.weights);
    const biome = biomeOf(this.weights);
    this.fwd = { x: Math.sin(player.yaw), z: Math.cos(player.yaw) };

    // Camera.
    this.seatK += ((this.seat ? 1 : 0) - this.seatK) * damp(3, dt);
    const k = this.seatK, s = this.seat ?? this.lastSeat;
    const cam = r.camera, ox = travel.interior ? 0 : r.ox, oz = travel.interior ? 0 : r.oz;
    const ex = s ? b.x + (s.x - b.x) * k : b.x, ey = s ? player.eye + (s.y - player.eye) * k : player.eye, ez = s ? b.z + (s.z - b.z) * k : b.z;
    cam.position.set(ex - ox, ey, ez - oz);
    cam.rotation.set(player.pitch, player.yaw + Math.PI, player.sway);
    this.headFov += ((player.sprinting && player.speed > 4 ? 4 : 0) - this.headFov) * damp(3, dt);

    // World.
    const hidden = (cx: number, cz: number) => this.hidden(cx, cz);
    this.chunks.update(dt, this.foci(), this.fwd, hidden, r.preset.chunkRadius > 6 ? 2 : 1);
    if (!travel.interior) { this.chunks.updateMegas(b.x, b.z); this.chunks.updateFar(b.x, b.z); }
    travel.prepare(b.x, b.z);
    this.doors.update(dt, travel.interior ? 1e9 : b.x, travel.interior ? 1e9 : b.z, this.chunks, r.ox, r.oz, travel.interior ? null : travel.inside);

    // Time runs faster for people who sit still long enough.
    if (this.o.timeFlows) r.env.time = (r.env.time + (dt / HOUR) * (this.seat && this.seat.t > 6 ? 16 : 1)) % 24;
    r.env.strain = this.director.strain;

    const cx = Math.floor(b.x / CHUNK), cz = Math.floor(b.z / CHUNK);
    memory.tick(dt, cx, cz, travel.interior ? null : this.weights, player.yaw, player.speed, player.sprinting);
    if (travel.interior && this.state.interiors[travel.interior] && !travel.inside) { const i = this.state.interiors[travel.interior]; i.t += dt; i.last = memory.now; }

    this.senseT -= dt;
    if (this.senseT <= 0) {
      this.senseT = 0.4;
      gather(this.sets, b.x, b.z, 4, this.near);
      if (!travel.inside) perceive(memory, this.chunks, cur, b.x, b.y, b.z, this.fwd.x, this.fwd.z, 0.4);
      this.discover(biome);
      this.interiors.trim(this.keep());
    }
    const cp = Math.cos(player.pitch);
    this.target = this.seat || travel.inside && !this.doorsAhead() ? null
      : findTarget(this.chunks, cur, this.doors.all(), [ex, ey, ez], [this.fwd.x * cp, Math.sin(player.pitch), this.fwd.z * cp], this.near);

    this.director.tick(dt, this.scene(biome));
    this.ears(true);
    this.audio.update(dt, this.earsNow!);
  }

  private doorsAhead() { const d = this.travel.inside ? this.doors.get(this.travel.inside) : null; return !!d && d.target === 0; }
  private keep() {
    const k = new Set<string>();
    if (this.travel.interior) k.add(this.interiors.key(this.travel.interior));
    for (const p of this.travel.nearby(this.player.body.x, this.player.body.z)) {
      const d = this.travel.leadsTo(p.id);
      if (d.to[0] === 'i') k.add(this.interiors.key(d.to.split('#')[0], d.bump ? 1 : 0));
    }
    return k;
  }

  private hidden(cx: number, cz: number): boolean {
    if (this.travel.interior) return true;
    const b = this.player.body, x = (cx + 0.5) * CHUNK, z = (cz + 0.5) * CHUNK;
    if (Math.hypot(x - b.x, z - b.z) < CHUNK * 1.05) return false;
    return this.outOfView(x, z, 50) || Math.hypot(x - b.x, z - b.z) > 430;
  }
  private outOfView(x: number, z: number, r: number) {
    const cam = this.r.camera;
    this.frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    // Slightly wider than the screen, tall enough for anything that stands there.
    for (let y = 0; y <= 120; y += 40) if (this.frustum.intersectsSphere(new THREE.Sphere(new THREE.Vector3(x - this.r.ox, y, z - this.r.oz), r + 14))) return false;
    return true;
  }

  private scene(biome: Biome): Scene {
    const b = this.player.body;
    // From indoors, distances are measured from the building the player is in.
    let x = b.x, z = b.z;
    if (this.travel.interior) { const [cx, cz] = this.travel.interior.slice(2).split(',').map(Number); x = (cx + 0.5) * CHUNK; z = (cz + 0.5) * CHUNK; }
    return {
      x, z, fx: this.fwd.x, fz: this.fwd.z, biome, interior: this.travel.interior, chunks: this.chunks,
      hidden: (cx, cz) => this.hidden(cx, cz),
      unseen: (px, pz) => this.travel.interior !== null || this.outOfView(px, pz, 90),
      echo: (q) => this.audio.echo(q),
      shiftTime: (h) => { this.r.env.time = (this.r.env.time + h + 24) % 24; },
    };
  }
  /** Force one kind of anomaly now. Used by the tests and the debug console. */
  provoke(type: Parameters<Director['attempt']>[1]) { return this.director.attempt(this.scene(biomeOf(this.weights)), type); }

  // --- discovery -------------------------------------------------------------------------------------------

  private discover(biome: Biome) {
    const b = this.player.body, m = this.memory;
    if (this.travel.interior) return;
    this.regionT += 0.4;
    const name = BIOME_NAMES[biome];
    if (name !== this.region && (this.weights[biome] > 0.62 || !this.region)) {
      this.region = name;
      this.regionT = 0;
      this.ev.region(name);
      if (!this.state.regions.includes(name)) { this.state.regions.push(name); if (this.state.regions.length > 1) this.audio.pad(biome); }
    }
    const at = placeAt(this.chunks, b.x, b.z);
    this.place = at?.p.name ?? name;
    if (!at) return;
    this.note(at.p.id, at.p.name, at.p.kind, at.biome, b.x, b.z, false);
    this.placeSeen.set(at.p.id, m.now);
  }

  private note(id: string, name: string, kind: string, biome: number, x: number, z: number, interior: boolean) {
    const m = this.memory, known = this.state.places.find((p) => p.id === id);
    if (known) { if (m.now - (this.placeSeen.get(id) ?? -1e9) > 90) known.visits++; return; }
    const p: PlaceMemory = { id, name, kind, biome, at: m.now, x: Math.round(x), z: Math.round(z), visits: 1, ...(interior ? { interior: true } : {}) };
    this.state.places.push(p);
    this.wantThumb.push(p);
    this.ev.notice('Found', name);
    if (kind === 'mega' || interior) this.audio.pad(biome);
    this.ev.dirty();
  }

  private arrive(id: string) {
    const i = this.travel.current();
    if (!i) return;
    const first = !this.state.interiors[id];
    this.memory.enter(id, i.data.theme, i.data.name);
    this.place = i.data.name;
    if (first) this.ev.region(i.data.name);
    this.note(id, i.data.name, i.data.theme, biomeOf(this.weights), 0, 0, true);
    this.placeSeen.set(id, this.memory.now);
  }

  /** Called straight after a frame has been drawn, while the picture is still there. */
  afterRender() {
    if (!this.wantThumb.length || this.travel.inside) return;
    const p = this.wantThumb.shift()!;
    p.thumb = this.r.snapshot();
    // Pictures are what makes a save large. Only the most recent ones stay.
    const with_ = this.state.places.filter((q) => q.thumb);
    if (with_.length > 60) delete with_[0].thumb;
  }

  // --- interaction --------------------------------------------------------------------------------------------

  private lastSeat: { x: number; y: number; z: number } | null = null;
  private stand() { this.lastSeat = this.seat; this.seat = null; this.ev.seated(false); }

  interact() {
    if (this.seat) { this.stand(); return; }
    const t = this.target;
    if (!t) return;
    this.state.stats.interactions++;
    if (t.t === 'door') { this.doors.open(t.d.p.id); return; }
    const o = t.o, m = this.memory;
    if (!this.state.objects[o.id]) m.sawObject(o.id, { kind: o.kind, seed: o.seed, cx: Math.floor(o.x / CHUNK), cz: Math.floor(o.z / CHUNK), ...(this.travel.interior ? { interior: this.travel.interior } : {}) });
    const mem = this.state.objects[o.id];
    const reading = read(o, m, mem.touched);
    mem.touched++;
    this.audio.interact(o.kind, o.x, o.y + 0.6, o.z);
    if (o.kind === 'bench') {
      this.seat = { x: o.x + Math.sin(o.yaw) * 0.05, y: o.y + 1.24, z: o.z + Math.cos(o.yaw) * 0.05, t: 0 };
      this.lastSeat = null;
      this.ev.seated(true);
    }
    this.lastRead = o.id;
    if (!this.state.found.some((f) => f.id === o.id)) {
      this.state.found.push({ id: o.id, kind: o.kind, title: reading.title, text: reading.text, at: m.now, place: this.place });
      if (this.state.found.length > 300) this.state.found.shift();
      this.ev.dirty();
    }
    this.ev.reading(reading);
  }
  get reading() { return this.lastRead; }
  get isSeated() { return !!this.seat; }

  // --- output --------------------------------------------------------------------------------------------------

  private earsNow: Parameters<AudioEngine['update']>[1] | null = null;
  private ears(live: boolean) {
    const cam = this.r.camera, inside = this.travel.interior, cur = this.travel.current();
    const d = cam.getWorldDirection(new THREE.Vector3());
    const chunks = this.chunks;
    const x = cam.position.x + (inside ? 0 : this.r.ox), z = cam.position.z + (inside ? 0 : this.r.oz);
    const emitters = function* (): Iterable<EmitterInfo> {
      if (cur) { yield* cur.data.emitters; return; }
      const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
      for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) { const c = chunks.get(cx + i, cz + j); if (c) yield* c.data.emitters; }
    };
    this.earsNow = { x, y: cam.position.y, z, fx: d.x, fz: d.z, weights: this.weights, theme: inside && !this.travel.inside ? cur?.data.theme ?? null : null, night: this.r.env.night, strain: this.director.strain, emitters: emitters(), inPassage: live && !!this.travel.inside };
  }

  view(): View {
    const cur = this.travel.current();
    const c = this.r.camera.position, inside = !!cur;
    return { chunks: this.chunks, interior: cur, x: c.x + (inside ? 0 : this.r.ox), y: c.y, z: c.z + (inside ? 0 : this.r.oz), weights: this.weights, swell: 1 };
  }

  serialize(thumb?: string): SaveData {
    this.memory.prune();
    const b = this.player.body;
    return {
      version: SAVE_VERSION, id: this.o.id, seed: this.o.seed, seedText: this.o.seedText, created: this.created, updated: Date.now(), play: this.state.stats.play,
      place: this.place || this.region || BIOME_NAMES[0], found: this.state.found.length, places: this.state.places.length, thumb,
      temper: this.o.temper, timeFlows: this.o.timeFlows, time: this.r.env.time,
      player: { x: b.x, y: b.y, z: b.z, yaw: this.player.yaw, pitch: this.player.pitch }, interior: this.travel.interior,
      state: structuredClone(this.state),
    };
  }

  setPreset() { this.interiors.setMaterials(); }

  dispose() {
    this.audio.silence();
    this.doors.dispose();
    this.r.detach();
    this.chunks.dispose();
    this.interiors.dispose();
  }
}
