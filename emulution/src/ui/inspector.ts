// Everything about one organism: condition, inherited traits, and its brain at work.
import { INPUTS, OUTPUTS, PROFILE, TRAITS } from "../engine/index.ts";
import type { Inspection } from "../host/protocol.ts";
import { fill, h, icon, num, words } from "./dom.ts";
import { bars, GRAZER, HUNTER } from "./charts.ts";
import { portrait } from "./portrait.ts";

export interface InspectorActions { close(): void; follow(on: boolean): void; keep(): void; exportGene(): void; release(): void; following(): boolean }
const GROUPS: [string, string[]][] = [
  ["Body", ["size", "membrane", "elongation", "lobes", "flagella", "feelers", "spikes", "jaw"]], ["Surface", ["hue", "tone", "pattern", "patternScale"]],
  ["Senses", ["sight", "field", "smell", "hearing"]], ["Physiology", ["tempo", "climate", "aquatic", "brood", "patience"]],
  ["Mind", ["memory", "plasticity", "curiosity", "appetite", "aversion"]], ["Evolution", ["mutability", "outcross"]],
];
export const TRAIT_INFO: Record<string, [string, string]> = {
  size: ["Body size", "Larger bodies hold more energy and hit harder, but cost more to run"], membrane: ["Membrane", "Thicker walls protect; thinner ones are quicker"], elongation: ["Streamlining", "Long bodies are faster but turn wider"],
  lobes: ["Lobes", "Shape of the outline"], flagella: ["Flagella", "Thrust, at an energy price"], feelers: ["Feelers", "Longer reach for smell and touch"], spikes: ["Spines", "Hurt whoever bites"], jaw: ["Bite", "Strength of a bite"],
  hue: ["Hue", "Skin colour"], tone: ["Tone", "Skin lightness; blending into the ground hides"], pattern: ["Pattern", "Plain, spots, bands or rings"], patternScale: ["Pattern scale", "Fineness of the pattern"],
  sight: ["Eyesight", "How far it sees"], field: ["Field of view", "Wide eyes see around, but less far"], smell: ["Smell", "Range for scenting food"], hearing: ["Hearing", "Range for hearing calls"],
  tempo: ["Tempo", "Fast lives burn quickly"], climate: ["Heat preference", "Low prefers cold ground, high prefers hot"], aquatic: ["Swimming", "Ease in water, unease on land"], brood: ["Gift to offspring", "Energy handed to each newborn"], patience: ["Patience", "Reserve wanted before breeding"],
  memory: ["Memory", "How long places are remembered"], plasticity: ["Learning", "How much behaviour can change within one life"], curiosity: ["Curiosity", "How much it experiments"], appetite: ["Appetite", "How rewarding food feels"], aversion: ["Aversion", "How much pain teaches"],
  mutability: ["Mutability", "Size of mutations in its offspring"], outcross: ["Outcrossing", "Preference for breeding with a partner"],
};

export class Inspector {
  el = h("aside.inspector.sheet", { hidden: true, "aria-label": "Organism" });
  private tab: "life" | "genes" | "mind" = "life";
  private head = h("header"); private body = h("div.body"); private foot = h("footer.row");
  private shown = 0; private data: Inspection | null = null;
  private act: InspectorActions;
  private net = h("canvas.net", { width: 640, height: 560, role: "img", "aria-label": "Neural network activity" });
  private netNote = h("p.note"); private pointer: [number, number] | null = null;
  constructor(act: InspectorActions) {
    this.act = act;
    this.el.append(this.head, this.tabs(), this.body, this.foot);
    this.net.onpointermove = (e) => { const b = this.net.getBoundingClientRect(); this.pointer = [((e.clientX - b.left) / b.width) * 640, ((e.clientY - b.top) / b.height) * 560]; this.drawNet(); };
    this.net.onpointerleave = () => { this.pointer = null; this.drawNet(); };
  }
  private tabs() {
    const bar = h("div.tabs", { role: "tablist" });
    for (const [k, label] of [["life", "Life"], ["genes", "Genes"], ["mind", "Mind"]] as const)
      bar.append(h("button", { role: "tab", "aria-selected": String(k === this.tab), onclick: (e: Event) => { this.tab = k; bar.querySelectorAll("button").forEach((b) => b.setAttribute("aria-selected", String(b === e.currentTarget))); this.shown = 0; if (this.data) this.show(this.data); } }, label));
    return bar;
  }
  hide() { this.el.hidden = true; this.data = null; this.shown = 0; }

