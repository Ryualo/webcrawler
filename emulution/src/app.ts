// Wires the simulation, the stage, storage and the interface together.
import "./ui/style.css";
import { decodeGene, decodeWorld, importLegacyVault, unpack, worldInfo, encodeGene, type HistoryPoint, type SimConfig, type SimEvent, type WorldInfo, type WorldSpec } from "./engine/index.ts";
import { Client } from "./host/client.ts";
import type { Command, Founders, Reply, Stats } from "./host/protocol.ts";
import { Stage, type Layer } from "./render/stage.ts";
import { ROW, R } from "./render/view.ts";
import { flagsOf } from "./host/protocol.ts";
import { Store, newId, type SavedWorld } from "./persist/store.ts";
import { Vault } from "./persist/vault.ts";
import { download, pickFile, safeName } from "./persist/files.ts";
import { ask, fill, h, icon, num, toast } from "./ui/dom.ts";
import { Inspector } from "./ui/inspector.ts";
import { chroniclePanel, evolutionPanel, genesPanel, settingsPanel, speciesPanel, worldsPanel, type Panel } from "./ui/panels.ts";
import { createWorld, menu } from "./ui/menu.ts";
import { setting, settings } from "./settings.ts";

type Tool = "select" | "feed" | "raise" | "lower" | "bloom" | "hazard" | "release";
const SPEEDS = [1, 3, 9, 25, 60];
const TOOLS: [Tool, string, string, string][] = [
  ["select", "Inspect", "pointer", "Tap an organism"], ["feed", "Feed", "feed", "Drop food"], ["raise", "Raise", "raise", "Build land"], ["lower", "Dig", "lower", "Dig down to water"],
  ["bloom", "Enrich", "bloom", "Make the soil more fertile"], ["hazard", "Hazard", "hazard", "Start a fire, flood or storm"], ["release", "Release", "release", "Release organisms from genes"],
];
const LAYERS: [Layer, string][] = [["none", "Terrain only"], ["grazers", "Grazers"], ["hunters", "Hunters"], ["fertility", "Fertile soil"], ["warmth", "Warmth"], ["moisture", "Moisture"]];

export class App {
  store = new Store();
  client: Client;
  stage: Stage | null = null;
  stats: Stats | null = null;
  history: HistoryPoint[] = [];
  events: SimEvent[] = [];
  eventCount = 0;
  playing = false;
  private world: { id: string; name: string } | null = null;
  private spec: WorldSpec | null = null;
  private config: Partial<SimConfig> = {};
  private panel: Panel | null = null;
  private panels: Panel[];
  private tool: Tool = "select"; private hazardKind = 0; private cargo: { text: string; name: string } | null = null;
  private inspector: Inspector;
  private ui = { root: h("div.ui"), front: h("div.front"), top: h("header.top"), dock: h("nav.dock", { "aria-label": "Panels" }), panel: h("aside.panel.sheet", { hidden: true }), tools: h("div.tools", { role: "toolbar", "aria-label": "Tools" }), map: h("div.map"), hint: h("div.hint", { role: "status" }) };
  private live: Record<string, HTMLElement> = {};
  private mini = h("canvas", { width: 160, height: 160, role: "img", "aria-label": "Map. Tap to move the camera." }); private miniGround: HTMLCanvasElement | null = null;
  private saving: Promise<boolean> = Promise.resolve(true);
  private speedIndex = 0;

  constructor() {
    this.client = new Client((r) => this.receive(r));
    this.panels = [evolutionPanel(this), speciesPanel(this), genesPanel(this), chroniclePanel(this), worldsPanel(this), settingsPanel(this)];
    this.inspector = new Inspector({
      close: () => this.select(0), follow: (on) => { this.stage!.follow = on; if (on) this.stage!.goal.zoom = Math.max(this.stage!.goal.zoom, 1.6); }, following: () => this.stage!.follow,
      keep: () => void this.keepGene({ type: "gene", id: this.stage!.scene.selected }),
      exportGene: async () => { const g = await this.gene({ type: "gene", id: this.stage!.scene.selected }); if (g) await this.exportText(g.name, g.text); },
      release: async () => { const g = await this.gene({ type: "gene", id: this.stage!.scene.selected }); if (g) this.startRelease(g.text, g.name); },
    });
  }

