/// <reference lib="webworker" />
import { generateLayer, generateNoise } from '../engine/textureGen';
import type { ChunkMod, MegaInfo } from '../core/types';
import { buildMega } from './arch/mega';
import { WorldGen } from './chunkGen';
import { generateInterior, InteriorRequest } from './interior/interiorGen';

export type Job =
  | { k: 'chunk'; seed: number; cx: number; cz: number; mods: ChunkMod[] }
  | { k: 'interior'; req: InteriorRequest }
  | { k: 'mega'; info: MegaInfo }
  | { k: 'far'; seed: number; cx: number; cz: number; extent: number; n: number; boxes: number }
  | { k: 'texture'; layer: number; size: number }
  | { k: 'noise'; size: number };

let gen: WorldGen | null = null;
const world = (seed: number) => (gen && gen.seed === seed ? gen : (gen = new WorldGen(seed)));

/** Shared by the worker and the main-thread fallback. */
export function runJob(j: Job): unknown {
  switch (j.k) {
    case 'chunk': return world(j.seed).generate(j.cx, j.cz, j.mods);
    case 'interior': return generateInterior(j.req);
    case 'mega': return buildMega(j.info);
    case 'far': return world(j.seed).farField(j.cx, j.cz, j.extent, j.n, j.boxes);
    case 'texture': return generateLayer(j.layer, j.size);
    case 'noise': return generateNoise(j.size);
  }
}

function collect(v: unknown, out: Set<ArrayBuffer>) {
  if (!v || typeof v !== 'object') return;
  if (ArrayBuffer.isView(v)) { out.add(v.buffer as ArrayBuffer); return; }
  for (const x of Object.values(v)) collect(x, out);
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = (e: MessageEvent<{ id: number; job: Job }>) => {
    try {
      const result = runJob(e.data.job);
      const t = new Set<ArrayBuffer>();
      collect(result, t);
      (self as unknown as DedicatedWorkerGlobalScope).postMessage({ id: e.data.id, result }, [...t]);
    } catch (err) {
      (self as unknown as DedicatedWorkerGlobalScope).postMessage({ id: e.data.id, error: String((err as Error)?.stack ?? err) });
    }
  };
}
