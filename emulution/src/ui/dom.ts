// A few lines instead of a framework. Text is always set as text, never as markup: names and files come from other people.
type Child = Node | string | number | null | undefined | false | Child[];
type Props = Record<string, unknown>;

export function h<K extends keyof HTMLElementTagNameMap = "div">(spec: K | `${K}.${string}`, props?: Props | null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const [tag, ...cls] = spec.split("."), el = document.createElement(tag) as HTMLElement;
  if (cls.length) el.className = cls.join(" ");
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "style") el.style.cssText = String(v);
    else if (k === "class") el.classList.add(...String(v).split(" ").filter(Boolean));
    else if (k in el && !k.includes("-") && k !== "list") (el as any)[k] = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  add(el, children);
  return el as HTMLElementTagNameMap[K];
}
export function add(el: Element, children: Child[]) { for (const c of children) if (Array.isArray(c)) add(el, c); else if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c)); }
export function fill(el: Element, ...children: Child[]) { el.replaceChildren(); add(el, children); }

const SVG = "http://www.w3.org/2000/svg";
export function s(tag: string, attrs: Record<string, string | number> = {}, ...children: (Node | string)[]): SVGElement {
  const el = document.createElementNS(SVG, tag) as SVGElement;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  el.append(...children);
  return el;
}

const PATHS: Record<string, string> = {
  menu: "M4 7h16M4 12h16M4 17h16", close: "M6 6l12 12M18 6L6 18", pause: "M9 5v14M15 5v14", play: "M8 5l11 7-11 7z", plus: "M12 5v14M5 12h14", minus: "M5 12h14",
  chart: "M4 19V5M4 19h16M7 15l4-5 3 3 5-7", species: "M7 9a3 3 0 1 0 .01 0M16.500 6a2.500 2.500 0 1 0 .01 0M15.500 14.500a3.500 3.500 0 1 0 .01 0M9.500 11l3.500 5M9.700 10.500l5-3",
  genes: "M8 3c0 6 8 6 8 12v6M16 3c0 6-8 6-8 12v6M9 6h6M9 18h6M10.500 12h3", scroll: "M6 4h12v16H6zM9 8h6M9 12h6M9 16h3", globe: "M12 3a9 9 0 1 0 .01 0M3 12h18M12 3c-5 5-5 13 0 18M12 3c5 5 5 13 0 18",
  gear: "M12 9a3 3 0 1 0 .01 0M12 3v3M12 18v3M3 12h3M18 12h3M5.600 5.600l2.100 2.100M16.300 16.300l2.100 2.100M5.600 18.400l2.100-2.100M16.300 7.700l2.100-2.100",
  pointer: "M6 4l12 7-5 1.500L10.500 18z", feed: "M12 20v-8M12 12c0-4 3-6 7-6 0 4-3 6-7 6zM12 15c0-3-2.500-5-6-5 0 3 2.500 5 6 5z", raise: "M3 19h18M6 19l5-9 3 5 2-3 3 7M12 7V2M9.500 4.500L12 2l2.500 2.500",
  lower: "M3 9c3 0 3 8 9 8s6-8 9-8M12 2v7M9.500 6.500L12 9l2.500-2.500", bloom: "M12 10a2 2 0 1 0 .01 0M12 8c-3-6 3-6 0 0zM12 16c-3 6 3 6 0 0zM8 12c-6-3-6 3 0 0zM16 12c6-3 6 3 0 0z", hazard: "M13 2L5 14h6l-1 8 9-13h-6z",
  release: "M12 4c4 0 7 3 7 7.500S16 20 12 20s-7-4-7-8.500S8 4 12 4zM12 9v6M9 12h6", save: "M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6", down: "M12 4v11M7 11l5 5 5-5M5 20h14", up: "M12 16V5M7 9l5-5 5 5M5 20h14",
  trash: "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13", eye: "M2 12c5-7 15-7 20 0-5 7-15 7-20 0zM12 9.500a2.500 2.500 0 1 0 .01 0", copy: "M9 9h11v11H9zM5 15H4V4h11v1", fit: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5", dice: "M5 5h14v14H5zM9 9h.01M15 15h.01M12 12h.01M15 9h.01M9 15h.01",
  tools: "M14 6l4 4M4 20l9-9M12 5l3-2 6 6-2 3z", layers: "M12 3l9 5-9 5-9-5zM3 13l9 5 9-5", cloud: "M7 18a4 4 0 0 1 0-8 5.500 5.500 0 0 1 10.500 1A3.500 3.500 0 0 1 17.500 18z", check: "M5 12l5 5 9-11", edit: "M4 20l1-4L16 5l3 3L8 19zM14 7l3 3", star: "M12 4l2.400 5.200 5.600.600-4.200 3.800 1.200 5.600L12 16.300 7 19.200l1.200-5.600L4 9.800l5.600-.600z",
};
export function icon(name: string, size = 20): SVGElement { return s("svg", { viewBox: "0 0 24 24", width: size, height: size, fill: "none", stroke: "currentColor", "stroke-width": 1.9, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }, s("path", { d: PATHS[name] ?? "" })); }

export const num = (v: number) => (v >= 10_000 ? `${(v / 1000).toFixed(v >= 100_000 ? 0 : 1)}K` : Math.round(v).toLocaleString("en"));
export const clock = (t: number) => (t < 3600 ? `${Math.floor(t / 60)} min` : `${Math.floor(t / 3600)} h ${Math.floor((t % 3600) / 60)} min`);
export const words = (s: string) => { const t = s.toLowerCase().replaceAll("_", " "); return t[0].toUpperCase() + t.slice(1); };
export const ago = (ms: number) => { const m = (Date.now() - ms) / 60000; return m < 1 ? "just now" : m < 60 ? `${Math.floor(m)} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : new Date(ms).toLocaleDateString(); };
export const size = (b: number) => (b < 1e6 ? `${Math.max(1, Math.round(b / 1e3))} KB` : `${(b / 1e6).toFixed(1)} MB`);

let toaster: HTMLElement | null = null;
export function toast(text: string, action?: { label: string; run: () => void }, ms = 5000) {
  toaster ??= document.body.appendChild(h("div.toasts", { role: "status", "aria-live": "polite" }));
  const t = h("div.toast", null, h("span", null, text), action && h("button", { onclick: () => { action.run(); t.remove(); } }, action.label));
  toaster.append(t);
  while (toaster.children.length > 3) toaster.firstChild!.remove();
  setTimeout(() => t.remove(), ms);
}

/** A question in the page's own style. Resolves to the text (or "ok"), or null when dismissed. */
export function ask(o: { title: string; text?: string; ok: string; danger?: boolean; value?: string; multiline?: boolean }): Promise<string | null> {
  return new Promise((done) => {
    const field = o.value === undefined ? null : o.multiline ? h("textarea", { value: o.value, rows: 5, "aria-label": o.title }) : h("input", { value: o.value, maxLength: 60, "aria-label": o.title });
    const d = h("dialog.ask", null, h("form", { method: "dialog", onsubmit: () => { d.returnValue = "ok"; } }, h("h2", null, o.title), o.text && h("p", null, o.text), field,
      h("div.row.end", null, h("button.quiet", { type: "button", onclick: () => d.close("") }, "Cancel"), h("button", { class: o.danger ? "danger" : "primary", type: "submit" }, o.ok))));
    d.onclose = () => { d.remove(); done(d.returnValue === "ok" ? (field ? field.value : "ok") : null); };
    document.body.append(d);
    d.showModal();
    (field as HTMLInputElement | null)?.select();
  });
}
