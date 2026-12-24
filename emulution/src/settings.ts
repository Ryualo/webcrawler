// Preferences, kept in localStorage. Every read is validated: a broken entry falls back to its default.
import type { Quality } from "./render/shared.ts";
export type ViewMode = "auto" | "flat" | "deep";
export interface Settings {
  quality: Quality | "auto"; recommended: Quality | null; measured: string; view: ViewMode; adaptive: boolean;
  autosave: boolean; lastWorld: string; vaultKey: string; vaultAuto: boolean; labels: boolean; tour: boolean; capacity: number;
}
const DEFAULTS: Settings = { quality: "auto", recommended: null, measured: "", view: "auto", adaptive: true, autosave: true, lastWorld: "", vaultKey: "", vaultAuto: false, labels: true, tour: true, capacity: 0 };
const KEY = "emulution.settings";
export const settings: Settings = { ...DEFAULTS };
try {
  const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, unknown>;
  for (const k of Object.keys(DEFAULTS) as (keyof Settings)[]) if (raw[k] !== undefined && (typeof raw[k] === typeof DEFAULTS[k] || k === "recommended")) (settings as any)[k] = raw[k];
  const ok = ["low", "medium", "high"];
  if (![...ok, "auto"].includes(settings.quality)) settings.quality = "auto";
  if (settings.recommended && !ok.includes(settings.recommended)) settings.recommended = null;
  if (!["auto", "flat", "deep"].includes(settings.view)) settings.view = "auto";
} catch { /* no storage: defaults */ }
export function setting<K extends keyof Settings>(k: K, v: Settings[K]) {
  settings[k] = v;
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* not kept */ }
}
export const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
