// Line charts and bar lists. One y-axis per chart; the exact numbers are in the tooltip and the table.
import { h, s, fill } from "./dom.ts";

export const GRAZER = "#1d9a8a", HUNTER = "#e0492f", OTHER = "#3567b5";
export interface Series { name: string; color: string; values: number[] }
interface Options { title: string; note?: string; series: Series[]; times: number[]; format?: (v: number) => string; min?: number; max?: number }

function ticks(lo: number, hi: number): number[] {
  const raw = (hi - lo) / 3, p = 10 ** Math.floor(Math.log10(raw || 1)), step = [1, 2, 2.5, 5, 10].map((k) => k * p).find((k) => k >= raw)!, out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) out.push(+v.toFixed(6));
  return out;
}
const when = (t: number) => (t >= 3600 ? `${Math.floor(t / 3600)}h ${Math.floor((t % 3600) / 60)}m` : `${Math.floor(t / 60)}m ${String(Math.floor(t % 60)).padStart(2, "0")}s`);

/** A chart that can be fed new data without losing the reader's place. */
export class LineChart {
  el = h("figure.chart");
  private o: Options | null = null;
  private plot = h("div.plot");
  private tip = h("div.tip", { hidden: true });
  private table = h("details.table", null, h("summary", null, "Show as table"), h("div"));
  private at = -1;
  constructor() {
    this.plot.tabIndex = 0;
    const move = (e: PointerEvent) => { const b = this.plot.getBoundingClientRect(); this.point(((e.clientX - b.left - 38) / (b.width - 48))); };
    this.plot.onpointermove = move; this.plot.onpointerdown = move;
    this.plot.onpointerleave = () => { this.at = -1; this.draw(); };
    this.plot.onblur = () => { this.at = -1; this.draw(); };
    this.plot.onkeydown = (e) => { const n = this.o?.times.length ?? 0; if (!n || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return; e.preventDefault(); this.at = Math.min(n - 1, Math.max(0, (this.at < 0 ? n - 1 : this.at) + (e.key === "ArrowLeft" ? -1 : 1))); this.draw(); };
    this.table.ontoggle = () => this.fillTable();
  }
  set(o: Options) {
    const n = o.times.length, k = Math.ceil(n / 260); // thin long records, always keeping the newest point
    if (k > 1) { const keep = (_: unknown, i: number) => (n - 1 - i) % k === 0; o = { ...o, times: o.times.filter(keep), series: o.series.map((q) => ({ ...q, values: q.values.filter(keep) })) }; }
    const fresh = !this.o || this.o.title !== o.title;
    this.o = o;
    if (fresh || !this.plot.isConnected) {
      fill(this.el, h("figcaption", null, h("strong", null, o.title), o.note && h("span", null, o.note)),
        o.series.length > 1 && h("div.legend", null, o.series.map((q) => h("span", null, h("i", { style: `background:${q.color}` }), q.name))), this.plot, this.table);
      this.plot.setAttribute("aria-label", `${o.title}. Use the left and right arrow keys to read values.`);
    }
    this.draw();
    if (this.table.open) this.fillTable();
  }
  private point(u: number) { const n = this.o?.times.length ?? 0; if (n) { this.at = Math.round(Math.min(1, Math.max(0, u)) * (n - 1)); this.draw(); } }
  private draw() {
    const o = this.o;
    if (!o) return;
    const n = o.times.length, W = Math.max(220, this.plot.clientWidth || 320), H = 118, L = 38, Rr = 10, T = 8, B = 18, fmt = o.format ?? ((v) => String(Math.round(v)));
    this.table.hidden = n < 3;
    if (n < 3) { fill(this.plot, h("p.empty", null, "Recording. The first points appear within half a minute of world time.")); return; }
    const all = o.series.flatMap((q) => q.values), lo = o.min ?? Math.min(...all), hi = Math.max(o.max ?? -Infinity, ...all, lo + 1e-3), top = o.max ?? lo + (hi - lo) * 1.08;
    const X = (i: number) => L + (i / (n - 1)) * (W - L - Rr), Y = (v: number) => T + (1 - (v - lo) / (top - lo)) * (H - T - B);
    const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, "aria-hidden": "true" });
    for (const t of ticks(lo, top)) svg.append(s("line", { x1: L, x2: W - Rr, y1: Y(t), y2: Y(t), class: "grid" }), s("text", { x: L - 6, y: Y(t) + 3.5, "text-anchor": "end" }, fmt(t)));
    for (const [i, a] of [[0, "start"], [n - 1, "end"]] as const) svg.append(s("text", { x: X(i), y: H - 4, "text-anchor": a }, when(o.times[i])));
    for (const q of o.series) {
      const d = q.values.map((v, i) => `${i ? "L" : "M"}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join("");
      if (o.series.length === 1) svg.append(s("path", { d: `${d}L${X(n - 1)} ${H - B}L${L} ${H - B}Z`, fill: q.color, opacity: 0.1 }));
      svg.append(s("path", { d, fill: "none", stroke: q.color, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }), s("circle", { cx: X(n - 1), cy: Y(q.values[n - 1]), r: 4, fill: q.color, class: "ring" }));
    }
    this.tip.hidden = this.at < 0;
    if (this.at >= 0) {
      const i = Math.min(this.at, n - 1), x = X(i);
      svg.append(s("line", { x1: x, x2: x, y1: T, y2: H - B, class: "cross" }), ...o.series.map((q) => s("circle", { cx: x, cy: Y(q.values[i]), r: 4, fill: q.color, class: "ring" })));
      fill(this.tip, h("b", null, when(o.times[i])), o.series.map((q) => h("span", null, h("i", { style: `background:${q.color}` }), `${q.name} `, h("b", null, fmt(q.values[i])))));
      this.tip.style.cssText = x > W / 2 ? `right:${W - x + 10}px` : `left:${x + 10}px`;
    }
    this.plot.replaceChildren(svg, this.tip);
  }
  private fillTable() {
    const o = this.o;
    if (!o || !this.table.open) return;
    const n = o.times.length, k = Math.max(1, Math.floor(n / 12)), rows = o.times.map((_, i) => i).filter((i) => (n - 1 - i) % k === 0).reverse(), fmt = o.format ?? ((v: number) => String(Math.round(v)));
    fill(this.table.lastElementChild!, h("table", null, h("thead", null, h("tr", null, h("th", null, "World time"), o.series.map((q) => h("th", null, q.name)))), h("tbody", null, rows.map((i) => h("tr", null, h("td", null, when(o.times[i])), o.series.map((q) => h("td", null, fmt(q.values[i]))))))));
  }
}

export function bars(rows: { name: string; value: number; max: number; text?: string; color?: string; hint?: string }[]): HTMLElement {
  return h("div.bars", null, rows.map((r) => h("div.bar", { title: r.hint ?? "" }, h("span", null, r.name), h("div.track", null, h("i", { style: `width:${Math.max(0, Math.min(100, (r.value / r.max) * 100))}%;${r.color ? `background:${r.color}` : ""}` })), h("b", null, r.text ?? String(Math.round(r.value))))));
}
