import { AudioEngine } from '../audio/audio';
import { hashString } from '../core/rng';
import type { Temper } from '../director/director';
import { LEVEL_NAMES } from '../director/director';
import { Renderer } from '../engine/Renderer';
import { AdaptiveQuality } from '../graphics/adaptive';
import { Capabilities, detectCapabilities } from '../graphics/capabilities';
import type { PresetName } from '../graphics/presets';
import { Input } from '../player/input';
import { newId, parseSeed, randomSeedText, SaveData, SaveStore } from '../save/saves';
import { Settings, storeSettings } from '../state/settings';
import { get, set } from '../state/store';
import { WorkerPool } from '../world/workerPool';
import { Session, SessionOptions } from './Session';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const AUTOSAVE = 30;

/** Ties the engine, the world and the interface together, and runs the clock. */
export class Game {
  readonly caps: Capabilities;
  readonly audio = new AudioEngine();
  readonly saves = new SaveStore();
  readonly quality = new AdaptiveQuality();
  renderer!: Renderer;
  input!: Input;
  pool!: WorkerPool;
  session: Session | null = null;
  private raf = 0;
  private last = 0;
  private t = 0;
  private fadeTarget = 0;
  private fade = 0;
  private busy = false;
  private saveT = 0;
  private dirtyT = -1;
  private saving: Promise<void> = Promise.resolve();
  private hudT = 0;
  private perfT = 0;
  private frames: number[] = [];
  private noticeId = 0;
  private noticeT = 0;
  private pausedAt = 0;
  /** Simulate without drawing. For automated tests on machines without a GPU. */
  hold = false;
  private readingT = 0;
  private disposed = false;
  private observer: ResizeObserver | null = null;
  /** Session that belongs to a save, as opposed to the one idling behind the menu. */
  private live = false;

  constructor(private canvas: HTMLCanvasElement) {
    this.caps = detectCapabilities();
  }

  async boot() {
    set({ caps: this.caps });
    if (!this.caps.webgl2) { set({ screen: 'unsupported', error: this.caps.reason ?? '' }); return; }
    const s = get().settings;
    const workers = Math.max(1, Math.min(4, this.caps.cores - 1));
    this.pool = new WorkerPool(workers);
    try {
      this.renderer = new Renderer(this.canvas, this.pool, this.caps);
    } catch (e) {
      set({ screen: 'unsupported', error: String((e as Error).message ?? e) });
      return;
    }
    this.renderer.onContext = (lost) => { set({ contextLost: lost }); if (lost && get().screen === 'playing') this.pause(); };
    this.input = new Input(this.canvas);
    this.wire();
    const preset = s.graphics === 'auto' ? this.caps.suggested : s.graphics;
    this.renderer.setPreset(preset, true);
    set({ preset });
    this.apply(s);
    this.resize();
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(this.canvas.parentElement ?? this.canvas);
    window.addEventListener('resize', this.resize);
    document.addEventListener('visibilitychange', this.onHide);
    window.addEventListener('pagehide', this.onHide);

    const persistent = await this.saves.open();
    set({ persistent, saves: await this.saves.list().catch(() => []) });
    set((q) => ({ next: { ...q.next, seedText: randomSeedText() } }));
    this.openWorld(this.nextOptions(), false);
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
    await this.renderer.load((f) => set({ progress: f * 0.6 }));
    while (!this.disposed && this.session!.progress() < 1) { set({ progress: 0.6 + this.session!.progress() * 0.4 }); await sleep(60); }
    if (this.disposed) return;
    set({ screen: 'menu', progress: 1, fade: false });
    this.fadeTarget = 1;
  }

  private nextOptions(): SessionOptions {
    const n = get().next;
    return { id: newId(), seed: parseSeed(n.seedText, hashString), seedText: n.seedText.trim(), temper: n.temper, timeFlows: n.timeFlows };
  }

  private openWorld(o: SessionOptions, live: boolean) {
    this.session?.dispose();
    this.live = live;
    this.session = new Session(o, this.renderer, this.pool, this.audio, {
      notice: (label, text) => { if (get().settings.notifications) { set({ notice: { id: ++this.noticeId, label, text } }); this.noticeT = 5.5; } },
      region: (region) => { if (this.live) set({ region, regionAt: ++this.noticeId }); },
      reading: (reading) => { set({ reading }); this.readingT = 0; },
      seated: (seated) => set({ seated }),
      dirty: () => { if (this.dirtyT < 0) this.dirtyT = 2.5; },
    });
    this.applySession(get().settings);
  }