  show(d: Inspection) {
    const first = d.id !== this.shown;
    this.data = d; this.el.hidden = false;
    if (first) {
      this.shown = d.id;
      fill(this.head, portrait(d.traits, 64, (d.id * 0.618) % 1), h("div", null, h("h2", null, d.species), h("p.sub")), h("button.icon", { "aria-label": "Close", onclick: () => this.act.close() }, icon("close")));
      const f = h("button", { "aria-pressed": String(this.act.following()), onclick: () => { const on = !this.act.following(); this.act.follow(on); f.setAttribute("aria-pressed", String(on)); } }, icon("eye", 18), "Follow");
      f.className = "follow";
      fill(this.foot, f, h("button", { title: "Save these genes to your collection", onclick: () => this.act.keep() }, icon("star", 18), "Keep"), h("button", { title: "Download a .gene file", onclick: () => this.act.exportGene() }, icon("down", 18), "Export"), h("button", { title: "Release copies elsewhere", onclick: () => this.act.release() }, icon("release", 18), "Copy"));
      this.body.scrollTop = 0;
    }
    this.foot.querySelector(".follow")?.setAttribute("aria-pressed", String(this.act.following()));
    this.head.querySelector(".sub")!.textContent = `${words(`${["", "elite ", "apex "][d.rank]}${d.predator ? "hunter" : "grazer"}`)}, generation ${d.generation}. ${words(d.action)}.`;
    if (this.tab === "life") this.life(d); else if (this.tab === "genes") { if (first) this.genes(d); } else { if (first) fill(this.body, this.net, this.netNote, h("div.outs"), h("p.note.learn")); this.mind(d); }
  }

  private life(d: Inspection) {
    const c = d.predator ? HUNTER : GRAZER, fact = (k: string, v: string) => h("div", null, h("dt", null, k), h("dd", null, v));
    fill(this.body,
      bars([{ name: "Energy", value: d.energy, max: d.energyMax, color: c }, { name: "Health", value: d.health, max: d.healthMax, color: c }, { name: "Age", value: d.age, max: d.lifespan, text: `${Math.round(d.age)} s`, color: c }]),
      h("dl.facts", null, fact("Offspring", String(d.offspring)), fact("Food eaten", num(d.foraged)), fact("Food given", num(d.shared)), d.predator ? fact("Kills", String(d.kills)) : fact("Speed", String(Math.round(d.speed))), fact("Remembers", `${d.memories.length} place${d.memories.length === 1 ? "" : "s"}`), fact("Descends from", d.dynasty ? "The gene bank" : `Founder ${d.lineage}`)),
      h("h3", null, words(d.personality)), h("p.note", null, "Named after what it does compared with others of its kind:"),
      bars(PROFILE.map((n, i) => ({ name: words(n), value: d.profile[i], max: 1, text: `${Math.round(Math.min(1, Math.max(0, d.profile[i])) * 100)}%` }))));
  }
  private genes(d: Inspection) {
    fill(this.body, h("p.dna", { "aria-label": "DNA", title: "8 marker letters, then 4 letters for each trait" }, [...d.dna].map((l) => h("i", { class: l }, l))),
      h("p.note", null, "The first eight letters mark the family line. Each trait below is written in four letters."),
      GROUPS.map(([name, list]) => [h("h3", null, name), bars(list.map((t) => { const v = d.traits[TRAITS.indexOf(t as any)]; return { name: TRAIT_INFO[t][0], value: v, max: 255, text: String(Math.round((v / 255) * 100)), hint: TRAIT_INFO[t][1] }; }))]));
  }

