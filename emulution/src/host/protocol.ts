import type { Edit, HistoryPoint, SimConfig, SimEvent, WorldSpec } from "../engine/index.ts";
import type { Health } from "../engine/analysis.ts";

/** Numbers per organism in a frame. Rows are ordered by rising id, so two frames can be merged in one pass. */
export const ROW = 14;
export const R = { id: 0, x: 1, y: 2, heading: 3, radius: 4, speed: 5, energy: 6, health: 7, callA: 8, callB: 9, age: 10, flags: 11, turn: 12, pain: 13 } as const;
/** Bytes per organism that decide its looks, shared by the 2D and 3D renderers. */
export const LOOK = 10;
export const LOOKS = ["membrane", "elongation", "lobes", "flagella", "feelers", "spikes", "hue", "tone", "pattern", "patternScale"] as const;
export const flagsOf = (f: number) => ({ predator: (f & 1) === 1, rank: (f >> 1) & 3, action: (f >> 3) & 31, personality: (f >> 8) & 31, resting: ((f >> 13) & 1) === 1 });

export interface Frame { time: number; count: number; rows: Float32Array; looks: Uint8Array; daylight: number; weather: string; intensity: number; season: number; hazards: { type: number; x: number; y: number; radius: number; fade: number }[] }
export interface Items { count: number; data: Float32Array } // x, y, energy, fullness, type
export const ITEM = 5;
export interface Terrain { spec: WorldSpec; size: number; sea: number; height: Float32Array; moisture: Float32Array; heat: Float32Array; river: Float32Array; biome: Uint8Array; fertility: Float32Array }

export interface Stats {
  time: number; prey: number; predators: number; plants: number; capacity: number; generation: number; epoch: number; species: number; diversity: number;
  speed: number; achieved: number; paused: boolean; stepMs: number; health: Health; insights: string[]; personalities: [string, number, boolean][];
  totals: Record<string, number>; topSpecies: { id: number; name: string; predator: boolean; count: number; peak: number; born: number; traits: number[]; marker: number }[];
  bank: { index: number; species: string; predator: boolean; score: number; generation: number; offspring: number; traits: number[] }[];
  achievements: string[];
}
export interface Inspection {
  id: number; alive: boolean; predator: boolean; species: string; dna: string; traits: number[]; generation: number; lineage: number; dynasty: boolean; personality: string; action: string; rank: number;
  energy: number; energyMax: number; health: number; healthMax: number; age: number; lifespan: number; kills: number; offspring: number; foraged: number; shared: number; speed: number;
  profile: number[]; inputs: number[]; h1: number[]; h2: number[]; outputs: number[]; learned: number; memories: { kind: "food" | "danger"; x: number; y: number; strength: number }[];
  sight: number; field: number; smell: number; hearing: number; strongest: [number, number, number][]; x: number; y: number;
}

export type Founders = "ancestors" | "primordial";
export type Command =
  | { type: "create"; spec: WorldSpec; config: Partial<SimConfig>; founders: Founders; genes?: string[]; legacy?: string }
  | { type: "load"; bytes: Uint8Array }
  | { type: "save" }
  | { type: "speed"; value: number }
  | { type: "pause"; value: boolean }
  | { type: "inspect"; id: number }
  | { type: "find"; species: number }
  | { type: "gene"; id: number }
  | { type: "bankGene"; index: number }
  | { type: "insert"; gene: string; x: number; y: number; count: number }
  | { type: "food"; x: number; y: number }
  | { type: "hazard"; x: number; y: number; kind: number }
  | { type: "edit"; edit: Edit }
  | { type: "frameRate"; value: number }
  | { type: "ack" };
export type Reply =
  | { type: "frame"; frame: Frame; items: Items | null }
  | { type: "terrain"; terrain: Terrain; fresh: boolean }
  | { type: "stats"; stats: Stats; history: HistoryPoint[] | null; events: SimEvent[] }
  | { type: "inspect"; data: Inspection | null }
  | { type: "result"; call: number; value?: unknown; error?: string };
