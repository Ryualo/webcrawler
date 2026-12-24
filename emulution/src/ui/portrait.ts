// Draws an organism's genes as a still picture: the same body plan as the shaders, for lists and the inspector.
import { T } from "../engine/index.ts";
import { skinColor } from "../render/shared.ts";
import { h } from "./dom.ts";

export function portrait(traits: ArrayLike<number>, px = 48, seed = 0.4): HTMLCanvasElement {
  const d = Math.min(2, devicePixelRatio || 1), cv = h("canvas.portrait", { width: px * d, height: px * d, style: `width:${px}px;height:${px}px`, "aria-hidden": "true" }), c = cv.getContext("2d")!, g = (n: keyof typeof T) => traits[T[n]] / 255;
  const el = Math.sqrt(1 + 0.55 * g("elongation")), reach = 1.5 + 0.35 * Math.max(g("flagella") > 0.22 ? g("flagella") : 0, g("feelers") > 0.22 ? g("feelers") : 0) + 0.2 * g("spikes"), r = (px * d) / 2 / reach * (0.72 + 0.28 * g("size"));
  const skin = skinColor(traits[T.hue], traits[T.tone]), dark = `color-mix(in oklab, ${skin} 55%, #0d1a18)`, pale = `color-mix(in oklab, ${skin} 50%, #fffaeb)`;
  c.translate((px * d) / 2, (px * d) / 2); c.rotate(-0.55); c.scale(r, r); c.lineCap = "round"; c.lineJoin = "round";
  const lobes = 2 + Math.floor(g("lobes") * 6.99), amp = 0.03 + 0.13 * Math.max(0, (g("lobes") - 0.25) / 0.75);
  const rim = (a: number) => 1 + amp * Math.cos(a * lobes + seed * 6.28) + 0.03 * Math.sin(a * 2 + seed * 40);
  const body = (k: number, spikes = false) => { c.beginPath(); for (let i = 0; i <= 120; i++) { const a = (i / 120) * 6.28319, n = 11 + Math.floor(g("spikes") * 8), saw = Math.abs(((a / 6.28319) * n) % 1 - 0.5) * 2, q = rim(a) * k + (spikes ? (0.06 + 0.42 * g("spikes")) * Math.max(0, (saw - 0.35) / 0.65) : 0); c.lineTo(Math.cos(a) * q * el, (Math.sin(a) * q) / el); } c.closePath(); };
  if (g("flagella") > 0.22) { const L = 0.5 + 1.1 * g("flagella"); c.strokeStyle = dark; c.lineWidth = 0.17; c.beginPath(); for (let i = 0; i <= 20; i++) { const k = i / 20; c.lineTo(-0.8 * el - k * L, 0.28 * k * Math.sin(k * 7 + seed * 9)); } c.stroke(); }
  if (g("feelers") > 0.22) for (const q of [-1, 1]) { const L = 0.4 + 0.8 * g("feelers"); c.strokeStyle = dark; c.lineWidth = 0.09; c.beginPath(); c.moveTo(0.72 * el, (0.34 * q) / el); c.quadraticCurveTo(0.72 * el + L * 0.6, q * (0.34 + 0.15 * L), 0.72 * el + L * 0.9, q * (0.34 + 0.5 * L)); c.stroke(); c.fillStyle = pale; c.beginPath(); c.arc(0.72 * el + L * 0.9, q * (0.34 + 0.5 * L), 0.11, 0, 7); c.fill(); }
  if (g("spikes") > 0.2) { body(1, true); c.fillStyle = `color-mix(in oklab, ${skin} 40%, #f4e8cf)`; c.fill(); c.lineWidth = 0.03; c.strokeStyle = dark; c.stroke(); }
  body(1); c.fillStyle = dark; c.fill();
  body(0.94); c.fillStyle = pale; c.fill();
  body(0.94 - 0.17 * g("membrane") - 0.05); const grad = c.createRadialGradient(0.2, 0.2, 0.1, 0, 0, 1.2); grad.addColorStop(0, pale); grad.addColorStop(0.7, skin); c.fillStyle = grad; c.fill();
  c.save(); c.clip();
  const kind = Math.floor(g("pattern") * 4), sc = 2.5 + 5.5 * g("patternScale");
  c.fillStyle = c.strokeStyle = g("tone") > 0.5 ? dark : pale; c.globalAlpha = 0.55;
  if (kind === 1) for (let i = 0; i < 40; i++) { const x = Math.sin(i * 12.9 + seed) * 1.1, y = Math.sin(i * 7.3 + seed * 3) * 1; c.beginPath(); c.arc(x, y, 0.5 / sc + 0.03, 0, 7); c.fill(); }
  if (kind === 2) { c.lineWidth = 0.9 / sc; for (let x = -1.4; x < 1.4; x += 3.7 / sc) { c.beginPath(); c.moveTo(x, -1.2); c.quadraticCurveTo(x + 0.2, 0, x, 1.2); c.stroke(); } }
  if (kind === 3) { c.lineWidth = 0.7 / sc; for (let q = 0.3; q < 1.3; q += 3.1 / sc) { c.beginPath(); c.arc(0, 0, q, 0, 7); c.stroke(); } }
  c.globalAlpha = 0.5; c.fillStyle = dark; c.beginPath(); c.arc(-0.28, 0.02, 0.27, 0, 7); c.fill(); c.globalAlpha = 1;
  c.restore();
  for (const q of [-1, 1]) { const x = 0.52 * el, y = (0.36 * q) / el; c.fillStyle = "#fdfdf5"; c.beginPath(); c.arc(x, y, 0.21, 0, 7); c.fill(); c.fillStyle = "#121a1e"; c.beginPath(); c.arc(x + 0.06, y, 0.125, 0, 7); c.fill(); }
  return cv;
}
