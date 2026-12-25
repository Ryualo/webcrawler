import type { Gazetteer } from '@/data/geocoding';
import type { LonLat } from '@/core/types';
import type { MapStatus } from './types';

export interface Label {
  text: string;
  at: LonLat;
  kind: 'country' | 'city' | 'town';
}

/** Names worth considering for a view, most important first. Overlaps are resolved on screen. */
export function candidateLabels(g: Gazetteer, s: MapStatus, limit = 90): Label[] {
  const out: Label[] = [];
  const b = s.bbox;
  const inside = (lon: number, lat: number) => !b || (lon >= b[0] && lon <= b[2] && lat >= b[1] && lat <= b[3]);
  if (s.metresPerPixel > 1200) {
    const area = (c: Gazetteer['countries'][number]) => (c[3] - c[1]) * (c[4] - c[2]) * Math.cos((c[6] * Math.PI) / 180);
    const minimum = (s.metresPerPixel / 111_320) ** 2 * 5000;
    out.push(...g.countries.filter((c) => inside(c[5], c[6]) && area(c) > minimum).sort((x, y) => area(y) - area(x)).slice(0, 45).map((c): Label => ({ text: c[0], at: [c[5], c[6]], kind: 'country' })));
  }
  if (s.metresPerPixel < 9000 && s.metresPerPixel > 6) {
    const minPopulation = s.metresPerPixel > 4000 ? 4_000_000 : s.metresPerPixel > 1500 ? 1_000_000 : s.metresPerPixel > 500 ? 300_000 : 0;
    for (const c of g.cities) {
      if (c[4] < minPopulation || out.length >= limit) break; // sorted by population
      if (inside(c[2], c[3])) out.push({ text: c[0], at: [c[2], c[3]], kind: c[4] > 1_000_000 ? 'city' : 'town' });
    }
  }
  return out;
}

export interface Placed {
  label: Label;
  x: number;
  y: number;
}

/** Greedy placement: earlier labels win, later ones that would touch them are dropped. */
export function placeLabels(labels: Label[], project: (p: LonLat) => [number, number] | null, width: number, height: number, max = 48): Placed[] {
  const boxes: [number, number, number, number][] = [];
  const out: Placed[] = [];
  for (const label of labels) {
    if (out.length >= max) break;
    const p = project(label.at);
    if (!p || p[0] < 10 || p[1] < 10 || p[0] > width - 10 || p[1] > height - 10) continue;
    const w = label.text.length * (label.kind === 'country' ? 8.6 : 6.8) + 14;
    const box: [number, number, number, number] = [p[0] - w / 2, p[1] - 11, p[0] + w / 2, p[1] + 11];
    if (boxes.some((b) => b[0] < box[2] && b[2] > box[0] && b[1] < box[3] && b[3] > box[1])) continue;
    boxes.push(box);
    out.push({ label, x: p[0], y: p[1] });
  }
  return out;
}
