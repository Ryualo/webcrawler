// The left-hand panels. Each has build() when opened and update() when new statistics arrive.
import { ACHIEVEMENTS, TRAITS, drift, type HistoryPoint, type SimEvent } from "../engine/index.ts";
import type { Stats } from "../host/protocol.ts";
import type { App } from "../app.ts";
import { ago, ask, clock, fill, h, icon, num, size, toast, words } from "./dom.ts";
import { GRAZER, HUNTER, LineChart, OTHER, bars } from "./charts.ts";
import { portrait } from "./portrait.ts";
import { TRAIT_INFO } from "./inspector.ts";
import { makeKey, validKey, Vault } from "../persist/vault.ts";
import { setting, settings, type Settings } from "../settings.ts";
import type { Quality } from "../render/shared.ts";

export interface Panel { id: string; title: string; icon: string; build(body: HTMLElement): void; update?(s: Stats): void }
const HEALTH = { thriving: "Thriving", steady: "Steady", strained: "Under strain", critical: "Close to collapse" };

export function evolutionPanel(app: App): Panel {
  let charts: LineChart[] = [], trait = "size", summary: HTMLElement, moved: HTMLElement, people: HTMLElement, goals: HTMLElement, pick: HTMLSelectElement;
  const draw = () => {
    const H: HistoryPoint[] = app.history, t = H.map((p) => p.t), k = TRAITS.indexOf(trait as any), pct = (v: number) => `${Math.round(v * 100)}%`;
    const gap = (list: number[]) => { let last = list.find((v) => v > 0) ?? 0; return list.map((v) => (v > 0 ? (last = v) : last)); }; // a trait has no value while its group is extinct: hold the last one
    charts[0].set({ title: "Population", times: t, min: 0, series: [{ name: "Grazers", color: GRAZER, values: H.map((p) => p.prey) }, { name: "Hunters", color: HUNTER, values: H.map((p) => p.predators) }] });
    charts[1].set({ title: "Food on the ground", note: "plants and carrion", times: t, min: 0, series: [{ name: "Items", color: OTHER, values: H.map((p) => p.plants) }] });
    charts[2].set({ title: "Genetic diversity", note: "average distance between two random genomes", times: t, min: 0, format: pct, series: [{ name: "Diversity", color: OTHER, values: H.map((p) => p.diversity) }] });
    charts[3].set({ title: "Foraging efficiency", note: "food energy found per 100 steps travelled", times: t, min: 0, format: (v) => v.toFixed(1), series: [{ name: "Efficiency", color: OTHER, values: H.map((p) => p.foraging) }] });
    charts[4].set({ title: "Average trait", note: TRAIT_INFO[trait][1], times: t, min: 0, max: 100, series: [{ name: "Grazers", color: GRAZER, values: gap(H.map((p) => (p.traits.prey[k] / 255) * 100)) }, { name: "Hunters", color: HUNTER, values: gap(H.map((p) => (p.traits.predators[k] / 255) * 100)) }] });
  };
  return {
    id: "evolution", title: "Evolution", icon: "chart",
    build(body) {
      charts = Array.from({ length: 5 }, () => new LineChart());
      summary = h("section.summary"); moved = h("div.chips"); people = h("div"); goals = h("ul.goals");
      pick = h("select", { "aria-label": "Trait", value: trait, onchange: () => { trait = pick.value; draw(); } }, TRAITS.map((t) => h("option", { value: t, selected: t === trait }, TRAIT_INFO[t][0])));
      fill(body, summary, charts[0].el, h("div.row", null, h("label.inline", null, "Trait to plot", pick)), charts[4].el, h("h3", null, "Moved furthest since the start"), moved, charts[2].el, charts[3].el, charts[1].el, h("h3", null, "Personalities"), people, h("h3", null, "Milestones"), goals);
      this.update!(app.stats!);
    },
    update(s) {
      if (!s) return;
      fill(summary, h("p.lead", { class: s.health }, HEALTH[s.health]), h("ul", null, s.insights.map((x) => h("li", null, x))));
      const d = drift(app.history).slice(0, 6);
      fill(moved, d.length ? d.map((x) => h("button.chip", { onclick: () => { trait = pick.value = x.trait; draw(); charts[4].el.scrollIntoView({ block: "nearest" }); } }, `${x.kind}: ${TRAIT_INFO[x.trait][0].toLowerCase()} ${x.up ? "+" : "−"}${Math.round((Math.abs(x.change) / 255) * 100)}`)) : h("p.note", null, "Nothing has moved much yet."));
      const top = Math.max(1, ...s.personalities.map((p) => p[1]));
      fill(people, bars(s.personalities.slice(0, 12).map(([n, c, pred]) => ({ name: words(n), value: c, max: top, color: pred ? HUNTER : GRAZER, hint: pred ? "Hunter" : "Grazer" }))));
      fill(goals, ACHIEVEMENTS.map((a) => { const got = s.achievements.includes(a.id); return h("li", { class: got ? "got" : "" }, icon(got ? "check" : "star", 18), h("div", null, h("b", null, a.name), h("span", null, a.text))); }));
      draw();
    },
  };
}