  private wire() {
    const i = this.input;
    i.onLockLost = () => this.pause();
    i.onPause = () => {
      const s = get();
      if (s.screen === 'playing') this.pause();
      else if (s.screen === 'paused') { if (s.panel !== 'none') set({ panel: 'none' }); else this.resume(); }
      else if (s.screen === 'menu') set({ panel: 'none' });
    };
    i.onInteract = () => {
      if (get().screen !== 'playing') return;
      if (get().journal) { set({ journal: null }); return; }
      if (get().reading && this.readingT > 0.25) { set({ reading: null }); if (!this.session?.isSeated) return; }
      this.session?.interact();
    };
    i.onJournal = () => { if (get().screen === 'playing') this.toggleJournal(); };
    i.onStats = () => this.update({ monitor: !get().settings.monitor });
  }

  // --- commands from the interface ----------------------------------------------------------------------------

  private async transition(work: () => void | Promise<void>) {
    this.fadeTarget = 0;
    set({ fade: true });
    for (let n = 0; n < 80 && this.fade > 0.02; n++) await sleep(25);
    await work();
    const from = performance.now();
    while (!this.disposed && (this.session!.progress() < 1 || !this.renderer.texturesReady) && performance.now() - from < 60000) { set({ progress: this.session!.progress() }); await sleep(50); }
    // Let shaders and the horizon settle behind the black.
    await sleep(250);
    this.fadeTarget = 1;
    set({ fade: false });
  }

  /** Step into the world that has been waiting behind the menu. */
  async enterWorld() {
    if (this.busy) return;
    this.busy = true;
    this.begin();
    const o = this.nextOptions(), cur = this.session!.o;
    set({ screen: 'loading', panel: 'none', progress: 0 });
    await this.transition(() => { if (o.seed !== cur.seed || o.temper !== cur.temper || o.timeFlows !== cur.timeFlows || o.seedText !== cur.seedText || this.live) this.openWorld(o, true); else this.live = true; });
    this.play();
    set({ hint: 'move' });
    void this.save();
  }

  async continueWorld(id?: string) {
    if (this.busy) return;
    const pick = id ?? get().saves[0]?.id;
    const data = pick ? await this.saves.get(pick).catch(() => null) : null;
    if (!data) { set({ error: 'That world could not be read.' }); return; }
    this.busy = true;
    this.begin();
    set({ screen: 'loading', panel: 'none', progress: 0 });
    await this.transition(() => this.openWorld(this.optionsOf(data), true));
    this.play();
  }
  private optionsOf(d: SaveData): SessionOptions { return { id: d.id, seed: d.seed, seedText: d.seedText, temper: d.temper, timeFlows: d.timeFlows, save: d }; }

  /** The click that starts a world also unlocks audio and the pointer. */
  private begin() { this.audio.start(); this.audio.setPaused(false); this.input.lock(); }
  private play() {
    this.busy = false;
    this.input.enabled = true;
    this.input.take();
    this.saveT = 0;
    this.quality.reset();
    set({ screen: 'playing', reading: null, journal: null, notice: null, fallback: this.input.fallback });
  }

  pause() {
    if (get().screen !== 'playing') return;
    this.input.enabled = false;
    this.input.unlock();
    this.audio.setPaused(true);
    set({ screen: 'paused', panel: 'none', reading: null, journal: null, prompt: null });
    void this.save();
  }
  resume() {
    if (get().screen !== 'paused') return;
    this.input.enabled = true;
    this.input.lock();
    this.audio.setPaused(false);
    this.last = performance.now();
    set({ screen: 'playing', panel: 'none' });
  }