  // --- the network --------------------------------------------------------------------------------
  private at(layer: number, i: number): [number, number] {
    const n = [42, 24, 16, 12][layer], x = [14, 184, 324, 440][layer];
    return [x, 14 + (i + 0.5) * (532 / n)];
  }
  private mind(d: Inspection) {
    this.drawNet();
    fill(this.body.querySelector(".outs")!, h("h3", null, "What it wants to do"), bars(OUTPUTS.slice(0, 8).map((n, i) => { const v = d.outputs[i]; return { name: i === 1 ? (v < 0 ? "Turn left" : "Turn right") : words(n), value: i === 1 ? Math.abs(v) : Math.max(0, v), max: 1, text: v.toFixed(2) }; })));
    this.body.querySelector(".learn")!.textContent = d.learned > 0.001 ? `Experience has shifted its movement links by ${d.learned.toFixed(3)} on average. Its offspring will not inherit that.` : "It has not learned anything measurable yet.";
  }
  private drawNet() {
    const d = this.data, c = this.net.getContext("2d")!;
    if (!d || this.tab !== "mind") return;
    c.clearRect(0, 0, 640, 560);
    const act = [d.inputs, d.h1, d.h2, d.outputs];
    let near: [number, number] | null = null;
    if (this.pointer) { let best = 14; for (let l = 0; l < 4; l++) for (let i = 0; i < act[l].length; i++) { const [x, y] = this.at(l, i), q = Math.hypot(x - this.pointer[0], y - this.pointer[1]); if (q < best) { best = q; near = [l, i]; } } }
    for (const [code, v] of d.strongest) {
      const l = Math.floor(code / 10000), from = Math.floor((code % 10000) / 100), to = code % 100, [la, lb] = l === 0 ? [0, 1] : l === 1 ? [1, 2] : l === 2 ? [2, 3] : [0, 3];
      const [x0, y0] = this.at(la, from), [x1, y1] = this.at(lb, to), on = !near || (near[0] === la && near[1] === from) || (near[0] === lb && near[1] === to);
      c.strokeStyle = v > 0 ? GRAZER : HUNTER; c.globalAlpha = (on ? 0.75 : 0.08) * Math.min(1, 0.25 + Math.abs(v) / 2.5); c.lineWidth = 0.8 + Math.min(3.5, Math.abs(v) * 1.2);
      c.beginPath(); c.moveTo(x0, y0); c.bezierCurveTo((x0 + x1) / 2, y0, (x0 + x1) / 2, y1, x1, y1); c.stroke();
    }
    c.globalAlpha = 1;
    act.forEach((a, l) => a.forEach((v, i) => { const [x, y] = this.at(l, i), k = Math.min(1, Math.abs(v)); c.beginPath(); c.arc(x, y, l === 0 ? 5.5 : 8, 0, 7); c.fillStyle = `color-mix(in oklab, ${v >= 0 ? GRAZER : HUNTER} ${Math.round(k * 100)}%, #dfe6dc)`; c.fill(); c.lineWidth = near && near[0] === l && near[1] === i ? 3 : 1.2; c.strokeStyle = "#17302b"; c.stroke(); }));
    c.fillStyle = "#17302b"; c.font = "500 25px 'Figtree Variable', sans-serif"; c.textBaseline = "middle";
    OUTPUTS.forEach((n, i) => { const [x, y] = this.at(3, i); c.fillText(n, x + 17, y); });
    const top = d.inputs.map((v, i) => [Math.abs(v), i]).filter((q) => q[1] !== 12).sort((a, b) => b[0] - a[0]).slice(0, 3).map((q) => INPUTS[q[1]]);
    this.netNote.textContent = near ? `${near[0] === 0 ? INPUTS[near[1]] : near[0] === 3 ? OUTPUTS[near[1]] : `hidden cell ${near[1] + 1}, layer ${near[0]}`}: ${act[near[0]][near[1]].toFixed(2)}` : `Strongest signals now: ${top.join(", ")}. Teal excites, coral inhibits.`;
  }
}