export function speciesPanel(app: App): Panel {
  let list: HTMLElement, head: HTMLElement, only: "all" | "grazers" | "hunters" = "all", key = "";
  return {
    id: "species", title: "Species", icon: "species",
    build(body) {
      list = h("div.cards"); head = h("p.note"); key = "";
      const seg = segmented("Show", [["all", "All"], ["grazers", "Grazers"], ["hunters", "Hunters"]], only, (v) => { only = v; key = ""; this.update!(app.stats!); });
      fill(body, head, seg, list);
      this.update!(app.stats!);
    },
    update(s) {
      if (!s) return;
      head.textContent = `${s.species} species alive. A new one is recorded when a family drifts far enough from its founders.`;
      const rows = s.topSpecies.filter((q) => only === "all" || q.predator === (only === "hunters")), k = rows.map((q) => q.id).join();
      if (k !== key) { key = k; fill(list, rows.map((q) => h("button.card", { "data-id": q.id, onclick: () => void app.findSpecies(q.id) }, portrait(q.traits, 48, (q.id * 0.37) % 1), h("div", null, h("b", null, q.name), h("span")), h("strong")))); }
      rows.forEach((q, i) => { const c = list.children[i]; c.querySelector("span")!.textContent = `${q.predator ? "Hunter" : "Grazer"}, ${clock(s.time - q.born)} old, peak ${q.peak}`; c.querySelector("strong")!.textContent = String(q.count); });
    },
  };
}

export function genesPanel(app: App): Panel {
  let bank: HTMLElement, mine: HTMLElement, key = "";
  const row = (g: { name: string; traits: number[]; predator: boolean; line: string }, ...buttons: HTMLElement[]) => h("div.card", null, portrait(g.traits, 48, g.traits[8] / 255), h("div", null, h("b", null, g.name), h("span", null, g.line)), h("div.acts", null, buttons));
  const act = (name: string, label: string, run: () => void) => h("button.icon", { title: label, "aria-label": label, onclick: run }, icon(name, 18));
  const refresh = async () => {
    const genes = await app.store.genes();
    fill(mine, genes.length ? genes.map((g) => row({ ...g, line: g.note }, act("release", `Release ${g.name} into this world`, () => app.startRelease(g.text, g.name)), act("down", `Export ${g.name}`, () => void app.exportText(g.name, g.text)), act("trash", `Delete ${g.name}`, async () => { await app.store.deleteGene(g.id); await refresh(); toast(`${g.name} removed from your collection.`, { label: "Undo", run: () => void app.store.saveGene(g).then(refresh) }); }))) : h("p.note", null, "Empty so far. Tap an organism and choose Keep, or import a .gene file."));
  };
  return {
    id: "genes", title: "Gene bank", icon: "genes",
    build(body) {
      bank = h("div.cards"); mine = h("div.cards"); key = "";
      fill(body, h("h3", null, "Your collection"), h("p.note", null, "Kept in this browser. Use them in any world, or as the founders of a new one."), mine, h("div.row", null, h("button", { onclick: async () => { await app.importFile(".gene,.json"); await refresh(); } }, icon("up", 18), "Import .gene")),
        h("h3", null, "Best of this world"), h("p.note", null, "Ranked by offspring, food, kills and age. If a whole kind dies out, half of the next founders come from here."), bank);
      void refresh();
      this.update!(app.stats!);
    },
    update(s) {
      if (!s) return;
      const k = s.bank.map((b) => `${b.species}${Math.round(b.score)}`).join();
      if (k === key) return;
      key = k;
      fill(bank, s.bank.length ? s.bank.slice(0, 24).map((b) => row({ name: b.species, traits: b.traits, predator: b.predator, line: `${b.predator ? "Hunter" : "Grazer"}, generation ${b.generation}, ${b.offspring} offspring` },
        act("star", `Keep ${b.species}`, async () => { await app.keepGene({ type: "bankGene", index: b.index }); await refresh(); }), act("release", `Release ${b.species}`, async () => { const g = await app.gene({ type: "bankGene", index: b.index }); if (g) app.startRelease(g.text, g.name); }), act("down", `Export ${b.species}`, async () => { const g = await app.gene({ type: "bankGene", index: b.index }); if (g) await app.exportText(g.name, g.text); }))) : h("p.note", null, "Fills up as organisms breed and die."));
    },
  };
}