  async start(root: HTMLElement) {
    const view = h("div.stage");
    root.replaceChildren(view, this.ui.root, this.ui.front);
    try {
      this.stage = new Stage(view, this.quality(), { select: (id) => this.playing && this.select(id), use: (x, y, first) => this.use(x, y, first), view: () => this.syncView(), notice: (t) => toast(t) });
    } catch (e) {
      root.replaceChildren(h("div.fatal", null, h("h1", null, "Emulution"), h("p", null, /WebGL2/.test((e as Error).message) ? "This browser cannot draw the world: WebGL 2 is missing or switched off. Try a current version of Chrome, Edge, Firefox or Safari, with hardware acceleration enabled." : "The graphics driver could not prepare the world. Updating the browser or the driver usually helps."), h("p.note", null, (e as Error).message)));
      return;
    }
    const st = this.stage;
    st.view = settings.view; st.adaptive = settings.adaptive; st.labels = settings.labels; st.drift = true;
    st.onGround = () => this.paintMiniGround();
    this.build();
    await Promise.all([this.client.start(), this.store.open()]);
    this.keys();
    this.showMenu();
    await this.backdrop();
    if (!settings.recommended) setTimeout(() => void this.measure(), 1200);
    setInterval(() => { if (settings.autosave && this.playing && !document.hidden) void this.save(true); }, 90_000);
    document.addEventListener("visibilitychange", () => { if (document.hidden && settings.autosave && this.playing) void this.save(true); });
    setInterval(() => this.drawMini(), 200);
  }

  // --- quality ----------------------------------------------------------------------------------
  private quality() {
    if (settings.quality !== "auto") return settings.quality;
    return settings.recommended ?? (matchMedia("(pointer: coarse)").matches || (navigator.hardwareConcurrency ?? 4) < 4 ? "low" : "medium");
  }
  applyQuality() { this.stage!.setQuality(this.quality()); }
  async measure() {
    if (!this.stage!.ground) return;
    const r = await this.stage!.probe();
    setting("recommended", r.quality);
    setting("measured", `Measured cost of one frame: ${(["high", "medium", "low"] as const).filter((q) => r.ms[q]).map((q) => `${q} ${r.ms[q].toFixed(1)} ms`).join(", ")}.`);
    this.applyQuality();
  }

  // --- messages from the simulation ---------------------------------------------------------------
  private receive(r: Reply) {
    const st = this.stage;
    if (!st) return;
    if (r.type === "frame") st.setFrame(r.frame, r.items);
    else if (r.type === "terrain") {
      if (r.fresh) { this.select(0); this.events = []; this.eventCount = 0; this.history = []; this.stats = null; }
      this.spec = r.terrain.spec;
      void st.setTerrain(r.terrain, r.fresh, r.fresh ? undefined : r.terrain.spec.edits.at(-1));
    } else if (r.type === "stats") {
      this.stats = r.stats;
      if (r.history) this.history = r.history;
      for (const e of r.events) this.happened(e);
      this.showStats();
      if (this.panel && !this.ui.panel.hidden) this.panel.update?.(r.stats);
    } else if (r.type === "inspect") {
      if (r.data && r.data.id === st.scene.selected) { st.inspected = r.data; this.inspector.show(r.data); this.insets(); }
      else if (!r.data && st.scene.selected) { toast(`${st.inspected?.species ?? "The organism"} has died.`); this.select(0); }
    }
  }
  private happened(e: SimEvent) {
    this.events.push(e); this.eventCount++;
    if (this.events.length > 400) this.events.splice(0, 100);
    const now = this.stats?.time ?? 0;
    if (this.playing && e.importance >= 4 && now - e.t < 20 && this.speedIndex < 3) toast(e.text, e.x || e.y ? { label: "Look", run: () => this.stage!.goTo(e.x, e.y, 1.8) } : undefined);
  }