  /** Back to the menu. The world is saved first, always. */
  async exit(toMenu = true) {
    if (this.busy || !this.live) return;
    this.busy = true;
    await this.save();
    const failed = get().error;
    set({ screen: 'loading', panel: 'none', reading: null, journal: null, notice: null, prompt: null });
    await this.transition(() => {
      set((q) => ({ next: { ...q.next, seedText: randomSeedText() } }));
      this.openWorld(this.nextOptions(), false);
    });
    this.audio.setPaused(false);
    this.busy = false;
    set({ screen: toMenu ? 'menu' : 'ended', region: '', clock: '', error: failed, saves: await this.saves.list().catch(() => []) });
    if (toMenu) return;
    // Leave the browser as we found it. Tabs opened by hand cannot be closed by a page, so say goodbye on screen too.
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
    if (window.opener) window.close();
  }

  /** Show the chosen seed behind the menu. */
  async previewNext(next: { seedText: string; temper: Temper; timeFlows: boolean }) {
    set({ next });
    if (this.busy || get().screen !== 'menu' || !next.seedText.trim()) return;
    if (parseSeed(next.seedText, hashString) === this.session!.o.seed) return;
    this.busy = true;
    await this.transition(() => this.openWorld(this.nextOptions(), false));
    this.busy = false;
  }

  async removeSave(id: string) { await this.saves.remove(id); set({ saves: await this.saves.list() }); }

  toggleJournal() {
    if (get().journal) { set({ journal: null }); return; }
    const s = this.session!.state;
    set({ reading: null, journal: { places: [...s.places].reverse(), found: [...s.found].reverse(), play: s.stats.play, distance: s.stats.distance, region: this.session!.region } });
  }

  // --- settings --------------------------------------------------------------------------------------------------

  update(p: Partial<Settings>) {
    const before = get().settings, s = { ...before, ...p };
    set({ settings: s });
    storeSettings(s);
    if (p.graphics !== undefined && p.graphics !== before.graphics) {
      this.quality.reset();
      this.renderer.adaptive = 1;
      this.usePreset(s.graphics === 'auto' ? this.caps.suggested : s.graphics);
    }
    if (p.adaptive === false) { this.quality.reset(); this.renderer.setAdaptive(1); }
    this.apply(s);
  }
  private usePreset(p: PresetName) {
    this.renderer.setPreset(p);
    this.session?.setPreset();
    this.audio.hrtf = p === 'high' || p === 'ultra';
    set({ preset: p });
  }
  private apply(s: Settings) {
    this.audio.setVolumes(s.master, s.ambient);
    this.audio.hrtf = this.renderer.presetName === 'high' || this.renderer.presetName === 'ultra';
    if (this.renderer.userScale !== s.resolution) { this.renderer.userScale = s.resolution; this.renderer.setAdaptive(this.renderer.adaptive); }
    this.applySession(s);
  }
  private applySession(s: Settings) {
    const p = this.session?.player;
    if (!p) return;
    p.sensitivity = s.sensitivity;
    p.speedScale = s.speed;
    p.headBob = s.headBob;
  }
  resize = () => {
    const el = this.canvas.parentElement ?? this.canvas;
    const w = el.clientWidth, h = el.clientHeight;
    if (w > 0 && h > 0) this.renderer?.resize(w, h);
  };

  // --- saving ------------------------------------------------------------------------------------------------------

  save(): Promise<void> {
    if (!this.live || !this.session) return this.saving;
    this.saveT = 0;
    this.dirtyT = -1;
    const thumb = this.lastShot;
    const data = this.session.serialize(thumb);
    this.saving = this.saving.catch(() => {}).then(() => this.saves.put(data)).then(
      () => set({ saved: Date.now(), error: '' }),
      () => set({ error: 'This world could not be saved to disk. It will last until the tab is closed.' }),
    );
    return this.saving;
  }
  private lastShot: string | undefined;
  private onHide = () => {
    if (document.visibilityState === 'hidden' || !document.hasFocus()) {
      if (get().screen === 'playing' && document.visibilityState === 'hidden') this.pause();
      else if (this.live) void this.save();
    }
  };

  // --- the loop ------------------------------------------------------------------------------------------------------

  private frame = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    const ms = now - this.last;
    this.last = now;
    if (ms <= 0) return;
    const dt = Math.min(ms / 1000, 0.1);
    this.t += dt;
    const s = get(), ses = this.session;
    if (!ses || !this.renderer.texturesReady && s.screen === 'boot') { ses?.stream(dt); return; }
    this.fade += Math.sign(this.fadeTarget - this.fade) * Math.min(Math.abs(this.fadeTarget - this.fade), dt * (s.screen === 'boot' ? 0.5 : 1.3));

