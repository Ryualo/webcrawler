// The front page and the world designer. A real world runs behind them.
import { CLIMATES, SIZES, World, parseWorldCode, worldCode, type Climate, type WorldSize, type WorldSpec } from "../engine/index.ts";
import type { Founders, Terrain } from "../host/protocol.ts";
import { bakeGround, sample } from "../render/shared.ts";
import type { App } from "../app.ts";
import { ago, clock, fill, h, icon, toast } from "./dom.ts";
import { segmented } from "./panels.ts";
import { portrait } from "./portrait.ts";
import type { SavedWorld } from "../persist/store.ts";
import { settings } from "../settings.ts";
import { pickFile } from "../persist/files.ts";

const A = ["amber", "brine", "cinder", "dew", "ember", "fern", "gull", "hollow", "iris", "juniper", "kelp", "lichen", "moss", "nettle", "opal", "pebble", "quill", "reed", "silt", "thistle", "umber", "velvet", "willow", "yarrow"];
const Z = ["bay", "cove", "drift", "eddy", "fall", "glen", "haven", "inlet", "knoll", "lagoon", "marsh", "nook", "pool", "reach", "shoal", "tarn", "vale", "wash"];
export const randomSeed = () => { const r = crypto.getRandomValues(new Uint32Array(3)); return `${A[r[0] % A.length]}-${Z[r[1] % Z.length]}-${r[2] % 1000}`; };

export function menu(app: App): HTMLElement {
  const el = h("section.menu", { "aria-label": "Main menu" }), last = h("div");
  fill(el, h("div.brand", null, h("h1", null, "Emulution"), h("p", null, "Small soft creatures with evolved brains. You make the world, and what survives in it is up to them.")), last,
    h("nav", null, h("button.big", { onclick: () => app.showCreate() }, icon("plus"), "Design a world"), h("button.big", { onclick: () => app.openPanel("worlds") }, icon("globe"), "Saved worlds"), h("button.big", { onclick: () => app.openPanel("settings") }, icon("gear"), "Settings")));
  void app.store.worlds().then((w: SavedWorld[]) => {
    const recent = w.find((x) => x.id === settings.lastWorld) ?? w[0];
    fill(last, recent ? h("button.primary.start", { onclick: () => void app.loadWorld(recent.id) }, icon("play", 24), h("span", null, h("b", null, `Continue ${recent.name}`), h("small", null, `${clock(recent.info.time)} old, generation ${recent.info.generation}, saved ${ago(recent.updated)}`)))
      : h("button.primary.start", { onclick: () => app.enter() }, icon("play", 24), h("span", null, h("b", null, "Enter this world"), h("small", null, "The one living behind this menu"))));
  });
  return el;
}

const cache = new Map<string, ImageData>();
function preview(spec: WorldSpec, canvas: HTMLCanvasElement) {
  const key = worldCode(spec) + canvas.width;
  let img = cache.get(key);
  if (!img) {
    const w = new World(spec), t = w as unknown as Terrain;
    img = bakeGround(t, canvas.width);
    const d = img.data, n = canvas.width; // the live view paints water in a shader; here a flat tint is enough
    for (let i = 0; i < n * n; i++) { const depth = w.sea - sample(w.height, ((i % n) + 0.5) / n, (Math.floor(i / n) + 0.5) / n); if (depth > 0) { const k = Math.min(1, 0.55 + depth * 3), q = i * 4; d[q] += (24 + 70 * (1 - k) - d[q]) * k; d[q + 1] += (92 + 90 * (1 - k) - d[q + 1]) * k; d[q + 2] += (118 + 60 * (1 - k) - d[q + 2]) * k; } d[i * 4 + 3] = 255; }
    if (cache.size > 40) cache.clear();
    cache.set(key, img);
  }
  canvas.getContext("2d")!.putImageData(img, 0, 0);
}