export function chroniclePanel(app: App): Panel {
  let list: HTMLElement, n = -1;
  const line = (e: SimEvent) => h("li", { class: `w${e.importance}` }, h("time", null, clock(e.t)), e.x || e.y ? h("button.link", { onclick: () => app.stage!.goTo(e.x, e.y, Math.max(1.4, app.stage!.goal.zoom)) }, e.text) : h("span", null, e.text));
  return {
    id: "chronicle", title: "Chronicle", icon: "scroll",
    build(body) { n = -1; list = h("ol.chronicle"); fill(body, list); this.update!(app.stats!); },
    update() { if (app.eventCount === n) return; n = app.eventCount; fill(list, app.events.length ? [...app.events].reverse().slice(0, 150).map(line) : h("p.note", null, "Nothing has happened yet.")); },
  };
}

export function segmented<V extends string>(label: string, options: [V, string][], value: V, pick: (v: V) => void): HTMLElement {
  const g = h("div.segmented", { role: "group", "aria-label": label });
  for (const [v, t] of options) g.append(h("button", { type: "button", "aria-pressed": String(v === value), onclick: () => { g.querySelectorAll("button").forEach((b, i) => b.setAttribute("aria-pressed", String(options[i][0] === v))); pick(v); } }, t));
  return g;
}
const check = (label: string, note: string, value: boolean, set: (v: boolean) => void) => h("label.check", null, h("input", { type: "checkbox", checked: value, onchange: (e: Event) => set((e.target as HTMLInputElement).checked) }), h("span", null, h("b", null, label), note && h("small", null, note)));

export function worldsPanel(app: App): Panel {
  return {
    id: "worlds", title: "Worlds", icon: "globe",
    build(body) {
      const list = h("div.cards"), note = h("p.note");
      const draw = async () => {
        const saves = await app.store.worlds(), used = await app.store.usage();
        note.textContent = !app.store.durable ? "This browser does not allow storage here. Saves last until the page closes, so export worlds you care about." : used ? `Stored in this browser, using ${size(used)}.` : "Stored in this browser.";
        fill(list, saves.length ? saves.map((w) => h("div.card.world", null, h("button.open", { onclick: () => void app.loadWorld(w.id) }, h("b", null, w.name), h("span", null, `${clock(w.info.time)}, generation ${w.info.generation}, ${w.info.prey + w.info.predators} alive`), h("span", null, `Saved ${ago(w.updated)}`)),
          h("div.acts", null,
            h("button.icon", { title: "Rename", "aria-label": `Rename ${w.name}`, onclick: async () => { const v = await ask({ title: "Rename world", ok: "Rename", value: w.name }); if (v?.trim()) { await app.rename(w.id, v.trim()); await draw(); } } }, icon("edit", 18)),
            h("button.icon", { title: "Export .emulution", "aria-label": `Export ${w.name}`, onclick: () => void app.exportWorld(w.id, w.name) }, icon("down", 18)),
            h("button.icon", { title: "Delete", "aria-label": `Delete ${w.name}`, onclick: async () => { if (await ask({ title: `Delete ${w.name}?`, text: "This removes the world and its backup from this browser. Exported files are not affected.", ok: "Delete world", danger: true })) { await app.deleteWorld(w.id); await draw(); } } }, icon("trash", 18))))) : h("p.note", null, "No saved worlds yet."));
      };
      fill(body, h("div.row.wrap", null, app.playing && h("button.primary", { onclick: async () => { await app.save(false); await draw(); } }, icon("save", 18), "Save now"), h("button", { onclick: () => app.showCreate() }, icon("plus", 18), "New world"), h("button", { onclick: () => void app.importFile(".emulution,.gene,.json") }, icon("up", 18), "Import file")), note, list, vaultSection(app, draw));
      void draw();
    },
  };
}

