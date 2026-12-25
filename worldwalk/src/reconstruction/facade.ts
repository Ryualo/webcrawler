import type { BuildingSpec, FloorSpec } from './spec';

export interface Opening {
  kind: 'window' | 'door';
  /** Centre along the edge, metres from its start. */
  offset: number;
  width: number;
  /** Above the floor. */
  sill: number;
  height: number;
}

const CORNER = 0.55;

/** Evenly spaced windows on one wall of one floor, plus the entrance if it is there. */
export function openingsOn(spec: BuildingSpec, floor: FloorSpec, edgeIndex: number): Opening[] {
  const edge = spec.edges[edgeIndex];
  const out: Opening[] = [];
  if (floor.index === 0) {
    for (const e of spec.entrances) {
      if (e.edge === edgeIndex) out.push({ kind: 'door', offset: e.offset, width: e.width, sill: 0, height: Math.min(e.height, floor.height - 0.4) });
    }
  }
  if (floor.elevation + 0.5 < edge.coveredTo) return out;
  const { module, width, sill, height } = spec.windows;
  const free = edge.length - 2 * CORNER;
  const count = Math.floor((free + (module - width)) / module);
  if (count < 1) return out;
  const low = Math.min(sill, floor.height * 0.55);
  const tall = Math.min(height, floor.height - low - 0.5);
  if (tall < 0.4) return out;
  const start = (edge.length - (count - 1) * module) / 2;
  for (let i = 0; i < count; i++) {
    const offset = start + i * module;
    if (out.some((d) => d.kind === 'door' && Math.abs(d.offset - offset) < (d.width + width) / 2 + 0.15)) continue;
    out.push({ kind: 'window', offset, width, sill: low, height: tall });
  }
  return out.sort((a, b) => a.offset - b.offset);
}