export function createWorld(app: App): HTMLElement {
  const spec: WorldSpec = { seed: randomSeed(), climate: "temperate", size: "medium", edits: [] };
  let founders: Founders | "mine" = "ancestors", capacity = settings.capacity || (app.stage?.quality === "low" ? 250 : 400), hunters = true, rescue = true, mutation = 1, legacy: string | undefined;
  const chosen = new Set<string>();
  const cards = new Map<Climate, HTMLButtonElement>(), big = h("canvas", { width: 300, height: 300, "aria-hidden": "true" }), blurb = h("p.note"), mine = h("div.pickgenes", { hidden: true }), foundersNote = h("p.note"), code = h("code");
  const seed = h("input", { value: spec.seed, maxLength: 60, spellcheck: false, autocomplete: "off", "aria-label": "Seed or world code" });
  let timer = 0;
  const show = () => {
    for (const [c, b] of cards) b.setAttribute("aria-pressed", String(c === spec.climate));
    blurb.textContent = CLIMATES[spec.climate].note; code.textContent = worldCode(spec);
    clearTimeout(timer);
    timer = window.setTimeout(() => { preview(spec, big); let i = 0; const next = () => { const e = [...cards][i++]; if (!e || !el.isConnected) return; preview({ ...spec, climate: e[0] }, e[1].querySelector("canvas")!); requestAnimationFrame(next); }; next(); }, 60);
  };
  const note = () => { foundersNote.textContent = founders === "ancestors" ? "Forty genomes bred beforehand in simulated islands. They can already feed, flee and hunt." : founders === "primordial" ? "Random bodies and random brains. Expect clumsiness, famine and slow progress." : "Your own genes. Kinds you do not choose start as ancestors."; mine.hidden = founders !== "mine"; };
  seed.oninput = () => { const v = seed.value.trim(), p = parseWorldCode(v); if (/^[a-z]+-(small|medium|large)-./.test(v) && worldCode(p) === v) { Object.assign(spec, p); sizes.querySelectorAll("button").forEach((b, i) => b.setAttribute("aria-pressed", String(Object.keys(SIZES)[i] === spec.size))); } else spec.seed = v.slice(0, 40) || "tidepool"; show(); };
  const sizes = segmented<WorldSize>("Size", [["small", "Small"], ["medium", "Medium"], ["large", "Large"]], spec.size, (v) => { spec.size = v; show(); });
  const toggle = (label: string, text: string, value: boolean, set: (v: boolean) => void) => h("label.check", null, h("input", { type: "checkbox", checked: value, onchange: (e: Event) => set((e.target as HTMLInputElement).checked) }), h("span", null, h("b", null, label), h("small", null, text)));
  const go = h("button.primary.start", { onclick: async () => {
    go.disabled = true;
    const genes = founders === "mine" ? (await app.store.genes()).filter((g) => chosen.has(g.id)).map((g) => g.text) : [];
    if (founders === "mine" && !genes.length && !legacy) { toast("Choose at least one genome from your collection."); go.disabled = false; return; }
    await app.create({ ...spec, edits: [] }, { maxOrganisms: capacity, maxItems: Math.round(Math.min(4200, 900 + capacity * 1.9)), predators: hunters, rescue, mutation }, founders === "primordial" ? "primordial" : "ancestors", genes, legacy).catch((e: Error) => toast(e.message));
    go.disabled = false;
  } }, icon("play", 24), h("span", null, h("b", null, "Begin")));
  const el = h("section.create", { "aria-label": "Design a world" },
    h("header", null, h("h2", null, "Design a world"), h("button.icon", { "aria-label": "Back", onclick: () => app.closeCreate() }, icon("close"))),
    h("div.create-body", null,
      h("div.create-map", null, big, blurb, h("div.row", null, seed, h("button.icon", { "aria-label": "Shuffle seed", title: "Shuffle seed", onclick: () => { spec.seed = seed.value = randomSeed(); show(); } }, icon("dice"))),
        h("div.row", null, code, h("button.icon", { "aria-label": "Copy world code", title: "Copy world code", onclick: () => void navigator.clipboard.writeText(worldCode(spec)).then(() => toast("World code copied. Anyone who pastes it as a seed gets the same land."), () => toast("Copying is blocked here. Select the code instead.")) }, icon("copy", 18)))),
      h("div.create-form", null,
        h("div.climates", { role: "group", "aria-label": "Climate" }, (Object.keys(CLIMATES) as Climate[]).map((c) => { const b = h("button.climate", { type: "button", onclick: () => { spec.climate = c; show(); } }, h("canvas", { width: 96, height: 96, "aria-hidden": "true" }), h("b", null, CLIMATES[c].label)); cards.set(c, b); return b; })),
        h("h3", null, "Size"), sizes,
        h("h3", null, "Founders"), segmented<Founders | "mine">("Founders", [["ancestors", "Ancestors"], ["primordial", "Primordial"], ["mine", "My genes"]], "ancestors", (v) => { founders = v; note(); }), foundersNote, mine,
        h("h3", null, "Room for"), segmented("Capacity", [["150", "150"], ["250", "250"], ["400", "400"], ["700", "700"], ["1200", "1,200"]], String(capacity), (v) => { capacity = +v; }), h("p.note", null, "The most organisms alive at once. More of them need a faster processor."),
        toggle("Hunters", "Without them only food limits the grazers.", true, (v) => { hunters = v; }), toggle("Rescue lost kinds", "If hunters or grazers die out, new founders arrive, half of them from the gene bank.", true, (v) => { rescue = v; }),
        h("h3", null, "Mutation"), segmented("Mutation", [["0.5", "Calm"], ["1", "Normal"], ["2", "Wild"]], "1", (v) => { mutation = +v; }))),
    h("footer", null, go));
  void app.store.genes().then((genes) => fill(mine, genes.map((g) => { const b = h("button.pick", { type: "button", "aria-pressed": "false", title: `${g.name}, ${g.note}`, onclick: () => { chosen.has(g.id) ? chosen.delete(g.id) : chosen.add(g.id); b.setAttribute("aria-pressed", String(chosen.has(g.id))); } }, portrait(g.traits, 44), h("span", null, g.name)); return b; }),
    h("button", { type: "button", onclick: async () => { const f = await pickFile(".json"); if (f) { legacy = await f.text(); toast(`${f.name} will provide the founders.`); } } }, icon("up", 18), "Original vault (generation_history.json)")));
  note(); show();
  return el;
}