function vaultSection(app: App, changed: () => Promise<void>): HTMLElement {
  const el = h("section.vault");
  const draw = async () => {
    fill(el, h("h3", null, "Cloud vault"), h("p.note", null, "Checking..."));
    if (!(await Vault.available())) { fill(el, h("h3", null, "Cloud vault"), h("p.note", null, "Not available on this copy of Emulution. Everything works without it: worlds stay in this browser, and you can move them as files.")); return; }
    if (!validKey(settings.vaultKey)) {
      const input = h("input", { placeholder: "XXXXX-XXXXX-XXXXX-XXXXX-XXXXX", "aria-label": "Vault key", autocomplete: "off", spellcheck: false });
      fill(el, h("h3", null, "Cloud vault"), h("p.note", null, "Copy worlds between devices without signing up. You get a key instead of a password. Worlds are encrypted before they leave this browser, so if the key is lost they cannot be recovered."),
        h("div.row", null, h("button", { onclick: () => { setting("vaultKey", makeKey()); void draw(); } }, icon("cloud", 18), "Create a vault")),
        h("form.row", { onsubmit: (e: Event) => { e.preventDefault(); if (validKey(input.value)) { setting("vaultKey", input.value.trim()); void draw(); } else toast("That is not a vault key. It has 25 letters and digits."); } }, input, h("button", { type: "submit" }, "Use key")));
      return;
    }
    fill(el, h("h3", null, "Cloud vault"), h("p.note", null, "Your key. Write it down: it opens this vault on any device."), h("div.row", null, h("code", null, settings.vaultKey), h("button.icon", { "aria-label": "Copy key", onclick: () => void navigator.clipboard.writeText(settings.vaultKey).then(() => toast("Key copied."), () => toast("Copying is blocked here. Select the key instead.")) }, icon("copy", 18))),
      h("div.row.wrap", null, h("button.primary", { onclick: async (e: Event) => { const b = e.currentTarget as HTMLButtonElement; b.disabled = true; try { const r = await app.syncVault(); toast(`Vault in step: ${r.up} sent, ${r.down} received.`); await changed(); } catch (x) { toast((x as Error).message); } b.disabled = false; } }, icon("cloud", 18), "Sync now"), h("button.quiet", { onclick: () => { setting("vaultKey", ""); setting("vaultAuto", false); void draw(); } }, "Forget key here")),
      check("Sync after each save", "", settings.vaultAuto, (v) => setting("vaultAuto", v)));
  };
  void draw();
  return el;
}

export function settingsPanel(app: App): Panel {
  let perf: HTMLElement | null = null;
  return {
    id: "settings", title: "Settings", icon: "gear",
    build(body) {
      const st = app.stage!, measured = h("p.note"), say = () => { measured.textContent = settings.recommended ? `Recommended for this device: ${words(settings.recommended)}. ${settings.measured}` : "Not measured yet."; };
      const test = h("button", { onclick: async () => { test.disabled = true; test.textContent = "Measuring..."; await app.measure(); test.disabled = false; test.textContent = "Test this device"; say(); } }, "Test this device");
      perf = h("dl.facts"); say();
      fill(body, h("h3", null, "Graphics"), segmented<Settings["quality"]>("Quality", [["auto", "Auto"], ["low", "Low"], ["medium", "Medium"], ["high", "High"]], settings.quality, (v) => { setting("quality", v); app.applyQuality(); say(); }), measured, h("div.row", null, test),
        check("Adapt resolution", "Draws fewer pixels when frames run late. The simulation is never affected.", settings.adaptive, (v) => { setting("adaptive", v); st.adaptive = v; }),
        h("h3", null, "Camera"), segmented<Settings["view"]>("View", [["auto", "2D, then 3D up close"], ["flat", "Always 2D"], ["deep", "Always 3D"]], settings.view, (v) => { setting("view", v); st.setView(v); app.syncView(); }),
        check("Name labels", "", settings.labels, (v) => { setting("labels", v); st.labels = v; }),
        h("h3", null, "Saving"), check("Autosave", "Every 90 seconds and when you leave the page.", settings.autosave, (v) => setting("autosave", v)),
        h("h3", null, "Right now"), perf,
        h("h3", null, "Keys"), h("dl.keys", null, [["Space", "Pause"], ["1 to 5", "Speed"], ["W A S D", "Move"], ["+ and −", "Zoom"], ["Q and E", "Turn in 3D"], ["V", "2D or 3D"], ["F", "Follow"], ["H", "Hide the interface"], ["Esc", "Close or deselect"]].map(([k, v]) => h("div", null, h("dt", null, h("kbd", null, k)), h("dd", null, v)))));
      this.update!(app.stats!);
    },
    update(s) {
      const st = app.stage!;
      if (!perf || !s) return;
      const f = (k: string, v: string) => h("div", null, h("dt", null, k), h("dd", null, v));
      fill(perf, f("Frame rate", `${Math.round(1000 / st.stats.frame)} fps`), f("Quality", `${words(st.quality)}${st.scale < 1 ? `, ${Math.round(st.scale * 100)}% resolution` : ""}`), f("World step", `${s.stepMs.toFixed(2)} ms`), f("World speed", `${s.achieved.toFixed(1)}×`), f("Runs in", app.client.threaded ? "Its own thread" : "The page"), f("Alive", `${num(s.prey + s.predators)} of ${s.capacity}`));
    },
  };
}
export type { Quality };