  // --- worlds ---------------------------------------------------------------------------------------
  private async backdrop() {
    const spec: WorldSpec = { seed: "tidepool", climate: "temperate", size: "medium", edits: [] };
    this.config = { maxOrganisms: 250, maxItems: 1300 };
    const make = (founders: Founders) => this.client.ask({ type: "create", spec, config: this.config, founders });
    await make("ancestors").catch(() => make("primordial"));
  }
  /** Turns the world behind the menu into the player's world. */
  enter() { this.play({ id: newId(), name: this.spec?.seed ?? "World" }); }
  async create(spec: WorldSpec, config: Partial<SimConfig>, founders: Founders, genes: string[] = [], legacy?: string) {
    await this.save(true);
    await this.client.ask({ type: "create", spec, config, founders, genes, legacy });
    setting("capacity", config.maxOrganisms ?? 0);
    this.play({ id: newId(), name: spec.seed });
    void this.save(true);
  }
  private play(w: { id: string; name: string }) {
    this.world = w; this.playing = true;
    setting("lastWorld", w.id);
    this.ui.front.replaceChildren(); document.body.classList.add("playing");
    this.stage!.drift = false; this.stage!.overview();
    this.closePanel(); this.setSpeed(0); this.pause(false); this.setTool("select");
    this.live.name.textContent = w.name;
    if (settings.tour) this.tour();
  }
  async save(auto: boolean): Promise<boolean> {
    if (!this.playing || !this.world) return true;
    const w = this.world;
    return (this.saving = this.saving.catch(() => false).then(async () => { // one save at a time
      try {
        const { bytes, info } = await this.client.ask<{ bytes: Uint8Array; info: WorldInfo }>({ type: "save" }), updated = Date.now();
        await this.store.saveWorld({ id: w.id, name: w.name, updated, info, size: bytes.length }, bytes);
        if (!auto) { toast(this.store.durable ? `${w.name} saved.` : `${w.name} saved until this page closes.`); void this.store.protect(); }
        if (settings.vaultAuto && settings.vaultKey) void this.syncVault().catch((e: Error) => { if (!auto) toast(e.message); });
        return true;
      } catch (e) { toast(`Could not save: ${(e as Error).message}`); return false; }
    }));
  }
  async loadWorld(id: string) {
    if (this.playing && this.world?.id !== id) await this.save(true);
    const meta = (await this.store.worlds()).find((w) => w.id === id), data = await this.store.worldBytes(id);
    if (!meta || !data) { toast("That world is no longer stored here."); return; }
    try { await this.client.ask({ type: "load", bytes: data.bytes.slice() }); }
    catch (e) {
      if (!data.previous) { toast(`${meta.name} could not be opened: ${(e as Error).message}`); return; }
      try { await this.client.ask({ type: "load", bytes: data.previous.slice() }); toast(`The latest save of ${meta.name} was damaged, so the one before it was opened.`, undefined, 9000); }
      catch { toast(`${meta.name} could not be opened: ${(e as Error).message}`); return; }
    }
    this.play({ id, name: meta.name });
  }
  async rename(id: string, name: string) { await this.store.renameWorld(id, name); if (this.world?.id === id) { this.world.name = name; this.live.name.textContent = name; } }
  async deleteWorld(id: string) { await this.store.deleteWorld(id); if (this.world?.id === id) this.world = { id: newId(), name: this.world.name }; }
  async exportWorld(id: string, name: string) {
    if (this.world?.id === id && this.playing) await this.save(true);
    const d = await this.store.worldBytes(id);
    if (d) await download(`${safeName(name)}.emulution`, d.bytes).catch((e: Error) => toast(e.message || "The download was declined."));
  }
  /** Accepts worlds, genes and the original project's vault, told apart by content rather than by name. */
  async importFile(accept: string, given?: File) {
    const file = given ?? (await pickFile(accept));
    if (!file) return;
    if (file.size > 60e6) { toast("This file is too large to be an Emulution file."); return; }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer()), text = bytes[0] === 0x7b || bytes[0] === 0x5b || bytes[0] === 0x20 || bytes[0] === 0x0a ? new TextDecoder().decode(bytes) : null;
      if (text === null) {
        const info = worldInfo(decodeWorld(await unpack(bytes))), name = file.name.replace(/\.emulution$/i, "") || info.spec.seed, w: SavedWorld = { id: newId(), name, updated: Date.now(), info, size: bytes.length }; // checked in full before anything is stored
        await this.store.saveWorld(w, bytes);
        toast(`${name} added to your worlds.`, { label: "Open", run: () => void this.loadWorld(w.id) }, 9000);
      } else if (/"format"\s*:/.test(text)) await this.collect(text);
      else {
        const list = importLegacyVault(text);
        let i = 0;
        for (const g of list) await this.collect(encodeGene(g, { species: `Vault ${g.predator ? "hunter" : "grazer"} ${++i}` }), true);
        toast(`${list.length} organisms from the original Emulution added to your collection.`);
      }
      if (this.panel) this.openPanel(this.panel.id, true);
    } catch (e) { toast(`${file.name}: ${(e as Error).message}`, undefined, 8000); }
  }

  // --- genes ------------------------------------------------------------------------------------------
  async gene(c: Extract<Command, { type: "gene" | "bankGene" }>) { try { return await this.client.ask<{ name: string; text: string }>(c); } catch (e) { toast((e as Error).message); return null; } }
  async keepGene(c: Extract<Command, { type: "gene" | "bankGene" }>) { const g = await this.gene(c); if (g) await this.collect(g.text); }
  private async collect(text: string, quiet = false) {
    const { genome, meta } = decodeGene(text), name = meta.species || "Unnamed organism";
    await this.store.saveGene({ id: newId(), name, added: Date.now(), predator: genome.predator, text, traits: Array.from(genome.traits), note: `${genome.predator ? "Hunter" : "Grazer"}, generation ${genome.generation}${meta.world ? `, from ${meta.world}` : ""}` });
    if (!quiet) toast(`${name} added to your collection.`);
  }
  exportText(name: string, text: string) { return download(`${safeName(name)}.gene`, text, "application/json").catch((e: Error) => toast(e.message || "The download was declined.")); }
  startRelease(text: string, name: string) { if (!this.playing) { toast("Enter a world first."); return; } this.cargo = { text, name }; this.closePanel(); this.setTool("release"); }
  async findSpecies(species: number) {
    const id = await this.client.ask<number>({ type: "find", species });
    if (!id) { toast("The last of them just died."); return; }
    this.select(id); this.stage!.follow = true; this.stage!.goal.zoom = Math.max(1.7, this.stage!.goal.zoom);
    if (innerWidth < 760) this.closePanel();
  }

  async syncVault(): Promise<{ up: number; down: number }> {
    const vault = await Vault.open(settings.vaultKey), here = new Map((await this.store.worlds()).map((w) => [w.id, w])), there = new Map((await vault.list()).map((e) => [e.id, e]));
    let up = 0, down = 0;
    for (const [id, w] of here) { const e = there.get(id); if (!e || e.updated < w.updated) { const d = await this.store.worldBytes(id); if (d) { await vault.put(id, w, d.bytes, w.updated); up++; } } }
    for (const [id, e] of there) {
      const w = here.get(id);
      if (w && w.updated >= e.updated) continue;
      if (this.playing && this.world?.id === id) continue; // never replace the world being played
      const got = await vault.get<SavedWorld>(id);
      decodeWorld(await unpack(got.bytes)); // refuse damaged data
      await this.store.saveWorld({ ...got.meta, id, updated: e.updated, size: got.bytes.length }, got.bytes); down++;
    }
    return { up, down };
  }

  // --- interface ----------------------------------------------------------------------------------------
  private build() {
    const u = this.ui, L = this.live, st = this.stage!, stat = (k: string, label: string) => h("div.stat", { title: label }, h("i", { class: k }), (L[k] = h("b", null, "0")), h("span", null, label));
    const speeds = h("div.speeds", { role: "group", "aria-label": "Speed" }, (L.pause = h("button.icon", { "aria-label": "Pause", title: "Pause (Space)", onclick: () => this.pause(!this.stats?.paused) }, icon("pause"))), SPEEDS.map((v, i) => h("button.speed", { "aria-pressed": String(i === 0), title: `${v} times real time (${i + 1})`, onclick: () => this.setSpeed(i) }, `${v}×`)), (L.cycle = h("button.cycle", { "aria-label": "Change speed", onclick: () => this.setSpeed((this.speedIndex + 1) % SPEEDS.length) }, "1×")));
    L.speeds = speeds;
    fill(u.top, h("div.where", null, h("button.icon", { "aria-label": "Main menu", title: "Main menu", onclick: () => void this.leave() }, icon("menu")), h("div", null, (L.name = h("b")), (L.sky = h("span", null, "")))), speeds,
      h("div.right", null, h("div.stats", null, stat("grazers", "Grazers"), stat("hunters", "Hunters"), stat("generation", "Generation")), (L.view = h("button", { title: "Switch between 2D and 3D (V)", onclick: () => this.toggleView() }, "3D")), h("button.icon", { "aria-label": "Show the whole world", title: "Show the whole world", onclick: () => { st.overview(); if (settings.view === "deep") toast("In 3D the camera stays closer. Switch to 2D for the full map."); } }, icon("fit"))));
    fill(u.dock, h("button.toolsbtn", { "aria-expanded": "false", onclick: () => u.root.classList.toggle("tools-open") }, icon("tools"), h("span", null, "Tools")), this.panels.map((p) => h("button", { "data-panel": p.id, "aria-pressed": "false", title: p.title, onclick: () => (this.panel?.id === p.id && !u.panel.hidden ? this.closePanel() : this.openPanel(p.id)) }, icon(p.icon), h("span", null, p.title))));
    fill(u.tools, TOOLS.map(([t, label, ic, tip]) => h("button", { "data-tool": t, "aria-pressed": String(t === "select"), title: tip, onclick: () => this.setTool(t) }, icon(ic), h("span", null, label))));
    const layer = h("select", { "aria-label": "Map layer", onchange: () => { st.layer = layer.value as Layer; this.drawMini(); } }, LAYERS.map(([v, t]) => h("option", { value: v }, t)));
    fill(u.map, this.mini, layer);
    const jump = (e: PointerEvent) => { if (!(e.buttons & 1)) return; const b = this.mini.getBoundingClientRect(), z = this.spec && st.terrain ? st.terrain.size : 2400; st.goTo(((e.clientX - b.left) / b.width) * z, ((e.clientY - b.top) / b.height) * z); };
    this.mini.onpointerdown = jump; this.mini.onpointermove = jump;
    fill(u.root, u.top, u.dock, u.map, u.hint, u.tools, u.panel, this.inspector.el);
    document.addEventListener("dragover", (e) => e.preventDefault());
    document.addEventListener("drop", (e) => { e.preventDefault(); const f = e.dataTransfer?.files[0]; if (f) void this.importFile("", f); });
  }
  openPanel(id: string, keep = false) {
    const p = this.panels.find((x) => x.id === id)!, u = this.ui, top = u.panel.querySelector(".body")?.scrollTop ?? 0, body = h("div.body");
    if (!this.stats && p.update && id !== "settings") return;
    this.panel = p; u.panel.hidden = false; u.panel.setAttribute("aria-label", p.title);
    fill(u.panel, h("header", null, h("h2", null, p.title), h("button.icon", { "aria-label": "Close", onclick: () => this.closePanel() }, icon("close"))), body);
    p.build(body);
    if (keep) body.scrollTop = top;
    if (innerWidth < 760 && this.stage!.scene.selected) this.select(0);
    u.root.classList.remove("tools-open");
    this.syncDock();
  }
  closePanel() { this.ui.panel.hidden = true; this.panel = null; this.syncDock(); }
  private syncDock() { this.ui.dock.querySelectorAll<HTMLElement>("[data-panel]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.panel === this.panel?.id))); this.insets(); }
  private insets() { const open = !this.inspector.el.hidden; this.stage!.inset = innerWidth < 760 ? { left: 0, right: 0, bottom: open ? innerHeight * 0.46 : 0 } : { left: this.ui.panel.hidden ? 80 : 460, right: open ? 340 : 0, bottom: 0 }; }

  select(id: number) {
    const st = this.stage!;
    if (id === st.scene.selected && id) { st.goal.zoom = Math.max(st.goal.zoom, 1.8); st.follow = true; return; }
    st.scene.selected = id; st.inspected = null; st.follow = false;
    this.client.tell({ type: "inspect", id });
    if (!id) { this.inspector.hide(); this.insets(); } else if (innerWidth < 760) this.closePanel();
  }
  private setTool(t: Tool) {
    if (t === "release" && !this.cargo) { this.openPanel("genes"); toast("Choose which genes to release."); return; }
    this.tool = t;
    const st = this.stage!, kinds = ["Fire", "Flood", "Storm"];
    st.tool = t !== "select"; st.brush = t === "feed" ? 45 : t === "hazard" ? 90 : t === "release" ? 40 : 95;
    if (st.tool) this.select(0);
    this.ui.tools.querySelectorAll<HTMLElement>("[data-tool]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tool === t)));
    const done = h("button.link", { onclick: () => this.setTool("select") }, "Done");
    fill(this.ui.hint, t === "select" ? null : t === "hazard" ? h("div", null, h("span", null, "Tap to start a"), kinds.map((k, i) => h("button.chip", { "aria-pressed": String(i === this.hazardKind), onclick: () => { this.hazardKind = i; this.setTool("hazard"); } }, k)), done)
      : h("div", null, h("span", null, t === "release" ? `Tap to release three of ${this.cargo!.name}.` : t === "feed" ? "Tap or drag to drop food." : t === "raise" ? "Tap or drag to build land." : t === "lower" ? "Tap or drag to dig." : "Tap or drag to enrich the soil."), done));
  }
  private use(x: number, y: number, first: boolean) {
    const t = this.tool;
    if (t === "feed") this.client.tell({ type: "food", x, y });
    else if (t === "raise" || t === "lower" || t === "bloom") this.client.tell({ type: "edit", edit: { op: t, x: Math.round(x), y: Math.round(y), r: 95 } });
    else if (first && t === "hazard") this.client.tell({ type: "hazard", x, y, kind: this.hazardKind });
    else if (first && t === "release" && this.cargo) void this.client.ask({ type: "insert", gene: this.cargo.text, x, y, count: 3 }).catch((e: Error) => toast(e.message));
  }
  private setSpeed(i: number) {
    this.speedIndex = i;
    this.client.tell({ type: "speed", value: SPEEDS[i] });
    if (this.stats?.paused) this.pause(false);
    this.live.speeds.querySelectorAll(".speed").forEach((b, k) => b.setAttribute("aria-pressed", String(k === i)));
    this.live.cycle.textContent = `${SPEEDS[i]}×`;
  }
  private pause(v: boolean) {
    this.client.tell({ type: "pause", value: v });
    if (this.stats) this.stats.paused = v;
    fill(this.live.pause, icon(v ? "play" : "pause")); this.live.pause.setAttribute("aria-label", v ? "Resume" : "Pause"); document.body.classList.toggle("paused", v);
  }
  private toggleView() { const to = this.stage!.is3d ? "flat" : "deep"; setting("view", to); this.stage!.setView(to); this.syncView(); }
  syncView() { const b = this.live.view; if (b) { b.textContent = this.stage!.is3d ? "2D" : "3D"; b.setAttribute("aria-label", this.stage!.is3d ? "Switch to 2D" : "Switch to 3D"); } }

  private showStats() {
    const s = this.stats!, L = this.live, f = this.stage!.scene.current;
    L.grazers.textContent = num(s.prey); L.hunters.textContent = num(s.predators); L.generation.textContent = num(s.generation);
    const phase = ((s.time / 120 + 0.0796) % 1), part = phase < 0.08 || phase > 0.96 ? "morning" : phase < 0.42 ? "day" : phase < 0.56 ? "evening" : "night";
    const behind = !s.paused && s.speed > 1 && s.achieved < s.speed * 0.8 ? `, running at ${s.achieved < 10 ? s.achieved.toFixed(1) : Math.round(s.achieved)}×` : "";
    L.sky.textContent = `Day ${Math.floor(s.time / 120) + 1}, ${part}${f && f.weather !== "clear" ? `, ${f.weather}` : ""}${s.paused ? ", paused" : behind}`;
  }
  private paintMiniGround() {
    const st = this.stage!, g = st.ground, t = st.terrain;
    if (!g || !t) return;
    const n = 160, c = (this.miniGround ??= h("canvas", { width: n, height: n })), x = c.getContext("2d")!, img = x.createImageData(n, n), k = g.width / n;
    for (let i = 0; i < n * n; i++) {
      const px = i % n, py = Math.floor(i / n), q = (Math.floor((py + 0.5) * k) * g.width + Math.floor((px + 0.5) * k)) * 4, d = t.sea - t.height[Math.floor((py / n) * 128) * 128 + Math.floor((px / n) * 128)], m = d > 0 ? Math.min(1, 0.6 + d * 3) : 0;
      img.data[i * 4] = g.data[q] * (1 - m) + 38 * m; img.data[i * 4 + 1] = g.data[q + 1] * (1 - m) + 112 * m; img.data[i * 4 + 2] = g.data[q + 2] * (1 - m) + 134 * m; img.data[i * 4 + 3] = 255;
    }
    x.putImageData(img, 0, 0);
  }
  private drawMini() {
    const st = this.stage!, c = this.mini.getContext("2d")!, s = st.scene;
    if (!this.playing || !st.terrain || !this.miniGround || document.hidden || !this.mini.offsetParent) return;
    const k = 160 / st.terrain.size, layer = st.layerCanvas();
    c.drawImage(this.miniGround, 0, 0);
    if (layer) c.drawImage(layer, 0, 0, 160, 160);
    else for (const hunter of [false, true]) { c.fillStyle = hunter ? "#ff6a4d" : "#f7fff2"; for (let i = 0; i < s.count; i++) { const o = i * ROW; if (flagsOf(s.rows[o + R.flags]).predator === hunter) c.fillRect(s.rows[o + R.x] * k - 1, s.rows[o + R.y] * k - 1, 2, 2); } }
    const v = st.viewport();
    if (v) { c.beginPath(); v.forEach(([x, y], i) => (i ? c.lineTo(x * k, y * k) : c.moveTo(x * k, y * k))); c.closePath(); c.strokeStyle = "#17302b"; c.lineWidth = 3; c.stroke(); c.strokeStyle = "#fffdf0"; c.lineWidth = 1.5; c.stroke(); }
  }

  private showMenu() { this.ui.front.replaceChildren(menu(this)); }
  showCreate() { this.closePanel(); this.ui.front.replaceChildren(createWorld(this)); }
  closeCreate() { if (this.playing) this.ui.front.replaceChildren(); else this.showMenu(); }
  /** Back to the menu. The world is saved and keeps living behind it. */
  private async leave() {
    if (!(await this.save(true)) && !(await ask({ title: "Leave without saving?", text: "The world could not be saved. Changes since the last save would be lost.", ok: "Leave", danger: true }))) return;
    this.playing = false; document.body.classList.remove("playing");
    this.select(0); this.setTool("select"); this.closePanel(); this.setSpeed(0); this.pause(false);
    this.stage!.drift = true; this.showMenu();
  }
  private tour() {
    const card = h("div.tour", { role: "dialog", "aria-label": "Getting started" }, h("h2", null, "Three things to try"), h("ol", null, h("li", null, "Tap an organism to see its genes and watch its brain decide."), h("li", null, "Zoom in close. The map becomes a landscape."), h("li", null, "Raise the speed, then open Evolution to see what changes.")), h("button.primary", { onclick: () => { card.remove(); setting("tour", false); } }, "Got it"));
    this.ui.front.replaceChildren(card);
  }
  private keys() {
    window.addEventListener("keydown", (e) => {
      if ((e.target as HTMLElement).closest?.("input,textarea,select,dialog") || e.ctrlKey || e.metaKey || e.altKey || !this.playing) return;
      const k = e.key.toLowerCase(), onButton = (e.target as HTMLElement).closest?.("button,[tabindex]");
      if (k === " " && !onButton) { e.preventDefault(); this.pause(!this.stats?.paused); }
      else if (k >= "1" && k <= "5") this.setSpeed(+k - 1);
      else if (k === "v") this.toggleView();
      else if (k === "f" && this.stage!.scene.selected) this.stage!.follow = !this.stage!.follow;
      else if (k === "h") document.body.classList.toggle("bare");
      else if (k === "escape") { if (document.body.classList.contains("bare")) document.body.classList.remove("bare"); else if (this.tool !== "select") this.setTool("select"); else if (!this.ui.panel.hidden) this.closePanel(); else this.select(0); }
    });
  }
}

const app = new App();
void app.start(document.getElementById("app")!).catch((e: Error) => { console.error(e); toast(`Something went wrong while starting: ${e.message}`, undefined, 20_000); });
(window as any).emulution = app; // for the browser tests and the curious
try { // a sandboxed frame throws as soon as the property is read
  if ("serviceWorker" in navigator && import.meta.env?.PROD && location.protocol.startsWith("http")) navigator.serviceWorker.register(new URL("sw.js", document.baseURI)).catch(() => { /* works online without it */ });
} catch { /* works online without it */ }
