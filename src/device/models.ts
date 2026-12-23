/**
 * Free models SPIDAR can run on the reader's own computer. Each file is pinned
 * by its SHA-256 digest, so a changed or damaged download is never loaded.
 * Source: Docker's public model library (registry-1.docker.io/ai), Apache-2.0.
 */
export interface DeviceModel {
  id: string;
  name: string;
  repo: string;
  sha256: string;
  bytes: number;
  hint: string;
}

export const DEVICE_MODELS: DeviceModel[] = [
  { id: 'qwen3.5-2b', name: 'Qwen 3.5 2B', repo: 'ai/qwen3.5', sha256: 'aaf42c8b7c3cab2bf3d69c355048d4a0ee9973d48f16c731c0520ee914699223', bytes: 1_280_835_840, hint: 'Better answers. Wants 4 GB of free memory.' },
  { id: 'qwen3.5-0.8b', name: 'Qwen 3.5 0.8B', repo: 'ai/qwen3.5', sha256: 'bd258782e35f7f458f8aced1adc053e6e92e89bc735ba3be89d38a06121dc517', bytes: 532_517_120, hint: 'Faster and lighter, but gets facts wrong more often.' }
];

/** Chrome's own model, where the browser has one. */
export const BUILT_IN = 'chrome-built-in';
/** The provider entry these models appear under in Settings. */
export const DEVICE_PROVIDER = 'on-device';

export type ModelPhase = 'absent' | 'partial' | 'downloading' | 'checking' | 'ready';

export interface DeviceModelState {
  id: string;
  phase: ModelPhase;
  /** Bytes on disk so far. */
  have: number;
  error?: string;
}

export interface DeviceStatus {
  models: DeviceModelState[];
  /** Chrome's own model: ready, could be fetched by Chrome, or not offered here. */
  builtIn: 'ready' | 'downloadable' | 'none';
  /** False when this browser cannot run the models at all. */
  supported: boolean;
}

export const modelName = (id: string) => (id === BUILT_IN ? 'Chrome built-in AI' : DEVICE_MODELS.find((m) => m.id === id)?.name || id);
export const gb = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`);