    const r = this.renderer;
    if (s.screen === 'playing') ses.step(dt, this.input);
    else if (!this.live || s.screen === 'menu' || s.screen === 'ended' || s.screen === 'boot') ses.cinematic(dt, this.t);
    else if (s.screen === 'loading') { ses.stream(dt); if (ses.progress() >= 1) ses.step(1 / 120, this.input); }
    else if (s.screen === 'paused') {
      // Nothing moves. Redraw now and then so that changed settings can be seen.
      if (now - this.pausedAt < 120) return;
      this.pausedAt = now;
    }
    const fov = s.settings.fov + (s.screen === 'playing' ? ses.headFov : 0);
    if (Math.abs(r.camera.fov - fov) > 0.01) r.camera.fov = fov;
    r.pipeline.fade = this.fade * this.fade * (3 - 2 * this.fade);
    if (!this.hold) r.render(s.screen === 'paused' ? 0 : dt, ses.view());
    if (s.screen === 'playing') {
      if (this.fade > 0.98) ses.afterRender();
      this.hud(dt, ses);
      this.saveT += dt;
      if (this.dirtyT > 0) this.dirtyT -= dt;
      if (this.saveT > AUTOSAVE || (this.dirtyT <= 0 && this.dirtyT > -1)) { if (this.fade > 0.98 && !ses.travel.inside) this.lastShot = r.snapshot(320, 180); void this.save(); }
    }
    this.measure(ms, dt);
  };

  private hud(dt: number, ses: Session) {
    this.noticeT -= dt;
    this.readingT += dt;
    if (this.noticeT < 0 && get().notice) set({ notice: null });
    const t = ses.target, p = get().prompt;
    if ((t?.title ?? '') !== (p?.title ?? '') || (t?.verb ?? '') !== (p?.verb ?? '')) set({ prompt: t ? { verb: t.verb, title: t.title } : null });
    if (get().reading && this.readingT > 1.2 && ses.player.speed > 1.5) set({ reading: null });
    if (this.input.fallback !== get().fallback || this.input.locked !== get().locked) set({ fallback: this.input.fallback, locked: this.input.locked });
    if (get().hint && ses.state.stats.distance > 14) set({ hint: '' });
    this.hudT -= dt;
    if (this.hudT > 0) return;
    this.hudT = 0.5;
    const h = this.renderer.env.time;
    const clock = `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`;
    if (clock !== get().clock) set({ clock });
  }

  private measure(ms: number, dt: number) {
    this.frames.push(ms);
    if (this.frames.length > 120) this.frames.shift();
    const s = get();
    if (document.visibilityState === 'visible' && (s.screen === 'playing' || s.screen === 'menu') && this.fade > 0.9) {
      const o = this.quality.frame(ms, this.renderer.presetName, s.settings.graphics === 'auto', s.settings.adaptive);
      if (o) { this.renderer.setAdaptive(o.scale); if (o.preset) this.usePreset(o.preset); }
    }
    this.perfT -= dt;
    if (this.perfT > 0) return;
    this.perfT = 0.5;
    if (!s.settings.monitor) { if (s.perf) set({ perf: null }); return; }
    set({ perf: this.perf() });
  }
  perf() {
    const f = this.frames, avg = f.reduce((a, b) => a + b, 0) / Math.max(1, f.length), st = this.renderer.stats;
    const heap = (performance as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0;
    return {
      fps: 1000 / avg, ms: avg, worst: Math.max(...f), preset: this.renderer.presetName, width: st.width, height: st.height, scale: st.scale, calls: st.calls, triangles: st.triangles, geometries: st.geometries,
      textures: st.textures, chunks: this.session?.chunks.count ?? 0, pending: this.pool.pending, heap: heap / 1048576, workers: this.pool.usingWorkers,
      level: this.session ? `${LEVEL_NAMES[this.session.director.level]} / ${this.session.director.session}` : '',
    };
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.observer?.disconnect();
    window.removeEventListener('resize', this.resize);
    document.removeEventListener('visibilitychange', this.onHide);
    window.removeEventListener('pagehide', this.onHide);
    this.input?.dispose();
    this.session?.dispose();
    this.renderer?.dispose();
    this.pool?.dispose();
    this.audio.dispose();
  }
}
