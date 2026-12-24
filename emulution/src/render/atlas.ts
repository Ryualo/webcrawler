// Scenery and food sprites for the 2D view, painted once into one texture at start-up. No image files.
import { DECOR } from "./shared.ts";
import { Rng } from "../engine/index.ts";

export const CELL = 128, GRID = 4;
export const FOOD_CELL = 12, MEAT_CELL = 13;

export function paintAtlas(): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = c.height = CELL * GRID;
  const g = c.getContext("2d")!, rng = new Rng(20);
  const at = (i: number, draw: () => void) => { g.save(); g.translate((i % GRID) * CELL + CELL / 2, Math.floor(i / GRID) * CELL + CELL / 2); draw(); g.restore(); };
  const dot = (x: number, y: number, r: number, fill: string | CanvasGradient) => { g.fillStyle = fill; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); };
  /** A crown of leaf clusters lit from the upper left. */
  const crown = (r: number, dark: string, mid: string, light: string, n: number, size: number) => {
    for (const [col, shift, spread, k] of [[dark, 3, 1, 1], [mid, -1, 0.86, 1], [light, -7, 0.6, 0.7]] as const)
      for (let i = 0; i < n * k; i++) { const a = rng.range(0, 6.28), d = Math.sqrt(rng.next()) * r * spread; dot(Math.cos(a) * d + shift, Math.sin(a) * d + shift, size * rng.range(0.7, 1.15) * k, col); }
  };
  const star = (points: number, r1: number, r2: number, col: string, turn = 0) => { g.fillStyle = col; g.beginPath(); for (let i = 0; i < points * 2; i++) { const a = turn + (i * Math.PI) / points, r = i % 2 ? r2 : r1; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); } g.closePath(); g.fill(); };
  const rock = (r: number, base: string, lit: string, n: number) => { for (const [s, col, off] of [[1, base, 2], [0.74, lit, -4]] as const) { g.fillStyle = col; g.beginPath(); for (let i = 0; i < n; i++) { const a = (i / n) * 6.28, q = r * s * rng.range(0.82, 1.08); g.lineTo(Math.cos(a) * q + off, Math.sin(a) * q * 0.86 + off); } g.closePath(); g.fill(); } };
  const blade = (a: number, len: number, w: number, col: string) => { g.save(); g.rotate(a); g.fillStyle = col; g.beginPath(); g.moveTo(0, -w); g.quadraticCurveTo(len * 0.5, -w * 1.6, len, 0); g.quadraticCurveTo(len * 0.5, w * 1.6, 0, w); g.fill(); g.restore(); };

  const paint: Record<(typeof DECOR)[number], () => void> = {
    broadleaf: () => crown(42, "#2f6b3c", "#4b8f45", "#86bb58", 46, 15),
    bush: () => crown(30, "#4d8440", "#73a84c", "#a9cb67", 24, 13),
    pine: () => { star(11, 56, 38, "#1f5545"); star(10, 43, 27, "#2f7257", 0.3); star(9, 28, 15, "#4d9170", 0.1); dot(-1, -1, 5, "#82b58d"); },
    snowpine: () => { star(11, 56, 38, "#3d6a6c"); star(10, 44, 27, "#c4dbe0", 0.3); star(9, 28, 15, "#f3f9fb", 0.1); },
    palm: () => { for (let i = 0; i < 9; i++) blade((i / 9) * 6.28, 56, 7, i % 2 ? "#4d9a50" : "#6fb552"); dot(0, 0, 7, "#8a6239"); dot(5, 4, 4, "#a97a45"); },
    cactus: () => { dot(0, 0, 25, "#3b7d58"); star(12, 25, 17, "#5aa070"); dot(27, 10, 13, "#3b7d58"); dot(-22, 17, 11, "#4a8d63"); dot(-3, -4, 7, "#f08a8c"); dot(-3, -4, 3, "#ffd57e"); },
    rock: () => rock(32, "#8a8478", "#b9b2a3", 9),
    boulder: () => { rock(46, "#6f6a66", "#a09a92", 11); g.translate(20, 16); rock(18, "#7b756f", "#aca69c", 8); },
    reed: () => { for (let i = 0; i < 16; i++) { const a = rng.range(0, 6.28); blade(a, rng.range(26, 50), 2.6, i % 3 ? "#7c9a4e" : "#a2b45c"); if (i % 4 === 0) dot(Math.cos(a) * 34, Math.sin(a) * 34, 4.5, "#7d5233"); } },
    deadtree: () => { g.strokeStyle = "#5a4640"; g.lineCap = "round"; for (let i = 0; i < 7; i++) { const a = i * 0.9 + 0.2, l = rng.range(28, 50); g.lineWidth = 6; g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.cos(a) * l * 0.6, Math.sin(a) * l * 0.6); g.stroke(); g.lineWidth = 3; for (const t of [-0.4, 0.4]) { g.beginPath(); g.moveTo(Math.cos(a) * l * 0.55, Math.sin(a) * l * 0.55); g.lineTo(Math.cos(a + t) * l, Math.sin(a + t) * l); g.stroke(); } } dot(0, 0, 7, "#7a6158"); },
    flower: () => { for (let k = 0; k < 7; k++) { const a = k * 0.9, d = 16 + 9 * (k % 3), x = Math.cos(a) * d, y = Math.sin(a) * d; g.save(); g.translate(x, y); for (let i = 0; i < 5; i++) dot(Math.cos(i * 1.257) * 7, Math.sin(i * 1.257) * 7, 5.4, k % 2 ? "#fff7ea" : "#f6c9d2"); dot(0, 0, 4.4, "#f0b23e"); g.restore(); } },
    fern: () => { for (let i = 0; i < 10; i++) blade(i * 0.63, 48, 6, i % 2 ? "#3f8450" : "#5fa35c"); dot(0, 0, 6, "#82bb68"); },
  };
  DECOR.forEach((name, i) => at(i, paint[name]));
  // food keeps the original's blue plant with petals around a round body
  at(FOOD_CELL, () => {
    for (let i = 0; i < 6; i++) blade(i * 1.047 + 0.5, 50, 9, "#4f9a5c");
    for (let i = 0; i < 6; i++) { g.save(); g.rotate(i * 1.047); g.fillStyle = "#3a78dc"; g.beginPath(); g.ellipse(26, 0, 21, 13, 0, 0, 7); g.fill(); g.fillStyle = "#6ea6f6"; g.beginPath(); g.ellipse(27, -3, 15, 7, 0, 0, 7); g.fill(); g.restore(); }
    dot(0, 0, 15, "#2f62c0"); dot(-3, -3, 11, "#9cc6ff"); dot(-5, -5, 5, "#eaf4ff");
  });
  at(MEAT_CELL, () => { crown(28, "#93424a", "#c4645f", "#e79a88", 12, 14); g.lineCap = "round"; g.strokeStyle = "#f7ead8"; g.lineWidth = 8; g.beginPath(); g.moveTo(-20, 14); g.lineTo(20, -10); g.stroke(); for (const [x, y] of [[-23, 10], [-18, 19], [23, -6], [18, -15]]) dot(x, y, 6, "#f7ead8"); });
  return c;
}
